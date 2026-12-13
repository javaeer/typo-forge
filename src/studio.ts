// S3 Studio：零构建本地 Web 编辑器（Node 原生 HTTP，无前端框架无打包）
// v0.7：参数台收口 —— 画幅 / 纸张 / 配色 / 字体 / 版式 全部可视化，且每条配置都能还原成 CLI 命令
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { compileAndRender, compileToPlan, loadTheme } from './compiler';
import { buildHTML } from './renderer';
import { platformInfo } from './platforms/registry';
import { editableBlocks, patchBlock } from './binding';
import { applyOverrides } from './design/override';
import { listHostFonts } from './design/fonts';
import { RATIO_PRESETS, PAPER_PRESETS, COLOR_SLOTS, ARCHETYPE_LABELS, DENSITY_LABELS } from './design/catalog';
import { ARCHETYPE_IDS, DENSITY_IDS } from './design/recipe';
import { SUPPORT, supportSummary } from './support';
import { FONT_URL_BASE, faceFileFromUrl } from './design/subsets';
import { listBrands, validateTheme } from './ecosystem';
import { normalizeState, stateToOptions, stateToCli, summarize, StudioState, MD_SNIPPETS } from './studio-options';
import { zipDir } from './zip';
import { assetDirs } from './paths';

const ROOT = process.cwd();
const OUT_ROOT = path.join(ROOT, 'output');

/** Markdown 来源：文件名 + 所在目录。目录用来解析相对图片路径，缺了它图片就只在 cwd 下找 */
function sourceOf(file?: string): { source: string; baseDir?: string } {
  if (!file) return { source: 'studio.md' };
  return { source: path.basename(file), baseDir: path.dirname(file) };
}
const UPLOAD_DIR = path.join(ROOT, '.studio', 'uploads');

