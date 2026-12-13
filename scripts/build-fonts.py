#!/usr/bin/env python3
"""构建期字体子集生成（施工图 §22.2 方案 C）

为什么在构建期做、而不是运行时：
  运行时子集化需要 python3 + fonttools（破坏零依赖）或 wasm 包（实测装不上）。
  把 pyftsubset 挪到构建期，产物随包分发 —— 用户机器上零依赖、零等待。

产物：
  assets/fonts/charset.txt    子集覆盖的字符集（运行时缺字检测的唯一真相源）
  assets/fonts/<id>.woff2     每个字重的子集
  assets/fonts/manifest.json  字形清单（family/weight/大小/哈希/来源）

用法：python3 scripts/build-fonts.py [--charset-level gb2312|gbk]
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "fonts")

# 需要的字面：id → (CSS family, weight, 候选 PostScript 名)
#
# family 用「主题里已经写着的族名」，不是自造名 —— 这样 @font-face 直接盖住系统同名字体，
# 页面 CSS 一个字都不用改。mono 例外：系统没有 Noto Sans Mono CJK，见 README §字体。
FACES = [
    ("serif-400", "Noto Serif CJK SC", 400,
     ["NotoSerifCJKsc-Regular"], ["Noto Serif CJK SC"]),
    ("serif-700", "Noto Serif CJK SC", 700,
     ["NotoSerifCJKsc-Bold"], ["Noto Serif CJK SC:weight=bold"]),
    ("sans-400", "Noto Sans CJK SC", 400,
     ["NotoSansCJKsc-Regular"], ["Noto Sans CJK SC"]),
    ("sans-700", "Noto Sans CJK SC", 700,
     ["NotoSansCJKsc-Bold"], ["Noto Sans CJK SC:weight=bold"]),
    ("mono-400", "TypoForge Mono", 400,
     ["NotoSansMono-Regular"], ["Noto Sans Mono"]),
]


def build_charset(level: str) -> str:
    """GB2312 全集 + 符号 + ASCII 可见字符 + 常用中文标点。

    不从文档收集：子集必须与文档无关，否则同一句话在不同文档里字形来源不同，
    哈希就无法跨文档比较（施工图 §22.3）。
    """
    chars = set()

    def add_codec(codec: str) -> None:
        for hi in range(0xA1, 0xFF):
            for lo in range(0xA1, 0xFF):
                try:
                    chars.add(bytes([hi, lo]).decode(codec))
                except UnicodeDecodeError:
                    pass

    # GB2312：6763 汉字 + 682 符号（含全角标点、希腊字母、俄文字母、制表符）
    add_codec("gb2312")
    if level == "gbk":
        add_codec("gbk")

    # ASCII 可见字符 + 空格（代码块里的每一个 ASCII 都要有字形）
    chars.update(chr(c) for c in range(0x20, 0x7F))
    # 中文排版的常客：GB2312 里有，但补一份防止编解码差异
    chars.update("　、。〃々〈〉《》「」『』【】〔〕〖〗…–—‘’“”„‟‧﹏·×÷±≥≤≠≈∞§¶†‡•‰℃№℡")
    # 数字与拉丁上下标（stat 块常用）
    chars.update("0123456789０１２３４５６７８９%‰+-×÷=/\\|@#&*()[]{}<>\"'`~^$!?.,:;_")
    # 常见变形与箭头（正文里偶尔出现，缺了就是豆腐块）
    chars.update("←↑→↓↔↕⇒⇔★☆●○◆◇■□▲△▼▽✓✔✗✘☑☐①②③④⑤")
    return "".join(sorted(chars))


def find_source(ps_names, fc_queries):
    """按 PostScript 名定位字体文件与 ttc 内序号。

    不能用索引硬编码：不同发行版的 ttc 打包顺序会变（坑 22-c）。
    """
    from fontTools.ttLib import TTCollection, TTFont

    for q in fc_queries:
        try:
            path = subprocess.run(
                ["fc-match", "-f", "%{file}", q],
                capture_output=True, text=True, check=True,
            ).stdout.strip()
        except Exception:
            continue
        if not path or not os.path.exists(path):
            continue
        try:
            if path.lower().endswith((".ttc", ".otc")):
                coll = TTCollection(path, lazy=True)
                for i, font in enumerate(coll.fonts):
                    ps = font["name"].getDebugName(6) or ""
                    if ps in ps_names:
                        return path, i, ps
            else:
                font = TTFont(path, lazy=True)
                ps = font["name"].getDebugName(6) or ""
                if ps in ps_names:
                    return path, None, ps
        except Exception:
            continue
    return None, None, None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--charset-level", default="gb2312", choices=["gb2312", "gbk"])
    ap.add_argument("--only", default="", help="只生成指定 id（逗号分隔），调试用")
    args = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)
    charset = build_charset(args.charset_level)
    charset_file = os.path.join(OUT, "charset.txt")
    with open(charset_file, "w", encoding="utf-8") as f:
        f.write(charset)
    print(f"字符集：{len(charset)} 字 → {os.path.relpath(charset_file, ROOT)}")

    tmp = os.path.join(OUT, ".charset.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(charset)

    only = {s for s in args.only.split(",") if s}
    faces = []
    for fid, family, weight, ps_names, queries in FACES:
        if only and fid not in only:
            continue
        src, index, ps = find_source(ps_names, queries)
        if not src:
            print(f"  ✗ {fid}: 找不到源字体（找过 {ps_names}）", file=sys.stderr)
            return 1
        out_file = os.path.join(OUT, f"{fid}.woff2")
        cmd = [
            "pyftsubset", src,
            f"--text-file={tmp}",
            "--flavor=woff2",
            # 坑 22-g：默认裁剪会丢掉 palt/liga，中文标点挤压失效，排版明显变松
            "--layout-features=*",
            "--no-hinting",
            "--desubroutinize",
            f"--output-file={out_file}",
        ]
        if index is not None:
            cmd.insert(2, f"--font-number={index}")
        print(f"  · {fid} ← {os.path.basename(src)}#{index if index is not None else 0} ({ps})")
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)
        size = os.path.getsize(out_file)
        sha = hashlib.sha256(open(out_file, "rb").read()).hexdigest()
        faces.append({
            "id": fid, "family": family, "weight": weight, "style": "normal",
            "file": f"{fid}.woff2", "bytes": size, "sha256": sha,
            "source": f"{os.path.basename(src)}#{ps}",
        })
        print(f"    {size / 1024 / 1024:.2f} MB  {sha[:12]}")

    os.remove(tmp)

    manifest_file = os.path.join(OUT, "manifest.json")
    old = {}
    if os.path.exists(manifest_file):
        old = json.load(open(manifest_file, encoding="utf-8"))
    if only and old.get("faces"):
        # 部分重建：保留未重建的字面
        keep = {f["id"]: f for f in old["faces"]}
        for f in faces:
            keep[f["id"]] = f
        faces = [keep[k] for k in sorted(keep)]

    manifest = {
        "version": "1",
        "generator": "scripts/build-fonts.py",
        "charset": {
            "file": "charset.txt",
            "count": len(charset),
            "level": args.charset_level,
            "sha256": hashlib.sha256(charset.encode("utf-8")).hexdigest(),
        },
        "faces": faces,
    }
    with open(manifest_file, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total = sum(f["bytes"] for f in faces)
    print(f"完成：{len(faces)} 个字面，合计 {total / 1024 / 1024:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
