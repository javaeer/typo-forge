#!/usr/bin/env node
// CLI：render / check / selftest / themes
import * as fs from 'fs';
import * as path from 'path';
import { compileAndRender, compileToPlan, loadTheme } from './compiler';
import { parseMarkdown } from './parser';
import { supportedPlatforms } from './adapters';

const args = process.argv.slice(2);
const cmd = args[0];

function arg(name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
function has(name: string): boolean {
  return args.includes(name);
}

async function main() {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`TypoForge · 确定性图文排版引擎

用法:
  typoforge render <file.md> [--theme editorial] [--platform xhs] [-o output]
  typoforge check  <file.md> [--theme editorial]
  typoforge selftest
  typoforge themes
  typoforge studio  [--port 4321]

选项:
  --theme      主题 id 或 JSON 路径（editorial / swiss）
  --platform   输出平台（${supportedPlatforms().join(' / ')}）
  -o           输出目录（默认 output）`);
    return;
  }

  if (cmd === 'studio') {
    const { startStudio } = require('./studio');
    startStudio(parseInt(arg('--port', '4321'), 10));
    return;
  }

  if (cmd === 'themes') {
    const dir = path.resolve(process.cwd(), 'themes');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
    console.log('可用主题：');
    files.forEach((f) => {
      const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
      console.log(`  · ${t.id.padEnd(12)} ${t.name}`);
    });
    return;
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
    console.log('全部自检通过 ✓');
    return;
  }

  const file = args[1];
  if (!file || !fs.existsSync(file)) {
    console.error(`文件不存在：${file || '(未指定)'}`);
    process.exit(1);
  }
  const md = fs.readFileSync(file, 'utf-8');
  const theme = arg('--theme', 'editorial');
  const platform = arg('--platform', 'xhs') as any;

  if (cmd === 'check') {
    const token = loadTheme(theme);
    const { ir, plan } = compileToPlan(md, token, file);
    console.log(`体检报告 · ${path.basename(file)}`);
    console.log(`  标题：${ir.meta.title || '(无)'}`);
    console.log(`  块数：${ir.blocks.length}`);
    console.log(`  预计页数：${plan.pages.length}`);
    plan.pages.forEach((p, i) => {
      const h = p.reduce((s, x) => s + x.estimated, 0);
      console.log(`  第 ${i + 1} 页：${p.length} 块 / 估算 ${Math.round(h)}px`);
    });
    return;
  }

  if (cmd === 'render') {
    const outDir = has('-o') ? arg('-o', 'output') : arg('--out', 'output');
    console.log('开始渲染…');
    const manifest = await compileAndRender(md, { theme, platform, outDir, source: path.basename(file) });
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