function json(res: http.ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function readRaw(req: http.IncomingMessage, limit = 12 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new Error('文件过大（上限 12MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---------- 配置：所有下拉的选项都从引擎真相源生成，前端不写死任何一项 ----------

let fontCache: { family: string; cjk: boolean }[] | null = null;
function hostFamilies(): { family: string; cjk: boolean }[] {
  if (!fontCache) {
    const seen = new Map<string, boolean>();
    for (const f of listHostFonts()) {
      if (!seen.has(f.family)) seen.set(f.family, f.cjk);
      else if (f.cjk) seen.set(f.family, true);
    }
    fontCache = [...seen.entries()]
      .map(([family, cjk]) => ({ family, cjk }))
      .sort((a, b) => Number(b.cjk) - Number(a.cjk) || a.family.localeCompare(b.family));
  }
  return fontCache;
}

function themeFiles(): { key: string; group: 'template' | 'generated' }[] {
  // 全局安装后内置主题在包根下，不在 cwd —— 必须走 assetDirs（见 paths.ts）
  const dirs = assetDirs('themes');
  if (!dirs.length) return [];
  const seen = new Set<string>();
  const out: { key: string; group: 'template' | 'generated' }[] = [];
  for (const dir of dirs) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const key = path.basename(f, '.json');
      if (seen.has(key)) continue; // 用户目录同名主题覆盖内置
      seen.add(key);
      out.push({ key, group: 'template' });
    }
  }
  // themes/generated 是 gen-themes.sh 的量产产物（5 原型 × 5 密度 × N 色相）。
  // key 带 generated/ 前缀，loadTheme 拼 themes/<key>.json 正好命中。
  for (const dir of dirs) {
    const gen = path.join(dir, 'generated');
    if (!fs.existsSync(gen)) continue;
    for (const f of fs.readdirSync(gen).filter((n) => n.endsWith('.json')).sort()) {
      const key = path.basename(f, '.json');
      if (seen.has(`generated/${key}`)) continue;
      seen.add(`generated/${key}`);
      out.push({ key: `generated/${key}`, group: 'generated' });
    }
  }
  return out;
}

function themeList(): { id: string; name: string; group: string }[] {
  return themeFiles().map(({ key, group }) => {
    if (group === 'generated') {
      // 量产主题的 json 里 name 只是原型名（bold / swiss…），重名没法选，直接用文件名
      return { id: key, name: key.replace('generated/', ''), group };
    }
    try {
      const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes', `${key}.json`), 'utf-8'));
      return { id: key, name: t.name || t.id || key, group };
    } catch {
      return { id: key, name: key, group };
    }
  });
}

interface StudioConfig {
  themes: { id: string; name: string; group: string }[];
  platforms: { id: string; label: string; kind: string }[];
  brands: { id: string; name: string }[];
  ratios: typeof RATIO_PRESETS;
  papers: typeof PAPER_PRESETS;
  archetypes: { id: string; label: string }[];
  densities: { id: string; label: string }[];
  colors: typeof COLOR_SLOTS;
  fonts: { family: string; cjk: boolean }[];
}

function readConfig(): StudioConfig {
  return {
    themes: themeList(),
    platforms: platformInfo().map((p) => ({ id: p.id, label: p.label, kind: p.kind })),
    brands: listBrands().map((b) => ({ id: b.id, name: b.name })),
    ratios: RATIO_PRESETS,
    papers: PAPER_PRESETS,
    archetypes: ARCHETYPE_IDS.map((id) => ({ id, label: ARCHETYPE_LABELS[id] })),
    densities: DENSITY_IDS.map((id) => ({ id, label: DENSITY_LABELS[id] })),
    colors: COLOR_SLOTS,
    fonts: hostFamilies(),
  };
}

// ---------- token 组装：与 CLI 共用 applyOverrides，语义零分叉 ----------

function buildToken(s: StudioState): { token: ReturnType<typeof loadTheme>; notes: string[]; baseColors: Record<string, string> } {
  const base = loadTheme(s.theme, s.brand || undefined);
  const { token, notes } = applyOverrides(base, stateToOptions(s));
  const baseColors: Record<string, string> = {};
  for (const { key } of COLOR_SLOTS) baseColors[key] = base.color[key];
  return { token, notes, baseColors };
}

function safeBase(name: string): string {
  const b = path.basename(name).replace(/[^\w.\-()\u4e00-\u9fa5]/g, '_');
  return b || 'upload.bin';
}

// ---------- 页面：参数台（右栏）用服务端注入的选项生成 ----------

function optgroup(title: string, items: { value: string; label: string }[]): string {
  if (!items.length) return '';
  return `<optgroup label="${title}">${items.map((i) => `<option value="${i.value}">${i.label}</option>`).join('')}</optgroup>`;
}

function pageHTML(cfg: StudioConfig): string {
  const ratioGroups = ['竖版', '横版', '方形', '纸张开本', '超宽'];
  const ratioOpts = ['<option value="">跟随主题（1080×1440）</option>']
    .concat(
      ratioGroups
        .map((g) => optgroup(g, cfg.ratios.filter((r) => r.group === g).map((r) => ({ value: r.id, label: r.label }))))
        .join('')
    )
    .join('');
  const paperOpts = cfg.papers.map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
  const colorRows = cfg.colors
    .map(
      (c) => `<div class="color-row">
        <label title="${c.hint}">${c.label}</label>
        <input type="color" data-color="${c.key}" title="${c.hint}">
        <input type="text" class="hex" data-hex="${c.key}" placeholder="跟随主题" spellcheck="false">
        <button class="mini" data-clear="${c.key}" title="回到主题色">↺</button>
      </div>`
    )
    .join('');
  const fontOpts = () =>
    ['<option value="">跟随主题</option>']
      .concat(optgroup('中文字体', cfg.fonts.filter((f) => f.cjk).map((f) => ({ value: f.family, label: f.family }))))
      .concat(optgroup('其他字体', cfg.fonts.filter((f) => !f.cjk).map((f) => ({ value: f.family, label: f.family }))))
      .join('');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TypoForge Studio</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{--bg:#141414;--bg2:#181818;--bg3:#1f1f1f;--line:#2c2c2c;--txt:#e8e8e8;--dim:#8a8a8a;--accent:#e60000}
  body{font-family:"Noto Sans CJK SC",system-ui,sans-serif;background:var(--bg);color:var(--txt);height:100vh;display:flex;flex-direction:column;overflow:hidden;font-size:13px}
  header{height:56px;display:flex;align-items:center;gap:10px;padding:0 16px;border-bottom:1px solid var(--line);flex:none;overflow:hidden}
  .logo{font-weight:700;letter-spacing:1px;color:#fff;white-space:nowrap;flex:none}
  .logo span{color:var(--accent)}
  .spacer{flex:1}
  select,button,input,textarea{background:#232323;color:var(--txt);border:1px solid #3a3a3a;border-radius:4px;padding:6px 10px;font-size:12px;font-family:inherit}
  select{cursor:pointer;max-width:260px}
  button{cursor:pointer}
  button:hover{border-color:#555}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
  button.mini{padding:2px 6px;font-size:11px;line-height:1.4}
  select.mini{padding:2px 4px;font-size:11px;max-width:112px}
  button:disabled{opacity:.5;cursor:not-allowed}
  button.on{background:#2b2b2b;border-color:#666;color:#fff}
  #btnPanel{min-width:74px}
  .filetag{font-size:10px;color:#8ab;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:monospace}
  .pane-title .tools{display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0}
  .dropmask{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;
    background:rgba(12,12,12,.82);border:2px dashed var(--accent);color:#fff;font-size:15px;letter-spacing:1px}
  body.dragging .dropmask{display:flex}
  textarea#md.dragover{outline:2px dashed var(--accent);outline-offset:-6px}
  .status{font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px}
  .err{color:#ff6b6b}
  main{flex:1;display:grid;grid-template-columns:minmax(300px,26%) 210px 1fr 316px;min-height:0}
  body.no-panel .panel{display:none}
  /* 收回参数台后的列模板按断点分别定义 —— 见文件末尾媒体查询：
     若这里写死 3 列，1320px 以下块大纲已被隐藏，col2 会把预览挤成 210px 窄条 */
  .pane{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line)}
  .pane-title{padding:9px 12px;font-size:11px;color:var(--dim);border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:8px;letter-spacing:1px;text-transform:uppercase;flex:none}
  textarea#md{flex:1;resize:none;background:var(--bg2);border:0;padding:16px;font-family:"Noto Sans Mono CJK SC",monospace;font-size:13px;line-height:1.75;outline:none;color:#ddd;border-radius:0}
  .outline{flex:1;overflow:auto;padding:8px}
  .oblock{padding:7px 9px;margin-bottom:3px;border-radius:4px;cursor:pointer;font-size:12px;color:#bbb;border-left:3px solid transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .oblock:hover{background:#242424;color:#fff}
  .oblock.active{background:#2a1a1a;border-left-color:var(--accent);color:#fff}
  .oblock .tag{display:inline-block;font-size:9px;padding:1px 5px;border:1px solid #444;border-radius:3px;margin-right:6px;color:#888;vertical-align:middle}
  .edit-panel{padding:10px;border-top:1px solid var(--line);background:var(--bg2);display:none;flex:none}
  .edit-panel.show{display:block}
  .edit-panel label{font-size:11px;color:var(--accent);display:block;margin-bottom:6px}
  .edit-panel textarea{width:100%;min-height:74px;resize:vertical;font-size:12px;line-height:1.6;padding:8px}
  .edit-panel .actions{display:flex;gap:8px;margin-top:8px;justify-content:flex-end}
  .hint{font-size:11px;color:#666;padding:8px 12px;line-height:1.7}
  .preview-pane{display:flex;flex-direction:column;min-width:0;min-height:0;background:#1c1c1c;position:relative}
  .preview-bar{flex:none;height:36px;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid var(--line);font-size:11px;color:var(--dim);letter-spacing:.5px}
  .preview-bar b{color:#ddd;font-weight:600}
  .cards-wrap{flex:1;overflow:auto;padding:22px}
  .cards{display:flex;flex-wrap:wrap;gap:20px 22px;justify-content:center;align-items:flex-start}
  .cardwrap{display:flex;flex-direction:column;align-items:center;gap:6px}
  .cap{font-size:10px;color:#777;letter-spacing:1px}
  .card{position:relative;overflow:hidden;border-radius:2px;box-shadow:0 10px 34px rgba(0,0,0,.55);background:#fff;flex:0 0 auto}
  .card iframe{border:0;transform-origin:top left;pointer-events:none;display:block}
  
  .panel{display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line);background:var(--bg2)}
  .panel-head{flex:none;padding:10px 14px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:1px;color:var(--dim);text-transform:uppercase}
  .panel-body{flex:1;overflow:auto;padding:4px 0 30px}
  details.sec{border-bottom:1px solid var(--line)}
  details.sec>summary{cursor:pointer;padding:11px 14px;font-size:12px;color:#ddd;display:flex;align-items:center;gap:8px;list-style:none;user-select:none}
  details.sec>summary::-webkit-details-marker{display:none}
  details.sec>summary::before{content:"▸";color:#666;font-size:10px;transition:transform .15s}
  details.sec[open]>summary::before{transform:rotate(90deg)}
  details.sec>summary .badge{margin-left:auto;font-size:10px;color:#777;font-weight:400;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sec-body{padding:2px 14px 14px}
  .field{display:flex;align-items:center;gap:8px;margin-bottom:9px}
  .field>label{width:56px;flex:none;font-size:11px;color:var(--dim)}
  .field select,.field input[type=text]{flex:1;min-width:0;font-size:12px;padding:5px 8px}
  .field .unit{font-size:10px;color:#666;width:22px;flex:none}
  .color-row{display:flex;align-items:center;gap:7px;margin-bottom:8px}
  .color-row>label{width:48px;flex:none;font-size:11px;color:var(--dim)}
  .color-row input[type=color]{width:28px;height:26px;padding:0;border:1px solid #444;background:none;flex:none;cursor:pointer}
  .color-row input.hex{flex:1;min-width:0;font-family:monospace;font-size:11px;padding:4px 6px}
  .row-btns{display:flex;gap:8px;margin-top:6px}
  .row-btns button{flex:1;font-size:11px;padding:5px}
  .note{font-size:10px;color:#666;line-height:1.6;margin-top:6px}
  pre.cli{white-space:pre-wrap;word-break:break-all;background:#111;border:1px solid #333;border-radius:4px;padding:8px;font-size:10.5px;line-height:1.6;color:#9ad;margin-top:8px;max-height:150px;overflow:auto}
  .export-card{flex:none;border-top:1px solid var(--line);background:#101a10;padding:10px 16px;font-size:11px;display:none}
  .export-card.show{display:block}
  .export-card a{color:#7fd67f;text-decoration:none;margin-right:12px;border-bottom:1px dashed #3a5a3a}
  .export-card a:hover{color:#b6ffb6}
  .export-card .path{color:#6a8a6a;font-family:monospace;font-size:10px}
  .toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(20px);background:#2a2a2a;border:1px solid #444;color:#fff;padding:9px 18px;border-radius:6px;font-size:12px;opacity:0;pointer-events:none;transition:all .2s}
  .toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
  .hide{display:none!important}
  @media(min-width:1321px){body.no-panel main{grid-template-columns:minmax(300px,26%) 210px 1fr}}
  @media(max-width:1320px){main{grid-template-columns:minmax(260px,30%) 1fr 300px}.outline-pane{display:none}
    body.no-panel main{grid-template-columns:minmax(260px,34%) 1fr}}
  @media(max-width:1040px){main{grid-template-columns:1fr}.source-pane{display:none}.panel{position:fixed;right:0;top:56px;bottom:0;width:316px;z-index:20;box-shadow:-8px 0 30px rgba(0,0,0,.6)}
    body.no-panel main{grid-template-columns:1fr}}
  .support-pop{position:fixed;right:16px;top:54px;width:min(560px,92vw);max-height:72vh;overflow:auto;
    background:var(--bg);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.18);
    padding:14px 16px;display:none;z-index:60;font-size:12px;line-height:1.7}
  .support-pop.on{display:block}
  .support-pop h4{margin:0 0 8px;font-size:12px;letter-spacing:1px;color:var(--muted)}
  .support-pop table{width:100%;border-collapse:collapse}
  .support-pop th,.support-pop td{text-align:left;padding:4px 6px;border-bottom:1px solid var(--line);vertical-align:top}
  .support-pop th{font-weight:600;color:var(--muted);font-size:11px;letter-spacing:.5px}
  .support-pop .st{white-space:nowrap;font-weight:600}
  .support-pop .st.full{color:#1a7f4b}.support-pop .st.partial{color:#a86b00}.support-pop .st.none{color:#b3261e}
  .support-pop .tip{margin-top:10px;color:var(--muted)}
</style></head><body>
<header>
  <div class="logo">TYPO<span>FORGE</span> STUDIO</div>
  <select id="theme" title="主题"></select>
  <select id="platform" title="输出平台">${cfg.platforms.map((p) => `<option value="${p.id}">${p.label}</option>`).join('')}</select>
  <select id="brand" title="品牌资产"><option value="">无品牌</option>${cfg.brands.map((b) => `<option value="${b.id}">${b.name}</option>`).join('')}</select>
  <div class="spacer"></div>
  <span class="status" id="status">就绪</span>
  <button id="btnPanel" title="显示/隐藏参数台">参数台</button>
  <button id="btnLink" title="复制当前配置的分享链接">链接</button>
  <button id="btnSupport" title="这个引擎支持哪些 Markdown 语法">支持</button>
  <button class="primary" id="btnExport">导出产物</button>
</header>
<div class="support-pop" id="supportPop">
  <h4>语法支持 · ${(() => { const x = supportSummary(); return `${x.total} 项（完整 ${x.full} / 有限制 ${x.partial} / 不支持 ${x.none}）`; })()}</h4>
  <table><thead><tr><th>语法</th><th>支持</th><th>说明</th><th>起始</th></tr></thead><tbody>
  ${SUPPORT.map((r) => `<tr><td>${r.syntax}</td><td class="st ${r.status}">${r.status === 'full' ? '完整' : r.status === 'partial' ? '有限制' : '不支持'}</td><td>${r.note || ''}</td><td>${r.since || ''}</td></tr>`).join('')}
  </tbody></table>
  <p class="tip">这份表格与 README、<code>typoforge check</code> 的输出同源（src/support.ts），不会出现"文档说支持、代码不支持"。</p>
</div>
<main>
  <section class="pane source-pane">
    <div class="pane-title"><span>MARKDOWN 源码</span>
      <span class="tools"><span class="filetag" id="fileTag"></span><span id="meta">—</span>
      <select id="insKind" class="mini" title="在光标处插入指令块">
        <option value="">插入指令块…</option>${MD_SNIPPETS.map((s) => `<option value="${s.id}">${s.label}</option>`).join('')}
      </select>
      <button class="mini" id="btnOpenMd" title="打开本地 .md 文件（也可直接拖进来，或用 Ctrl/⌘+O）">打开 .md</button></span>
    </div>
    <textarea id="md" spellcheck="false" placeholder="在这里写内容，或把 .md 文件拖进来…"></textarea>
    <input type="file" id="mFile" accept=".md,.markdown,.mdx,.txt,text/markdown,text/plain" class="hide">
  </section>
  <section class="pane outline-pane">
    <div class="pane-title"><span>块大纲</span><span id="outline-count">—</span></div>
    <div class="outline" id="outline"></div>
    <div class="edit-panel" id="editPanel">
      <label id="editLabel">编辑块</label>
      <textarea id="editText"></textarea>
      <div class="actions"><button id="editCancel">取消</button><button class="primary" id="editSave">写回源码</button></div>
    </div>
    <div class="hint">点选块 → 改文字 → 写回源码（双向绑定）</div>
  </section>
  <section class="preview-pane">
    <div class="preview-bar">
      <span>画幅 <b id="iCanvas">—</b></span>
      <span>纸张 <b id="iPaper">—</b></span>
      <span>字体 <b id="iFont">—</b></span>
      <span class="spacer"></span>
      <span id="iPages">—</span>
    </div>
    <div class="cards-wrap"><div class="cards" id="cards"></div></div>
    <div class="export-card" id="exportCard"></div>
  </section>
  <aside class="panel" id="panel">
    <div class="panel-head"><span>参数台</span><button class="mini" id="btnReset" title="清空全部覆盖，回到主题">全部重置</button></div>
    <div class="panel-body">

      <details class="sec" open><summary>画幅<span class="badge" id="bdCanvas">跟随主题</span></summary>
        <div class="sec-body">
          <div class="field"><label>比例</label><select id="ratio">${ratioOpts}</select></div>
          <div class="field"><label>精确</label><input type="text" id="size" placeholder="如 1080x1440（优先于比例）" spellcheck="false"></div>
          <div class="row-btns"><button id="btnRatioClear">回到主题画幅</button></div>
          <div class="note">改画幅会按面积温和缩放字号与留白（基准 3:4 时倍率为 1，零影响）。</div>
        </div>
      </details>

      <details class="sec" open><summary>纸张<span class="badge" id="bdPaper">纯色</span></summary>
        <div class="sec-body">
          <div class="field"><label>类型</label><select id="paper">${paperOpts}</select></div>
          <div class="field" data-kinds="grid dots lines noise"><label>格宽</label><input type="text" id="pSize" placeholder="px" spellcheck="false"><span class="unit">px</span></div>
          <div class="field" data-kinds="lines gradient"><label>角度</label><input type="text" id="pAngle" placeholder="deg" spellcheck="false"><span class="unit">°</span></div>
          <div class="field" data-kinds="grid dots lines linen noise"><label>纹理色</label><input type="color" id="pColor"><input type="text" class="hex" id="pColorHex" placeholder="跟随次要色" spellcheck="false"></div>
          <div class="field" data-kinds="noise gradient image"><label>透明度</label><input type="text" id="pOpacity" placeholder="1" spellcheck="false"></div>
          <div class="field" data-kinds="gradient"><label>起始色</label><input type="color" id="pFrom"><input type="text" class="hex" id="pFromHex" placeholder="跟随背景" spellcheck="false"></div>
          <div class="field" data-kinds="gradient"><label>结束色</label><input type="color" id="pTo"><input type="text" class="hex" id="pToHex" placeholder="跟随卡片面" spellcheck="false"></div>
          <div class="field" data-kinds="image"><label>图片</label><input type="text" id="pImage" placeholder="./bg.png 或上传" spellcheck="false"></div>
          <div class="field" data-kinds="image"><label>铺法</label><select id="pFit"><option value="cover">cover 填满</option><option value="contain">contain 完整</option><option value="repeat">repeat 平铺</option></select></div>
          <div class="row-btns" data-kinds="image"><button id="pUpload">上传图片</button></div>
          <input type="file" id="pFile" accept="image/*" class="hide">
          <div class="note">全纹理确定性生成：噪点用固定种子点阵，不用浏览器随机噪声，跨机渲染一致。</div>
        </div>
      </details>

      <details class="sec" open><summary>配色<span class="badge" id="bdColor">跟随主题</span></summary>
        <div class="sec-body">
          ${colorRows}
          <div class="row-btns"><button id="btnColorsFill">回填主题色</button><button id="btnColorsClear">全部回主题</button></div>
          <div class="note">改强调色会同步重算图表色板，避免「正文换了色、图表还是旧色」。</div>
        </div>
      </details>

      <details class="sec" open><summary>字体<span class="badge" id="bdFont">跟随主题</span></summary>
        <div class="sec-body">
          <div class="field"><label>正文</label><select id="font">${fontOpts()}</select></div>
          <div class="field"><label>等宽</label><select id="mono">${fontOpts()}</select></div>
          <div class="field"><label>字体文件</label><input type="text" id="fontFiles" placeholder="可选：./x.ttf，逗号分隔" spellcheck="false"></div>
          <div class="row-btns"><button id="fUpload">上传字体文件</button></div>
          <input type="file" id="fFile" accept=".ttf,.otf,.ttc,.woff,.woff2" class="hide">
          <div class="note">选了宿主机字体后会自动 base64 内嵌 @font-face，换机器不掉字、排版不变。</div>
        </div>
      </details>

      <details class="sec" open><summary>版式<span class="badge" id="bdRecipe">跟随主题</span></summary>
        <div class="sec-body">
          <div class="field"><label>原型</label><select id="archetype"><option value="">跟随主题</option>${cfg.archetypes.map((a) => `<option value="${a.id}">${a.label}</option>`).join('')}</select></div>
          <div class="field"><label>密度</label><select id="density"><option value="">跟随主题</option>${cfg.densities.map((d) => `<option value="${d.id}">${d.label}</option>`).join('')}</select></div>
          <div class="note">原型换骨架（标题装饰 / 列表符号 / 栅格 / 页眉页脚），密度换呼吸感（行高 / 段距 / 字阶）。</div>
        </div>
      </details>

      <details class="sec"><summary>另存为主题<span class="badge" id="bdSave"></span></summary>
        <div class="sec-body">
          <div class="field"><label>id</label><input type="text" id="saveId" placeholder="studio-mine" spellcheck="false"></div>
          <div class="field"><label>名称</label><input type="text" id="saveName" placeholder="我的主题" spellcheck="false"></div>
          <div class="row-btns"><button id="btnSaveTheme">写入 themes/</button></div>
          <div class="note">把当前覆盖烘焙成正式主题 JSON（字体 base64 不入库），随后可直接 --theme 引用。</div>
        </div>
      </details>

      <details class="sec" open><summary>等价命令<span class="badge">可复制</span></summary>
        <div class="sec-body">
          <pre class="cli" id="cli">—</pre>
          <div class="row-btns"><button id="btnCopyCli">复制 CLI 命令</button></div>
          <div class="note">面板上每一项都能落到一条命令 —— 预览满意后带出去批量跑，结果逐字节一致。</div>
        </div>
      </details>

    </div>
  </aside>
</main>
<div class="dropmask" id="dropmask">松开即可导入 Markdown（.md / .markdown / .mdx / .txt）</div>
<div class="toast" id="toast"></div>
<script>
const $ = (id) => document.getElementById(id);
const md = $('md'), cards = $('cards'), statusEl = $('status'), outline = $('outline');
// 指令块模板由 studio-options 单一维护，这里只负责注入（避免模板字符串二次转义）
const SNIPS = ${JSON.stringify(Object.fromEntries(MD_SNIPPETS.map((s) => [s.id, s.text])))};
const editPanel = $('editPanel'), editText = $('editText'), editLabel = $('editLabel');
let timer = null, currentBlock = null, outlineData = [], lastCli = '', baseColors = {}, themeColors = {};
let seq = 0;   // 预览请求序号：快速改参数时丢弃过期响应，避免卡片与状态栏错位

const S = { theme: 'editorial', platform: 'xhs', brand: '', ratio: '', size: '', paper: 'solid',
            paperOpts: {}, colors: {}, font: '', mono: '', fontFiles: [], archetype: '', density: '',
            file: '', panel: true };

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1800);
}
function setStatus(msg, isErr) {
  statusEl.className = 'status' + (isErr ? ' err' : '');
  statusEl.textContent = msg;
}
// ---- 状态序列化进 URL，刷新/分享不丢配置 ----
function saveHash() {
  const s = JSON.stringify(S);
  history.replaceState(null, '', '#' + encodeURIComponent(s));
}
function loadHash() {
  if (!location.hash || location.hash.length < 3) return false;
  try {
    const raw = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    for (const k of Object.keys(S)) if (raw[k] !== undefined) S[k] = raw[k];
    if (!Array.isArray(S.fontFiles)) S.fontFiles = [];
    if (!S.paperOpts || typeof S.paperOpts !== 'object') S.paperOpts = {};
    if (!S.colors || typeof S.colors !== 'object') S.colors = {};
    return true;
  } catch (e) { return false; }
}
async function loadThemes(keep) {
  const r = await fetch('/api/themes'); const list = await r.json();
  // 分组显示：设计模板（人手调的）与量产主题（gen-themes 出的）分开，避免两百项糊在一起
  const groups = [['template', '设计模板'], ['generated', '量产主题 · 5 原型 × 5 密度']];
  let html = '';
  for (const [g, label] of groups) {
    const items = list.filter(t => (t.group || 'template') === g);
    if (!items.length) continue;
    html += '<optgroup label="' + label + '">' +
      items.map(t => '<option value="' + t.id + '">' + t.name + '</option>').join('') + '</optgroup>';
  }
  $('theme').innerHTML = html || list.map(t => '<option value="' + t.id + '">' + t.name + '</option>').join('');
  if (keep && list.some(t => t.id === keep)) $('theme').value = keep;
  else if (list.length) $('theme').value = S.theme = list[0].id;
}
// ---- 控件 ↔ 状态 ----
function syncControls() {
  $('fileTag').textContent = S.file ? S.file.split('/').pop() : '';
  $('fileTag').title = S.file || '';
  $('theme').value = S.theme;
  $('platform').value = S.platform;
  $('brand').value = S.brand || '';
  $('ratio').value = S.ratio || '';
  $('size').value = S.size || '';
  $('paper').value = S.paper;
  $('archetype').value = S.archetype || '';
  $('density').value = S.density || '';
  $('font').value = S.font || '';
  $('mono').value = S.mono || '';
  $('fontFiles').value = (S.fontFiles || []).join(', ');
  const po = S.paperOpts || {};
  $('pSize').value = po.size == null ? '' : po.size;
  $('pAngle').value = po.angle == null ? '' : po.angle;
  $('pOpacity').value = po.opacity == null ? '' : po.opacity;
  $('pImage').value = po.image || '';
  $('pFit').value = po.fit || 'cover';
  $('pColor').value = po.color || '#cccccc'; $('pColorHex').value = po.color || '';
  $('pFrom').value = po.from || '#ffffff'; $('pFromHex').value = po.from || '';
  $('pTo').value = po.to || '#eeeeee'; $('pToHex').value = po.to || '';
  for (const k of ['accent','bg','fg','muted','surface','border']) {
    const v = S.colors[k] || '';
    const ci = document.querySelector('input[data-color="' + k + '"]');
    const hi = document.querySelector('input[data-hex="' + k + '"]');
    if (ci) ci.value = v || (baseColors[k] || '#888888');
    if (hi) hi.value = v;
  }
  updatePaperFields();
  updateBadges();
}
function updatePaperFields() {
  document.querySelectorAll('[data-kinds]').forEach(el => {
    const kinds = el.getAttribute('data-kinds').split(' ');
    el.classList.toggle('hide', !kinds.includes(S.paper));
  });
}
function updateBadges() {
  const po = S.paperOpts || {};
  $('bdCanvas').textContent = S.size ? S.size : (S.ratio ? S.ratio : '跟随主题');
  $('bdPaper').textContent = S.paper === 'solid' ? '纯色' : S.paper + (po.size ? ' · ' + po.size + 'px' : '');
  const n = Object.keys(S.colors).length;
  $('bdColor').textContent = n ? n + ' 项覆盖' : '跟随主题';
  $('bdFont').textContent = S.font ? S.font.slice(0, 18) : '跟随主题';
  $('bdRecipe').textContent = (S.archetype || '主题') + ' / ' + (S.density || '主题');
}
function schedule() { clearTimeout(timer); timer = setTimeout(preview, 450); }
function touched() { updateBadges(); saveHash(); schedule(); }

// ---- 预览 ----
async function preview() {
  const my = ++seq;
  setStatus('排版中…');
  try {
    const r = await fetch('/api/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, state: S }) });
    const d = await r.json();
    if (my !== seq) return;                     // 已有更新的请求，丢弃这次结果
    if (!r.ok) throw new Error(d.error || '预览失败');
    baseColors = d.baseColors || baseColors;
    themeColors = d.themeColors || themeColors;
    lastCli = d.cli || '';
    $('cli').textContent = lastCli;
    renderCards(d);
    outlineData = d.outline || [];
    const meta = d.meta;
    $('meta').textContent = meta.blocks + ' 块 / ' + meta.pages + ' 页';
    $('outline-count').textContent = outlineData.length + ' 项';
    $('iCanvas').textContent = meta.canvas.width + '×' + meta.canvas.height;
    $('iPaper').textContent = meta.paper;
    $('iFont').textContent = meta.font;
    $('iPages').textContent = meta.pages + ' 页 · ' + meta.platform;
    renderOutline();
    const sums = d.summary || [];
    setStatus(sums.length ? '已同步 · ' + sums.join(' · ') : '已同步 · 全程跟随主题');
  } catch (e) { setStatus(e.message, true); }
}
function renderCards(d) {
  const w = d.meta.canvas.width, h = d.meta.canvas.height;
  const aspect = w / h;
  const maxW = aspect < 0.9 ? 380 : (aspect <= 1.15 ? 420 : 620);   // 横画幅给足宽度，才看得清
  const maxH = Math.max(300, window.innerHeight - 190);
  let cw = maxW, ch = Math.round(cw * h / w);
  if (ch > maxH) { ch = maxH; cw = Math.round(ch * w / h); }
  const scale = cw / w;
  const decode = (b64) => decodeURIComponent(escape(atob(b64)));
  cards.innerHTML = '';
  d.html.forEach((b64, i) => {
    const outer = document.createElement('div');
    outer.className = 'cardwrap';
    const wrap = document.createElement('div');
    wrap.className = 'card';
    wrap.style.width = cw + 'px'; wrap.style.height = ch + 'px';
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-same-origin');
    f.srcdoc = decode(b64);
    f.style.width = w + 'px'; f.style.height = h + 'px';
    f.style.transform = 'scale(' + scale + ')';
    wrap.appendChild(f);
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = '第 ' + (i + 1) + ' / ' + d.html.length + ' 页';
    outer.appendChild(wrap); outer.appendChild(cap);
    cards.appendChild(outer);
  });
}
// ---- 块大纲与双向绑定 ----
function renderOutline() {
  outline.innerHTML = '';
  outlineData.forEach(b => {
    const el = document.createElement('div');
    el.className = 'oblock' + (currentBlock === b.id ? ' active' : '');
    const txt = (b.text || '').replace(/\\n/g, ' ').slice(0, 20) || '(空)';
    el.innerHTML = '<span class="tag">' + b.type + '</span>' + txt;
    el.onclick = () => selectBlock(b);
    outline.appendChild(el);
  });
}
function selectBlock(b) {
  currentBlock = b.id;
  editLabel.textContent = '编辑块 ' + b.id + ' · ' + b.type + ' · 行 ' + (b.start + 1) + '-' + (b.end + 1);
  editText.value = b.text;
  editPanel.classList.add('show');
  renderOutline();
  const lines = md.value.split('\\n');
  let before = 0;
  for (let i = 0; i < b.start; i++) before += lines[i].length + 1;
  md.focus(); md.setSelectionRange(before, before);
  md.scrollTop = Math.max(0, b.start * 24 - md.clientHeight / 2);
}
$('editCancel').onclick = () => { editPanel.classList.remove('show'); currentBlock = null; renderOutline(); };
$('editSave').onclick = async () => {
  if (!currentBlock) return;
  setStatus('写回源码中…');
  try {
    const r = await fetch('/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, id: currentBlock, text: editText.value, state: S }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '写回失败');
    md.value = d.markdown;
    editPanel.classList.remove('show'); currentBlock = null;
    await preview(); toast('已写回源码并重新排版');
  } catch (e) { setStatus(e.message, true); }
};

// ---- 控件事件 ----
$('theme').onchange = (e) => { S.theme = e.target.value; syncControls(); touched(); };
$('platform').onchange = (e) => { S.platform = e.target.value; touched(); };
$('brand').onchange = (e) => { S.brand = e.target.value; touched(); };
$('ratio').onchange = (e) => { S.ratio = e.target.value; if (S.ratio) S.size = ''; syncControls(); touched(); };
$('size').onchange = (e) => { S.size = e.target.value.trim(); if (S.size) S.ratio = ''; syncControls(); touched(); };
$('btnRatioClear').onclick = () => { S.ratio = ''; S.size = ''; syncControls(); touched(); };
$('paper').onchange = (e) => {
  S.paper = e.target.value;
  S.paperOpts = {};
  if (S.paper === 'image') S.paperOpts.fit = 'cover';
  syncControls(); touched();
};
function paperNum(id, key) {
  $(id).onchange = (e) => {
    const v = e.target.value.trim();
    if (v === '') delete S.paperOpts[key]; else S.paperOpts[key] = Number(v);
    saveHash(); touched();
  };
}
paperNum('pSize', 'size'); paperNum('pAngle', 'angle'); paperNum('pOpacity', 'opacity');
$('pImage').onchange = (e) => { S.paperOpts.image = e.target.value.trim() || undefined; touched(); };
$('pFit').onchange = (e) => { S.paperOpts.fit = e.target.value; touched(); };
function wireColor(colorId, hexId, key, target) {
  const ci = $(colorId), hi = $(hexId);
  ci.oninput = () => { target[key] = ci.value; hi.value = ci.value; touched(); };
  hi.onchange = () => {
    const v = hi.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) { target[key] = v; ci.value = v; }
    else if (v === '') delete target[key];
    else { toast('颜色需为 #RRGGBB'); return; }
    touched();
  };
}
wireColor('pColor', 'pColorHex', 'color', S.paperOpts);
wireColor('pFrom', 'pFromHex', 'from', S.paperOpts);
wireColor('pTo', 'pToHex', 'to', S.paperOpts);
document.querySelectorAll('input[data-color]').forEach(ci => {
  const k = ci.getAttribute('data-color');
  const hi = document.querySelector('input[data-hex="' + k + '"]');
  ci.oninput = () => { S.colors[k] = ci.value; hi.value = ci.value; touched(); };
  hi.onchange = () => {
    const v = hi.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) { S.colors[k] = v; ci.value = v; }
    else if (v === '') delete S.colors[k];
    else { toast('颜色需为 #RRGGBB'); return; }
    touched();
  };
});
document.querySelectorAll('button[data-clear]').forEach(btn => {
  btn.onclick = () => {
    const k = btn.getAttribute('data-clear');
    delete S.colors[k];
    const hi = document.querySelector('input[data-hex="' + k + '"]');
    const ci = document.querySelector('input[data-color="' + k + '"]');
    if (hi) hi.value = '';
    if (ci) ci.value = baseColors[k] || '#888888';
    touched();
  };
});
$('btnColorsFill').onclick = () => { for (const k of ['accent','bg','fg','muted','surface','border']) if (themeColors[k]) S.colors[k] = themeColors[k]; syncControls(); touched(); };
$('btnColorsClear').onclick = () => { S.colors = {}; syncControls(); touched(); };
$('font').onchange = (e) => { S.font = e.target.value; touched(); };
$('mono').onchange = (e) => { S.mono = e.target.value; touched(); };
$('fontFiles').onchange = (e) => { S.fontFiles = e.target.value.split(',').map(x => x.trim()).filter(Boolean); touched(); };
$('archetype').onchange = (e) => { S.archetype = e.target.value; touched(); };
$('density').onchange = (e) => { S.density = e.target.value; touched(); };
$('btnReset').onclick = () => {
  S.ratio = ''; S.size = ''; S.paper = 'solid'; S.paperOpts = {}; S.colors = {};
  S.font = ''; S.mono = ''; S.fontFiles = []; S.archetype = ''; S.density = ''; S.brand = '';
  syncControls(); touched(); toast('已回到主题默认');
};
// ---- 参数台展开/收起（状态进 URL，刷新后保持；断点列模板见 CSS 媒体查询）----
function syncPanel() {
  const open = S.panel !== false;
  document.body.classList.toggle('no-panel', !open);
  const b = $('btnPanel');
  b.classList.toggle('on', open);
  b.textContent = open ? '参数台 ◂' : '参数台 ▸';
  b.title = open ? '收起参数台（Ctrl/⌘ + .）' : '展开参数台（Ctrl/⌘ + .）';
}
function togglePanel() { S.panel = S.panel === false; syncPanel(); saveHash(); }
$('btnPanel').onclick = togglePanel;
$('btnSupport').onclick = () => $('supportPop').classList.toggle('on');
$('btnLink').onclick = async () => {
  saveHash();
  try { await navigator.clipboard.writeText(location.href); toast('链接已复制（含当前全部参数）'); }
  catch (e) { toast('复制失败，可手动复制地址栏'); }
};
$('btnCopyCli').onclick = async () => {
  try { await navigator.clipboard.writeText(lastCli); toast('CLI 命令已复制'); }
  catch (e) { toast('复制失败，请手动选中'); }
};

// ---- 打开 Markdown：按钮 / 拖放 / Ctrl+O 三条入口，全部收敛到 openMd() ----
const MD_EXT = /\\.(md|markdown|mdx|txt)$/i;
function openMd(file) {
  if (!file) return;
  if (!MD_EXT.test(file.name) && !/^text\\//.test(file.type)) { toast('只支持 .md / .markdown / .mdx / .txt'); return; }
  if (file.size > 8 * 1024 * 1024) { toast('文件过大（上限 8MB）'); return; }
  setStatus('读取中…');
  const fr = new FileReader();
  fr.onerror = () => setStatus('读取失败', true);
  fr.onload = async () => {
    md.value = String(fr.result || '').replace(/^\\uFEFF/, '');      // 去掉 Windows 记事本的 BOM
    $('fileTag').textContent = file.name;
    currentBlock = null; editPanel.classList.remove('show'); renderOutline();
    saveHash();
    await preview();
    toast('已载入 ' + file.name + '（' + md.value.length + ' 字）');
    // 顺手存进 .studio/uploads：等价命令里的输入路径才真能跑
    try {
      const r2 = await fetch('/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
      const d2 = await r2.json();
      if (r2.ok && d2.path) { S.file = d2.path; $('fileTag').title = d2.path; saveHash(); preview(); }
    } catch (e) { /* 预览已成功，上传失败不打断 */ }
  };
  fr.readAsText(file, 'utf-8');
}
$('btnOpenMd').onclick = () => $('mFile').click();
$('mFile').onchange = (e) => { openMd(e.target.files[0]); e.target.value = ''; };
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); $('mFile').click(); }
});
// 拖放：整页接管，免得浏览器直接打开文件把编辑器冲掉
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) openMd(f);
});

// ---- 上传：图片 / 字体文件都落到 .studio/uploads ----
async function upload(file, onDone) {
  const fd = file;
  const r = await fetch('/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', body: fd });
  const d = await r.json();
  if (!r.ok) { toast(d.error || '上传失败'); return; }
  onDone(d.path); toast('已上传：' + d.path);
}
$('pUpload').onclick = () => $('pFile').click();
$('pFile').onchange = (e) => { if (e.target.files[0]) upload(e.target.files[0], (p) => { S.paperOpts.image = p; syncControls(); touched(); }); };
$('fUpload').onclick = () => $('fFile').click();
$('fFile').onchange = (e) => {
  if (!e.target.files[0]) return;
  upload(e.target.files[0], (p) => { S.fontFiles = (S.fontFiles || []).concat([p]); syncControls(); touched(); });
};

// ---- 另存为主题 ----
$('btnSaveTheme').onclick = async () => {
  const id = $('saveId').value.trim(), name = $('saveName').value.trim();
  if (!id) { toast('请填主题 id'); return; }
  setStatus('写入主题中…');
  try {
    const r = await fetch('/api/theme/save', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: name || id, state: S }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '保存失败');
    toast('已写入 ' + d.path);
    await loadThemes(d.id);
    S.theme = d.id; syncControls(); touched();
  } catch (e) { setStatus(e.message, true); }
};

// ---- 导出 ----
$('btnExport').onclick = async () => {
  const btn = $('btnExport'); btn.disabled = true; setStatus('导出中…');
  try {
    const r = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, state: S }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '导出失败');
    const links = d.outputs.map(o => '<a href="' + o.url + '" target="_blank">' + o.name + '</a>').join('');
    $('exportCard').className = 'export-card show';
    $('exportCard').innerHTML = '<div>' + links + '<a href="' + d.zipUrl + '"><b>⤓ 全部打包 .zip</b></a></div>' +
      '<div class="path">' + d.outDir + '</div>';
    setStatus('导出完成：' + d.outputs.length + ' 个文件');
  } catch (e) { setStatus(e.message, true); }
  finally { btn.disabled = false; }
};

// 插入指令块模板：光标处插入，插完光标落到模板末尾，直接就能改写
$('insKind').onchange = (e) => {
  const k = e.target.value;
  e.target.value = '';
  if (!SNIPS[k]) return;
  const s = md.selectionStart == null ? md.value.length : md.selectionStart;
  const en = md.selectionEnd == null ? s : md.selectionEnd;
  md.value = md.value.slice(0, s) + SNIPS[k] + md.value.slice(en);
  const pos = s + SNIPS[k].length;
  md.focus();
  md.setSelectionRange(pos, pos);
  saveHash();
  schedule();
};

md.addEventListener('input', () => { saveHash(); schedule(); });
md.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); preview(); } });
window.addEventListener('resize', () => { if (outlineData.length) preview(); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === '.') { e.preventDefault(); togglePanel(); }
});

(async () => {
  const restored = loadHash();
  await loadThemes(S.theme);
  try { const r = await fetch('/api/demo'); md.value = await r.text(); } catch (e) { md.value = '# 标题\\n\\n正文'; }
  syncControls();
  syncPanel();
  if (!restored) saveHash();
  await preview();
})();
</script></body></html>`;
}

// ---------- 服务 ----------

export interface StudioServer {
  server: http.Server;
  listen(port: number): Promise<number>;
}

export function createStudioServer(): StudioServer {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const p = url.pathname;

      if (p === '/' || p === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(pageHTML(readConfig()));
        return;
      }

      // 预览用字体字节：只暴露清单里的文件名（白名单，防穿越）
      if (p.startsWith('/fonts/')) {
        const file = faceFileFromUrl(`http://x${p}`);
        if (!file) { res.writeHead(404); res.end('font not found'); return; }
        res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=86400' });
        res.end(fs.readFileSync(file));
        return;
      }

      if (p === '/api/config') return json(res, 200, readConfig());
      if (p === '/api/themes') return json(res, 200, themeList());

      if (p === '/api/demo') {
        const demo = path.join(ROOT, 'examples', 'demo.md');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(fs.existsSync(demo) ? fs.readFileSync(demo, 'utf-8') : '# 标题\n\n正文');
        return;
      }

      if (p === '/api/preview' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const st = normalizeState(body.state);
        const { token, notes, baseColors } = buildToken(st);
        const sc = sourceOf(st.file);
        const { ir, plan } = compileToPlan(body.markdown || '', token, sc.source, { baseDir: sc.baseDir });
        const total = plan.pages.length;
        // 预览是**浏览器**渲染的，拿不到 playwright 的 route —— 假域名在这里必然 404，
        // 结果就是"预览用系统字体、导出用内置字集"，所见非所得。
        // 所以把字体 URL 指到本服务自己的 /fonts/ 上（下面有对应路由）。
        // 端口从请求的 Host 头拿：listen(0) 时真实端口只有这里知道
        const fontBase = `http://${req.headers.host || '127.0.0.1'}/fonts/`;
        const pages = plan.pages.map((slots, i) =>
          buildHTML(slots, token, i + 1, total, 1).split(FONT_URL_BASE).join(fontBase));
        return json(res, 200, {
          blocks: ir.blocks.length,
          pages: total,
          html: pages.map((h) => Buffer.from(h, 'utf-8').toString('base64')),
          outline: editableBlocks(ir.blocks),
          meta: {
            blocks: ir.blocks.length,
            pages: total,
            platform: st.platform,
            canvas: { width: token.canvas.width, height: token.canvas.height },
            paper: token.paper ? token.paper.kind : 'solid',
            font: token.type.family,
            recipe: `${token.recipe?.archetype || 'editorial'}/${token.recipe?.density || 'normal'}`,
            notes,
          },
          baseColors,
          themeColors: token.color,
          summary: summarize(st),
          cli: stateToCli(st),
        });
      }

      if (p === '/api/patch' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const st = normalizeState(body.state);
        const { token } = buildToken(st);
        const sc = sourceOf(st.file);
        const { ir } = compileToPlan(body.markdown || '', token, sc.source, { baseDir: sc.baseDir });
        const block = ir.blocks.find((b) => b.id === body.id);
        if (!block) return json(res, 404, { error: `块不存在：${body.id}` });
        return json(res, 200, { markdown: patchBlock(body.markdown || '', block, String(body.text ?? '')) });
      }

      if (p === '/api/export' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const st = normalizeState(body.state);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const dirName = `studio-${stamp}`;
        const outDir = path.join(OUT_ROOT, dirName);
        const sc = sourceOf(st.file);
        const manifest = await compileAndRender(body.markdown || '', {
          theme: st.theme,
          platform: st.platform,
          brand: st.brand || undefined,
          outDir,
          source: sc.source,
          baseDir: sc.baseDir,
          ...stateToOptions(st),
        });
        const outputs = manifest.outputs.map((o) => ({
          name: path.basename(o.file),
          url: `/api/file?d=${encodeURIComponent(dirName)}&f=${encodeURIComponent(path.basename(o.file))}`,
        }));
        return json(res, 200, {
          outDir: path.relative(ROOT, outDir),
          outputs,
          zipUrl: `/api/zip?d=${encodeURIComponent(dirName)}`,
          cli: stateToCli(st),
        });
      }

      if (p === '/api/file') {
        const d = url.searchParams.get('d') || '';
        const f = url.searchParams.get('f') || '';
        if (!/^[\w.\-]+$/.test(d) || !f) return json(res, 400, { error: '参数非法' });
        const dir = path.join(OUT_ROOT, d);
        const file = path.resolve(dir, f);
        if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return json(res, 404, { error: '文件不存在' });
        const ext = path.extname(file).toLowerCase();
        const mime =
          ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
          : ext === '.pdf' ? 'application/pdf' : ext === '.html' ? 'text/html; charset=utf-8'
          : ext === '.json' ? 'application/json; charset=utf-8' : ext === '.svg' ? 'image/svg+xml'
          : 'text/plain; charset=utf-8';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(file));
        return;
      }

      if (p === '/api/zip') {
        const d = url.searchParams.get('d') || '';
        if (!/^[\w.\-]+$/.test(d)) return json(res, 400, { error: '参数非法' });
        const dir = path.join(OUT_ROOT, d);
        if (!fs.existsSync(dir)) return json(res, 404, { error: '目录不存在' });
        const buf = zipDir(dir);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${d}.zip"`,
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        });
        res.end(buf);
        return;
      }

      if (p === '/api/upload' && req.method === 'POST') {
        const name = safeBase(url.searchParams.get('name') || 'upload.bin');
        const buf = await readRaw(req);
        if (!buf.length) return json(res, 400, { error: '空文件' });
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        const target = path.join(UPLOAD_DIR, name);
        fs.writeFileSync(target, buf);
        return json(res, 200, { path: path.relative(ROOT, target) });
      }

      if (p === '/api/theme/save' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const id = String(body.id || '').trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,40}$/.test(id)) return json(res, 400, { error: 'id 只能是字母数字._-，2-40 字符' });
        const st = normalizeState(body.state);
        const { token } = buildToken(st);
        const out = { ...token, id, name: String(body.name || id) };
        // 字体 base64 体积大且与机器绑定，不写进主题（改用 --font 时自动内嵌）
        delete out.fontFace;
        delete out.extends;
        const errs = validateTheme(out);
        if (errs.length) return json(res, 400, { error: `主题校验失败：${errs.join('; ')}` });
        const file = path.join(ROOT, 'themes', `${id}.json`);
        fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
        return json(res, 200, { id, path: path.relative(ROOT, file) });
      }

      return json(res, 404, { error: 'Not found' });
    } catch (e: any) {
      console.error('[studio]', e.message || e);
      return json(res, 500, { error: e.message || String(e) });
    }
  });
  return {
    server,
    listen(port: number) {
      // 端口占用时必须 reject，否则 Promise 永远挂着、进程静默不动 —— 用户看到的是「启动没反应」
      return new Promise<number>((resolve, reject) => {
        const onError = (e: NodeJS.ErrnoException) => {
          server.removeListener('listening', onListening);
          reject(e);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port);
      });
    },
  };
}

/** 用系统默认浏览器打开；失败不要紧，调用方已经打印了可点链接 */
function openExternal(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => { /* 无 xdg-open 的极简系统，忽略 */ });
    child.unref();
  } catch {
    /* 忽略：链接已打印 */
  }
}

