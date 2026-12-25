#!/usr/bin/env node
// CLI：render / check / selftest / themes
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { compileAndRender, compileToPlan, loadTheme, resolveToken } from './compiler';
import { parseMarkdown } from './parser';
import { supportedPlatforms } from './adapters';
import { parseChart, chartToSVG, chartHeight } from './chart';
import { RATIO_PRESETS, PAPER_PRESETS } from './design/catalog';
import { assetDirs, resolveAsset, searchedHint } from './paths';
import { fontManifest, missingChars } from './design/subsets';
import { supportLines } from './support';
import { ARCHETYPE_IDS, DENSITY_IDS } from './design/recipe';
import { parseFontSizeArgs, FONT_SIZE_KEYS } from './design/type-parts';
import { runGeneralRules } from './check/rules';

const args = process.argv.slice(2);
const cmd = args[0];

function arg(name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
function has(name: string): boolean {
  return args.includes(name);
}
// 同一个参数可重复出现（如多个 --font-file）
function argAll(name: string): string[] {
  const out: string[] = [];
  args.forEach((a, i) => {
    if (a === name && args[i + 1] && !args[i + 1].startsWith('--')) out.push(args[i + 1]);
  });
  return out;
}
// 输入源：'-' 读 stdin，否则读文件
function readSource(file: string): string {
  if (file === '-') return fs.readFileSync(0, 'utf-8');
  if (!fs.existsSync(file)) throw new Error(`文件不存在：${file}`);
  return fs.readFileSync(file, 'utf-8');
}
// 收集所有运行时覆盖参数（画幅/纸张/配色/字体），CLI 与 Studio 共用一套语义
function overrideArgs() {
  const fontFiles = argAll('--font-file');
  return {
    ratio: has('--ratio') ? arg('--ratio', '') : undefined,
    size: has('--size') ? arg('--size', '') : undefined,
    paper: has('--paper') ? arg('--paper', '') : undefined,
    accent: has('--accent') ? arg('--accent', '') : undefined,
    bg: has('--bg') ? arg('--bg', '') : undefined,
    fg: has('--fg') ? arg('--fg', '') : undefined,
    muted: has('--muted') ? arg('--muted', '') : undefined,
    surface: has('--surface') ? arg('--surface', '') : undefined,
    border: has('--border') ? arg('--border', '') : undefined,
    font: has('--font') ? arg('--font', '') : undefined,
    fontFamily: has('--font-family') ? arg('--font-family', '') : undefined,
    fontFiles: fontFiles.length ? fontFiles : undefined,
    mono: has('--mono') ? arg('--mono', '') : undefined,
    archetype: has('--archetype') ? arg('--archetype', '') : undefined,
    density: has('--density') ? arg('--density', '') : undefined,
    fontScale: has('--font-scale') ? Number(arg('--font-scale', '')) : undefined,
    fontSizes: parseFontSizeArgs(argAll('--font-size')),
    imageFrame: has('--image-frame') ? arg('--image-frame', '') : undefined,
    imageBorder: has('--image-border') ? arg('--image-border', '') : undefined,
    imageRotate: has('--image-rotate') ? Number(arg('--image-rotate', '')) : undefined,
    imageTone: has('--image-tone') ? arg('--image-tone', '') : undefined,
    header: has('--header') ? arg('--header', '') : undefined,
    footer: has('--footer') ? arg('--footer', '') : undefined,
    coverKicker: has('--cover-kicker') ? arg('--cover-kicker', '') : undefined,
    pageNumber: has('--page-number') ? arg('--page-number', '') : undefined,
    pageCode: has('--page-code') ? arg('--page-code', '') : undefined,
    badge: has('--badge') ? arg('--badge', '') : undefined,
    prev: has('--prev') ? arg('--prev', '') : undefined,
    next: has('--next') ? arg('--next', '') : undefined,
  };
}

async function main() {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`TypoForge · 确定性图文排版引擎

用法:
  typoforge render <file.md> [--theme editorial] [--platform xhs] [-o output]
  typoforge check  <file.md> [--theme editorial]
  typoforge selftest
  typoforge doctor                # 体检：浏览器 / 字体 / 主题 / 渲染通路
  typoforge themes
  typoforge studio  [--port 4321]
  typoforge mcp                # MCP Server (stdio)
  typoforge theme <list|export|import|validate|factory> ...
  typoforge brand <list|init>
  typoforge plugins
  typoforge platforms                   # 列出 16 个注册平台
  typoforge chart check  <file.md>       # 只校验图表块契约
  typoforge chart preview <file.md>      # 输出图表 SVG 到 stdout
  typoforge fonts [--cjk] [--json]      # 列出宿主机可用字体
  typoforge build <dir>                 # 目录批量渲染
  typoforge paper                       # 列出纸张类型

选项:
  --theme      主题 id 或 JSON 路径（editorial / swiss）
  --platform   输出平台（typoforge platforms 查看全部 ${supportedPlatforms().length} 个）
  --brand      品牌资产 id（覆盖页眉页脚与强调色）
  --allow-plugins     启用插件（默认关闭）；插件是完整 Node 权限的可信代码，仅用于自己编写/明确可信的本地扩展
  --plugins           同上，兼容旧名的别名
  --plugin-allow NAME 只允许指定插件（可重复，按文件名不含 .js）
  --plugin-deny NAME  拒绝指定插件（可重复）
  -o           输出目录（默认 output）

画幅（横竖屏自由控）:
  --ratio      ${RATIO_PRESETS.map((r) => r.id).join(' | ')}
  --size       精确画幅，如 1080x1440 / 2560x1440
  （输入文件写 - 表示从 stdin 读取）

版式配方（换骨架，不用换主题）:
  --archetype  ${ARCHETYPE_IDS.join(' | ')}
  --density    ${DENSITY_IDS.join(' | ')}
  --font-scale 全局字号倍率 0.6..2.0（默认 1；只缩放字阶，不改留白/行高）
  --font-size 单部件字号覆盖 部件=px（可重复/逗号分隔），优先级高于 --font-scale
              部件：${FONT_SIZE_KEYS.join(' ')}

图片装裱（全局默认；单图可在行尾写 {frame=...,rotate=...} 覆盖）:
  --image-frame   plain | sticky | polaroid | frame | card | tape
  --image-border  none | solid | double | dashed | mat
  --image-tone    yellow | pink | blue | green | white
  --image-rotate  -15..15（度）

页眉页脚与封面标识（留空值 = 移除该文案）:
  --header        页眉左侧文案（如 "ACME / 内部"），传空字符串则移除
  --footer        页脚左侧文案，传空字符串则移除
  --cover-kicker  封面小标题（默认 "FEATURE / 专题"），传空字符串则移除
  --page-number   页码右段（默认 "n / total"）；'' 移除，或模板如 "第 {n} / {total} 页"
  --page-code     页脚编号右段（默认 "TF·nn"）；'' 移除，或模板如 "P{n}"
  --badge         封面徽标；'' 移除，缺省跟随 frontmatter.badge
  --prev          上一章导航；'' 移除，缺省跟随 frontmatter.prev
  --next          下一章导航；'' 移除，缺省跟随 frontmatter.next

文档 frontmatter（纯规则子集，首行 --- 到下一个 ---，单行 key: value）:
  title / series / chapter / season / badge / footer / prev / next / date 及任意自定义键；
  默认绑定：badge→封面标识、series·chapter·season→页眉、footer→页脚、prev/next→章节导航；
  文案模板支持 {title} {date} 及任意 frontmatter 键（如 {series}），未定义键会报 FM-003；
  优先级：命令行覆盖 > frontmatter > 主题默认。

纸张与背景:
  --paper      ${PAPER_PRESETS.map((p) => p.id).join(' | ')}
               可带参数：grid:size=32,color=#ddd  /  image:file=./bg.png,fit=cover

配色直选:
  --accent #RRGGBB   强调色（同时重算图表色板，保证同源）
  --bg --fg --muted --surface --border  逐项覆盖

字体:
  --font "PingFang SC"        指定族名（自动尝试内嵌宿主机字体文件）
  --font-file ./font.ttf      直接内嵌字体文件（可重复）
  --font-family "自定义名"     配合 --font-file 命名
  --mono "JetBrains Mono"     等宽字体

内容指令（写进 Markdown，独立的 ::: 栅栏）:
  :::stat 87%          大数字页：数字 + 一句说明 + 可选来源
  说明句
  来源：口径

  :::quote 署名         金句页：正文放大成论点
  一句值得被放大的话

  :::steps 标题         步骤页：序号由版式生成，插入新步骤不用重排
  1. 第一步
  2. 第二步
  （三种都要以单独一行 ::: 收尾；未闭合会直接报错，不会静默吞内容）`);
    return;
  }

  if (cmd === 'mcp') {
    const { startMCP } = require('./mcp');
    startMCP();
    return;
  }

  if (cmd === 'doctor') {
    // 体检：回答「我这台机器到底能不能出图」，不做任何自动下载。
    // 与 ensureBrowser(false) 配合 —— doctor 是诊断，不是修复。
    const { ensureBrowser } = require('./bootstrap') as typeof import('./bootstrap');
    const { listHostFonts } = require('./design/fonts') as typeof import('./design/fonts');

    const rows: { name: string; ok: boolean; detail: string }[] = [];

    const major = parseInt(process.versions.node.split('.')[0], 10);
    rows.push({
      name: 'Node.js',
      ok: major >= 20,
      detail: `${process.versions.node}${major >= 20 ? '' : '（需要 ≥ 20）'}`,
    });

    const b = await ensureBrowser(false);
    rows.push({
      name: '渲染引擎',
      ok: b.ok,
      detail: b.ok
        ? (b.executablePath
            ? `${b.executablePath}${b.source === 'system' ? `（系统 ${b.sourceName || '浏览器'} · 老系统兼容通道）` : ''}`
            : 'playwright 默认位置')
        : b.reason === 'no-module'
          ? 'playwright 未安装 —— 执行 npm install -g playwright'
          : '浏览器未下载 —— 执行 npx playwright install chromium',
    });

    const fonts = listHostFonts();
    const cjk = fonts.filter((f) => f.cjk);
    // 内置子集才是决定「这台机器出的图跟别人一样」的东西；
    // 系统字体现在只负责补子集没覆盖的生僻字（坑 22-h）
    const mf = fontManifest();
    const faceTotal = mf ? mf.faces.reduce((s, f) => s + f.bytes, 0) : 0;
    rows.push({
      name: '内置字体',
      ok: !!mf,
      detail: mf
        ? `${mf.faces.length} 个字面 / ${mf.charset.count} 字 / ${(faceTotal / 1024 / 1024).toFixed(1)} MB`
        : '缺少 assets/fonts/manifest.json —— 字形回落到系统字体，跨机哈希会变',
    });
    rows.push({
      name: '系统字体',
      ok: true,   // 只影响生僻字，不影响能否运行 —— 不算失败项
      detail: `${fonts.length} 族，其中中文 ${cjk.length} 族${cjk.length ? '' : '（仅影响子集未覆盖的生僻字）'}`,
    });

    // 主题与模板（全局安装后内置主题在包根，不在 cwd）
    const tdirs = assetDirs('themes');
    const tplKeys = new Set<string>();
    for (const d of tdirs) {
      for (const f of fs.readdirSync(d).filter((n) => n.endsWith('.json'))) tplKeys.add(f);
    }
    rows.push({
      name: '主题',
      ok: tplKeys.size > 0,
      detail: tplKeys.size ? `设计模板 ${tplKeys.size} 套` : '未找到 themes/ —— 安装可能不完整',
    });

    // 真渲染验证：光看路径不算数，能出图才算
    if (b.ok) {
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'typoforge-doctor-'));
      // 引擎渲染时会打印分页过程，体检报告里混进这些行就没法看了。
      // 这里临时吞掉 console.log —— 只为一次探针调用，不值得给引擎加 quiet 参数把开关传穿两层。
      const realLog = console.log;
      try {
        console.log = () => {};
        await compileAndRender('# 体检\n\n渲染通路正常。\n', {
          theme: 'editorial',
          platform: 'xhs',
          outDir: out,
          source: 'doctor.md',
        });
      } catch (e) {
        console.log = realLog;
        // 静默：错误进体检表（ok:false + detail），由表格统一展示，不在此处再打印一遍
        rows.push({ name: '渲染通路', ok: false, detail: (e instanceof Error ? e.message : String(e)).split('\n')[0] });
      } finally {
        console.log = realLog;
        fs.rmSync(out, { recursive: true, force: true });
      }
      if (!rows.some((r) => r.name === '渲染通路')) {
        rows.push({ name: '渲染通路', ok: true, detail: '1 页测试图已生成' });
      }
    }

    console.log('TypoForge 环境体检\n');
    // 中文占 2 列，padEnd 按字符数算会错位，这里按显示宽度对齐
    const dispW = (s: string) => [...s].reduce((n, c) => n + (/[\u2e80-\u9fff\uff00-\uff60]/.test(c) ? 2 : 1), 0);
    const padTo = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - dispW(s)));
    for (const r of rows) {
      console.log(`  ${r.ok ? '✓' : '✗'} ${padTo(r.name, 10)} ${r.detail}`);
    }
    const bad = rows.filter((r) => !r.ok);
    console.log();
    if (bad.length) {
      console.log(`${bad.length} 项异常。按上面提示处理后重跑 typoforge doctor。`);
      process.exitCode = 1;
    } else {
      console.log('全部正常，可以直接出图。');
    }
    return;
  }

  if (cmd === 'studio') {
    const { startStudio } = require('./studio') as typeof import('./studio');
    const port = parseInt(arg('--port', process.env.TYPEFORGE_PORT || process.env.PORT || '4321'), 10);
    // 不用通用的 HOST：zsh 等 shell 里 HOST 是主机名内置变量，会误把监听地址设成机器名
    const host = has('--host') ? arg('--host', '127.0.0.1') : (process.env.TYPEFORGE_HOST || '127.0.0.1');
    await startStudio(port, { open: !has('--no-open'), host });
    return;
  }

  if (cmd === 'fonts') {
    const { listHostFonts } = require('./design/fonts') as typeof import('./design/fonts');
    const all = listHostFonts();
    const onlyCjk = has('--cjk');
    const list = onlyCjk ? all.filter((f) => f.cjk) : all;
    if (has('--json')) {
      console.log(JSON.stringify(list, null, 2));
      return;
    }
    // 内置子集排在最前：它才是出图实际用的字形来源，宿主机字体只是补充
    const mf0 = fontManifest();
    if (mf0) {
      console.log(`内置子集（随包分发，出图实际用这套）：`);
      for (const f of mf0.faces) {
        console.log(`      ${f.family.padEnd(22)} ${String(f.weight).padEnd(4)} ${(f.bytes / 1024 / 1024).toFixed(2)}MB  ${f.file}`);
      }
      console.log(`      覆盖 ${mf0.charset.count} 字（GB2312 全集 + ASCII + 中英标点）\n`);
    } else {
      console.log(`内置子集：缺失（assets/fonts/manifest.json 不存在，字形回落到系统字体）\n`);
    }
    console.log(`宿主机字体：${all.length} 族${onlyCjk ? `（中文字体 ${list.length} 族）` : ''}\n`);
    const fams = Array.from(new Set(list.map((f) => f.family))).sort();
    for (const f of fams.slice(0, has('--all') ? fams.length : 40)) {
      const item = list.find((x) => x.family === f);
      console.log(`  ${item && item.cjk ? '中' : '  '} ${f}${item && item.file ? `  ← ${path.basename(item.file)}` : ''}`);
    }
    if (!has('--all') && fams.length > 40) console.log(`  … 共 ${fams.length} 族，加 --all 查看全部`);
    console.log('\n用法：typoforge render a.md --font "族名"');
    return;
  }

  if (cmd === 'paper') {
    console.log('纸张类型（--paper 取值）：\n');
    for (const p of PAPER_PRESETS) console.log(`  ${p.id.padEnd(10)} ${p.hint}`);
    console.log('\n通用参数：color= · opacity= · size= · angle= · blend=');
    return;
  }

  if (cmd === 'platforms') {
    const { platformInfo } = require('./platforms/registry') as typeof import('./platforms/registry');
    const info = platformInfo();
    console.log(`已注册平台：${info.length} 个\n`);
    const kindName: Record<string, string> = { image: '图片', html: '网页', text: '文本', pdf: 'PDF', data: '数据' };
    info.forEach((p) => console.log(`  · ${p.id.padEnd(12)} ${p.label.padEnd(22)} [${kindName[p.kind] || p.kind}]`));
    return;
  }

  if (cmd === 'themes') {
    const dirs = assetDirs('themes');
    if (!dirs.length) {
      console.log('未找到 themes/ 目录 —— 安装可能不完整，重装 typoforge 试试');
      return;
    }
    const seen = new Set<string>();
    const files: { name: string; full: string }[] = [];
    for (const d of dirs) {
      for (const f of fs.readdirSync(d).filter((n) => n.endsWith('.json')).sort()) {
        if (seen.has(f)) continue;
        seen.add(f);
        files.push({ name: f, full: path.join(d, f) });
      }
    }
    console.log('设计模板：');
    for (const { full } of files) {
      const t = JSON.parse(fs.readFileSync(full, 'utf-8'));
      console.log(`  · ${String(t.id).padEnd(12)} ${t.name}`);
    }
    return;
  }

  if (cmd === 'theme') {
    const eco = require('./ecosystem');
    const sub = args[1];
    if (sub === 'export') {
      const out = eco.exportTheme(arg('--theme', args[2]), arg('-o', 'themes-export.json'));
      console.log(`✓ 主题包已导出：${out}`);
    } else if (sub === 'import') {
      const t = eco.importTheme(args[2]);
      console.log(`✓ 主题已导入：${t.id} (${t.name})`);
    } else if (sub === 'validate') {
      const raw = JSON.parse(fs.readFileSync(args[2], 'utf-8'));
      const isPkg = raw.format === 'typoforge-theme';
      const t = isPkg ? raw.token : raw;
      const errs = eco.validateTheme(t);
      if (isPkg && eco.checksum && eco.checksum(t) !== raw.checksum) errs.push('校验和不匹配：主题包已损坏或被篡改');
      console.log(errs.length ? `✗ 校验失败：\n  ${errs.join('\n  ')}` : `✓ 主题契约校验通过：${t.id}${isPkg ? '（含校验和验证）' : ''}`);
    } else if (sub === 'factory') {
      // 主题工厂：一行配方生成一套主题
      const { buildTheme, loadBase } = require('./design/factory') as typeof import('./design/factory');
      const hue = parseInt(arg('--hue', '210'), 10);
      const archetype = arg('--archetype', 'editorial') as any;
      const density = arg('--density', 'normal') as any;
      const out = arg('-o', '');
      const token = buildTheme({ base: 'base', hue, archetype, density }, loadBase());
      if (out) {
        fs.writeFileSync(out, JSON.stringify(token, null, 2));
        console.log(`✓ 主题已生成：${out}`);
      } else {
        console.log(`✓ ${token.id} (${token.name})`);
        console.log(`  强调色 ${token.color.accent} · 字阶 [${token.type.scale.join(',')}] · 配方 ${token.recipe?.archetype}/${token.recipe?.density}`);
        console.log(`  色板 ${token.color.palette?.slice(0, 6).join(' ')}`);
      }
    } else {
      console.log('用法：theme export <id> [-o 文件] | theme import <包文件> | theme validate <文件>');
      console.log('      theme factory [--hue 210] [--archetype swiss] [--density normal] [-o 文件]');
    }
    return;
  }

  if (cmd === 'brand') {
    const eco = require('./ecosystem');
    const sub = args[1];
    if (sub === 'list') {
      const list = eco.listBrands();
      console.log(list.length ? list.map((b: any) => `  · ${b.id.padEnd(12)} ${b.name}`).join('\n') : '  (暂无品牌资产，在 brands/ 下创建 .json)');
    } else {
      console.log('用法：brand list  —— 品牌资产放在 brands/*.json');
    }
    return;
  }

  if (cmd === 'plugins') {
    console.log('插件是完整 Node 权限的可信代码（读写文件、执行命令、联网），仅用于自己编写或明确可信的本地扩展。');
    console.log('默认不加载；需显式 --allow-plugins。\n');
    const { loadPlugins, pluginsDir } = require('./plugin');
    const list = loadPlugins({ allow: argAll('--plugin-allow'), deny: argAll('--plugin-deny') });
    console.log(`插件目录：${pluginsDir()}`);
    console.log(list.length ? list.map((p: any) => `  · ${p.name}`).join('\n') : '  (暂无插件，在 plugins/ 下创建 .js)');
    return;
  }

  if (cmd === 'chart') {
    const sub = args[1];
    const chartFile = args[2];
    if (!chartFile || !fs.existsSync(chartFile)) {
      console.error('用法：chart check <file.md> | chart preview <file.md>');
      process.exit(1);
    }
    const src = fs.readFileSync(chartFile, 'utf-8');
    const token = loadTheme(arg('--theme', 'editorial'));
    const ir = parseMarkdown(src, chartFile);
    const charts = ir.blocks.filter((b) => b.type === 'chart');
    if (sub === 'check') {
      console.log(`图表体检 · ${path.basename(chartFile)}`);
      console.log(`  图表块：${charts.length}`);
      charts.forEach((b, i) => {
        const c = b.chart!;
        console.log(`  ${i + 1}. ${c.type.padEnd(12)} ${c.categories.length} 类 / ${c.series.length} 系列 / ${c.series.map((s) => s.name).join(',')}`);
      });
      console.log('  ✓ 全部图表契约校验通过（解析阶段已逐值校验）');
      return;
    }
    if (sub === 'preview') {
      const out = charts.map((b) => chartToSVG(b.chart!, token, 900, chartHeight(b.chart!, token))).join('\n');
      process.stdout.write(out || '<!-- 无图表块 -->\n');
      return;
    }
    console.error('用法：chart check <file.md> | chart preview <file.md>');
    process.exit(1);
  }

  if (cmd === 'selftest') {
    const md = `# 确定性排版\n\n这是一段中文正文，验证零乱码与自动分页。\n\n1. 第一条规则\n2. 第二条规则\n3. 第三条规则\n\n> 纯规则，不依赖任何 AI。\n\n\`\`\`ts\nconst result = compile(md);\n\`\`\`\n`;
    const token = loadTheme('editorial');
    const { ir, plan } = compileToPlan(md, token, 'selftest.md');
    const assert = (cond: boolean, msg: string) => {
      if (!cond) throw new Error('FAIL: ' + msg);
      console.log('  ✓ ' + msg);
    };
    assert(ir.blocks.length >= 5, '解析出全部块');
    assert(ir.meta.title === '确定性排版', '提取标题');
    assert(plan.pages.length >= 1, '生成至少一页');
    assert(plan.slots.every((s) => s.variant.length > 0), '所有块都有版式变体');
    assert(plan.constraints.includes('no-overflow'), '启用防溢出约束');
    // 指令块：三种都必须成块、必须有变体、必须能量出高度
    const dm = ':::stat 87%\n说明\n来源\n:::\n\n:::quote 署名\n金句\n:::\n\n:::steps 三步\n甲\n乙\n:::\n';
    const d = compileToPlan(dm, token, 'selftest-directive.md');
    assert(d.ir.blocks.length === 3, '指令块解析为三个块');
    assert(d.ir.blocks.map((b) => b.directive?.kind).join(',') === 'stat,quote,steps', '指令种类正确');
    assert(d.plan.slots.every((s) => s.estimated > 0), '指令块高度可估');
    let guarded = false;
    try { compileToPlan(':::stat 87%\n说明\n', token, 'x.md'); } catch { /* 静默：这是断言探针，抛错本身就是期望结果 */ guarded = true; }
    assert(guarded, '未闭合的指令块必须报错');
    console.log('全部自检通过 ✓');
    return;
  }

  // 目录批量：一次出整本
  if (cmd === 'build') {
    const dir = args[1];
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      console.error(`目录不存在：${dir || '(未指定)'}`);
      process.exit(1);
    }
    const outRoot = arg('-o', 'output');
    const files = fs.readdirSync(dir).filter((f) => /\.(md|markdown)$/i.test(f)).sort();
    if (!files.length) {
      console.error(`目录内没有 .md 文件：${dir}`);
      process.exit(1);
    }
    const ov = overrideArgs();
    const theme = arg('--theme', 'editorial');
    const platform = arg('--platform', 'xhs');
    console.log(`批量渲染 ${files.length} 个文件 → ${outRoot}/`);
    let ok = 0;
    for (const f of files) {
      const outDir = path.join(outRoot, path.basename(f, path.extname(f)));
      console.log(`\n[${ok + 1}/${files.length}] ${f}`);
      try {
        await compileAndRender(fs.readFileSync(path.join(dir, f), 'utf-8'), {
          theme, platform, outDir, source: f, baseDir: dir, ...ov,
        });
        ok++;
      } catch (e) {
        console.error(`  跳过：${(e as Error).message}`);
      }
    }
    console.log(`\n批量完成：${ok}/${files.length} 成功 → ${outRoot}/`);
    return;
  }

  const file = args[1];
  if (!file) {
    console.error('未指定输入文件（用 - 表示 stdin）');
    process.exit(1);
  }
  const md = readSource(file);
  const theme = arg('--theme', 'editorial');
  const platform = arg('--platform', 'xhs') as any;
  const ov = overrideArgs();

  if (cmd === 'check') {
    const token = resolveToken({ theme, brand: has('--brand') ? arg('--brand', '') : undefined, ...ov });
    const { ir, plan } = compileToPlan(md, token, file === '-' ? 'stdin' : file, { overrides: ov });
    console.log(`体检报告 · ${file === '-' ? 'stdin' : path.basename(file)}`);
    console.log(`  标题：${ir.meta.title || '(无)'}`);
    console.log(`  块数：${ir.blocks.length}`);
    console.log(`  画幅：${token.canvas.width}×${token.canvas.height}（${(token.canvas.width / token.canvas.height).toFixed(3)}）`);
    console.log(`  纸张：${token.paper ? token.paper.kind : 'solid'}`);
    const mf = fontManifest();
    console.log(`  字体：${token.type.family}${mf ? `（内置子集 ${mf.faces.length} 个字面 / 覆盖 ${mf.charset.count} 字）` : '（未找到内置子集，回落到系统字体）'}`);
    const miss = missingChars(ir.blocks, token);
    if (miss.count) {
      console.log(`  缺字：${miss.count} 个字符无字形（出现 ${miss.total} 次）：${miss.chars[0]}${miss.chars[1] || ''}${miss.chars[2] || ''} …`);
      console.log(`        这些字会回落到系统字体，跨机可能不一致；扩展子集见 README「字体」`);
    } else if (mf) {
      console.log('  缺字：无（全部字符都在内置子集内，跨机字形一致）');
    }
    // A4-2：规则化预检报告（含 FN-001 解析期诊断），三级严重度 / 规则号 / 行号 / 建议 / 是否阻止导出
    const diags = runGeneralRules(ir, plan, token);
    const errs = diags.filter((d) => d.severity === 'error');
    const warns = diags.filter((d) => d.severity === 'warning');
    const infos = diags.filter((d) => d.severity === 'info');
    console.log(`  预检：${errs.length} 错误 / ${warns.length} 警告 / ${infos.length} 建议${errs.length ? ' · 不可交付' : ''}`);
    for (const d of diags) {
      const at = d.line !== undefined ? `第 ${d.line + 1} 行` : '?';
      const block = d.blocksExport ? ' · 阻止导出' : '';
      console.log(`    [${d.severity}] ${d.rule} · ${at}：${d.message}${block}`);
      if (d.suggestion) console.log(`        建议：${d.suggestion}`);
    }
    if (!diags.length) console.log('    无问题');
    console.log(`  预计页数：${plan.pages.length}`);
    plan.pages.forEach((p, i) => {
      const h = p.reduce((s, x) => s + x.estimated, 0);
      console.log(`  第 ${i + 1} 页：${p.length} 块 / 估算 ${Math.round(h)}px`);
    });
    // 支持矩阵与 README 同源（src/support.ts）：文档说支持、代码不支持是最伤信任的一种 bug
    console.log('');
    for (const l of supportLines()) console.log(`  ${l}`);
    return;
  }

  if (cmd === 'render') {
    const outDir = has('-o') ? arg('-o', 'output') : arg('--out', 'output');
    console.log('开始渲染…');
    const manifest = await compileAndRender(md, {
      theme,
      platform,
      outDir,
      source: file === '-' ? 'stdin' : path.basename(file),
      baseDir: file === '-' ? process.cwd() : path.dirname(path.resolve(file)),
      brand: has('--brand') ? arg('--brand', '') : undefined,
      // S5：--allow-plugins 为首选显式开关，--plugins 保留为兼容别名。
      plugins: has('--allow-plugins') || has('--plugins'),
      pluginAllow: argAll('--plugin-allow'),
      pluginDeny: argAll('--plugin-deny'),
      ...ov,
    });
    console.log(`\n完成：${manifest.outputs.length} 个文件 → ${outDir}/`);
    console.log(`平台 ${manifest.platform} · 确定性 ${manifest.deterministic ? '是' : '否'} · 引擎 v${manifest.version}`);
    return;
  }

  console.error(`未知命令：${cmd}`);
  process.exit(1);
}

main().catch((e) => {
  console.error('出错：', e.message);
  process.exit(1);
});
