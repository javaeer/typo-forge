#!/usr/bin/env node
// 结构哈希：跨平台唯一可以硬比的那一层（施工图 §30「跨平台哈希验证」）
//
// 为什么不是直接比 PNG：
//   引擎承诺"同样的输入 + 同样的主题 = 同样的分页与坐标"，这一层纯 JS 计算，
//   三平台必然逐字节一致。但 PNG 还经过 Skia 光栅化与字体微调，macOS / Windows /
//   Linux 的抗锯齿后端不同，像素级差异是平台差异，不是引擎回归。
//   把两层混在一个哈希里，只能得到一个"永远红"的 CI，什么也证明不了。
//
// 因此拆两把尺子：
//   planHash  —— 结构层，跨平台必须一致（本脚本）
//   pixelHash —— 像素层，同平台逐字节一致（scripts/baseline.sh 负责）
//
// 用法：node scripts/plan-hash.mjs <file.md> [--theme editorial] [--json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const file = process.argv[2];
if (!file) {
  console.error('用法：node scripts/plan-hash.mjs <file.md> [--theme editorial] [--json]');
  process.exit(2);
}

const argv = process.argv.slice(3);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const theme = opt('theme', 'editorial');

const { compileToPlan, loadTheme } = await import('../dist/compiler.js');

const md = fs.readFileSync(file, 'utf-8');
const t = loadTheme(theme);
const { plan } = compileToPlan(md, t, path.basename(file), { baseDir: path.dirname(file) });

// 只取"排版决策"，不取任何与绘制相关的实现细节：
// 每页 → 落在这页的每个块「是谁 / 什么类型 / 用什么变体 / 估多高 / 内容指纹」。
// 这些数字变了，就是分页逻辑变了；没变而 PNG 变了，只可能是光栅化差异。
const fp = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 12);

const shape = plan.pages.map((items, i) => ({
  page: i + 1,
  blocks: items.map((it) => ({
    id: it.block?.id ?? null,
    type: it.block?.type ?? null,
    variant: it.variant ?? null,
    h: round(it.estimated),
    fp: fp(it.block ?? null),
  })),
}));

function round(n) {
  return typeof n === 'number' ? Math.round(n * 1000) / 1000 : null;
}

const json = JSON.stringify(shape);
const hash = crypto.createHash('sha256').update(json).digest('hex');

if (argv.includes('--json')) {
  console.log(JSON.stringify({ file: path.basename(file), theme, pages: shape.length, hash }));
} else {
  console.log(`${hash} ${shape.length}`);
}