/** 端口顺延：4321 被占就试 4322，最多 10 次（施工图 §21.3） */
const PORT_RETRY = 10;

export async function startStudio(port = 4321, opts: { open?: boolean } = {}): Promise<void> {
  const { listen } = createStudioServer();

  let actual = -1;
  let lastErr: unknown = null;
  for (let i = 0; i < PORT_RETRY; i++) {
    try {
      actual = await listen(port + i);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if ((e as NodeJS.ErrnoException)?.code !== 'EADDRINUSE') throw e;
    }
  }
  if (lastErr || actual < 0) {
    console.error(`[studio] ${port}–${port + PORT_RETRY - 1} 端口都被占用，请用 --port 指定其他端口`);
    process.exitCode = 1;
    return;
  }

  const url = `http://localhost:${actual}`;
  console.log(`TypoForge Studio 已启动 → ${url}`);
  if (actual !== port) console.log(`（${port} 被占用，已自动改用 ${actual}）`);
  console.log('参数台：画幅 / 纸张 / 配色 / 字体 / 版式 · 右上「导出产物」支持单文件与 zip 打包');
  console.log('按 Ctrl+C 停止');

  // 只做检测提示，不在这里下载 —— 下载推迟到第一次真正出图（施工图坑 21-b）
  try {
    const { ensureBrowser } = require('./bootstrap') as typeof import('./bootstrap');
    const st = await ensureBrowser(false);
    if (!st.ok) {
      console.log('');
      console.log('⚠ 尚未检测到渲染引擎。第一次预览会自动下载 Chromium（约 150MB，需几分钟），');
      console.log('  也可以先手动执行：npx playwright install chromium');
    }
  } catch {
    /* 检测失败不影响启动 */
  }

  if (opts.open !== false) openExternal(url);
}

// 供测试使用
export type { StudioState };
