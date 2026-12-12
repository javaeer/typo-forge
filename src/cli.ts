#!/usr/bin/env node
// CLI：render / check / selftest / themes
import * as fs from 'fs';
import * as path from 'path';
import { compileAndRender, compileToPlan, loadTheme } from './compiler';
import { parseMarkdown } from './parser';
import { supportedPlatforms } from './adapters';
import { parseChart, chartToSVG, chartHeight } from './chart';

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
  typoforge mcp                # MCP Server (stdio)
  typoforge theme <list|export|import|validate|factory> ...
  typoforge brand <list|init>
  typoforge plugins
  typoforge platforms                   # 列出 16 个注册平台
  typoforge chart check  <file.md>       # 只校验图表块契约
  typoforge chart preview <file.md>      # 输出图表 SVG 到 stdout

选项:
  --theme      主题 id 或 JSON 路径（editorial / swiss）
  --platform   输出平台（typoforge platforms 查看全部 ${supportedPlatforms().length} 个）
  --brand      品牌资产 id（覆盖页眉页脚与强调色）
  --plugins    启用插件（默认关闭以保证确定性）
  -o           输出目录（默认 output）`);
    return;
  }

  if (cmd === 'mcp') {
    const { startMCP } = require('./mcp');
    startMCP();
    return;
  }

  if (cmd === 'studio') {
    const { startStudio } = require('./studio');
    startStudio(parseInt(arg('--port', '4321'), 10));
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
    const dir = path.resolve(process.cwd(), 'themes');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
    console.log('可用主题：');
    files.forEach((f) => {
      const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
      console.log(`  · ${t.id.padEnd(12)} ${t.name}`);
    });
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
    const { loadPlugins } = require('./plugin');
    const list = loadPlugins();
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
    const manifest = await compileAndRender(md, {
      theme,
      platform,
      outDir,
      source: path.basename(file),
      brand: has('--brand') ? arg('--brand', '') : undefined,
      plugins: has('--plugins'),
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
