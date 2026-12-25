// Studio 页面生成（A1 拆分）：参数台 HTML/CSS/JS 全在此，零前端框架。
// 从服务端真相源生成选项，前端不写死任何一项。会话令牌由服务层注入。
import { RATIO_PRESETS, PAPER_PRESETS, COLOR_SLOTS } from '../design/catalog';
import { SUPPORT, supportSummary } from '../support';
import { MD_SNIPPETS } from '../studio-options';
import { FONT_SIZE_PARTS, FONT_SIZE_MIN, FONT_SIZE_MAX } from '../design/type-parts';
import { IMAGE_FRAME_KINDS, IMAGE_BORDER_KINDS, IMAGE_SHADOW_KINDS, IMAGE_TONES, FRAME_MIN, FRAME_MAX } from '../design/image-frame';
import { MD_BLOCK_SNIPPETS } from '../blocks-edit';
import { TEMPLATES, TEMPLATE_GROUPS, defaultTemplate } from '../templates';
import { FM_KNOWN_KEYS } from '../frontmatter-edit';
import { htmlToMdSource } from '../html2md';
import { draftScriptSource } from './draft-source';

export interface StudioConfig {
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

function escHtml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function optgroup(title: string, items: { value: string; label: string }[]): string {
  if (!items.length) return '';
  return `<optgroup label="${escHtml(title)}">${items.map((i) => `<option value="${escHtml(i.value)}">${escHtml(i.label)}</option>`).join('')}</optgroup>`;
}

// 工具条插入菜单分组（v2.7）：与「插」弹层同源，都取 MD_BLOCK_SNIPPETS —— 一份真源
const INS_GROUPS: { label: string; ids: string[] }[] = [
  { label: '文本', ids: ['p', 'h2', 'h3', 'ul', 'task', 'ol', 'quote'] },
  { label: '结构', ids: ['table', 'img', 'code', 'divider', 'pagebreak'] },
  { label: '指令块', ids: ['stat', 'quoteHero', 'steps'] },
  { label: '扩展', ids: ['deflist', 'footnote'] },
];

export function pageHTML(cfg: StudioConfig, sessionToken: string, nonce = ''): string {
  const ratioGroups = ['竖版', '横版', '方形', '纸张开本', '超宽'];
  const ratioOpts = ['<option value="">跟随主题（1080×1440）</option>']
    .concat(
      ratioGroups
        .map((g) => optgroup(g, cfg.ratios.filter((r) => r.group === g).map((r) => ({ value: r.id, label: r.label }))))
        .join('')
    )
    .join('');
  const paperOpts = cfg.papers.map((p) => `<option value="${escHtml(p.id)}">${escHtml(p.label)}</option>`).join('');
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
  // 各级字号：按 group 分组渲染，每个部件一个独立 px 输入框（留空=跟随主题/倍率）
  const fsGroups = [...new Set(FONT_SIZE_PARTS.map((p) => p.group))];
  const fontSizeRows = fsGroups.map((g) => `
          <div class="fs-group">${g}</div>` + FONT_SIZE_PARTS.filter((p) => p.group === g)
        .map((p) => `<div class="field"><label title="独立控制「${p.label}」字号（${FONT_SIZE_MIN}–${FONT_SIZE_MAX}px）">${p.label}</label>
            <input type="text" class="fs-in" data-fs="${p.key}" placeholder="跟随" spellcheck="false"><span class="unit">px</span></div>`)
        .join('')).join('');
  const fontOpts = () =>
    ['<option value="">跟随主题</option>']
      .concat(optgroup('中文字体', cfg.fonts.filter((f) => f.cjk).map((f) => ({ value: f.family, label: f.family }))))
      .concat(optgroup('其他字体', cfg.fonts.filter((f) => !f.cjk).map((f) => ({ value: f.family, label: f.family }))))
      .join('');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TypoForge Studio</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='12' fill='%23141414'/%3E%3Cpath d='M16 20h32v8H36v22h-8V28H16z' fill='%23e60000'/%3E%3C/svg%3E">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{--bg:#141414;--bg2:#181818;--bg3:#1f1f1f;--line:#2c2c2c;--txt:#e8e8e8;--dim:#8a8a8a;--accent:#e60000}
  body{font-family:"Noto Sans CJK SC",system-ui,sans-serif;background:var(--bg);color:var(--txt);height:100vh;display:flex;flex-direction:column;overflow:hidden;font-size:13px}
  header{height:56px;display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid var(--line);flex:none;overflow:visible;position:relative;z-index:82}
  header select,header button,header summary{flex:none;white-space:nowrap}
  #theme{max-width:150px} #platform{max-width:164px} #brand{max-width:96px} #mode{max-width:78px}
  .logo{font-weight:700;letter-spacing:1px;color:#fff;white-space:nowrap;flex:none}
  .logo span{color:var(--accent)}
  .spacer{flex:1}
  select,button,input,textarea{background:#232323;color:var(--txt);border:1px solid #3a3a3a;border-radius:4px;padding:6px 10px;font-size:12px;font-family:inherit}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  select{cursor:pointer;max-width:260px}
  button{cursor:pointer}
  button:hover{border-color:#555}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
  button.mini{padding:2px 6px;font-size:11px;line-height:1.4}
  select.mini{padding:2px 4px;font-size:11px;max-width:112px}
  button:disabled{opacity:.5;cursor:not-allowed}
  button.on{background:#2b2b2b;border-color:#9a9a9a;color:#fff}
  #btnPanel{min-width:70px}
  details.more{position:relative;flex:none}
  details.more>summary{list-style:none;cursor:pointer;background:#232323;border:1px solid #3a3a3a;border-radius:4px;padding:6px 10px;font-size:12px}
  details.more>summary::-webkit-details-marker{display:none}
  details.more>summary:hover{border-color:#555}
  details.more .more-pop{position:absolute;right:0;top:34px;z-index:80;background:var(--bg3);border:1px solid #3a3a3a;border-radius:6px;padding:4px;display:flex;flex-direction:column;gap:2px;min-width:128px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
  details.more .more-pop button{text-align:left;padding:7px 10px;font-size:12px;background:transparent;border:0}
  details.more .more-pop button:hover{background:#2a2a2a}
  .filetag{font-size:10px;color:#8ab;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:monospace}
  .pane-title .tools{display:flex;align-items:center;gap:6px;min-width:0;text-transform:none;letter-spacing:0}
  .src-file{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--line);font-size:11px;color:var(--dim);background:var(--bg2)}
  .src-file .filetag{max-width:168px}
  .src-tools{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--line)}
  .src-tools button,.src-tools select{font-size:11px;padding:3px 8px}
  .src-tools select{max-width:108px}
  .mtabs{display:none}
  .dropmask{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;
    background:rgba(12,12,12,.82);border:2px dashed var(--accent);color:#fff;font-size:15px;letter-spacing:1px}
  body.dragging .dropmask{display:flex}
  textarea#md.dragover{outline:2px dashed var(--accent);outline-offset:-6px}
  .status{font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 168px;min-width:36px}
  .err{color:#ff6b6b}
  main{flex:1;display:grid;grid-template-columns:minmax(300px,26%) 210px 1fr 316px;min-height:0}
  body.no-panel .panel{display:none}
  /* 收回参数台后的列模板按断点分别定义 —— 见文件末尾媒体查询：
     若这里写死 3 列，1320px 以下块大纲已被隐藏，col2 会把预览挤成 210px 窄条 */
  .pane{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line)}
  .pane-title{padding:9px 12px;font-size:11px;color:var(--dim);border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:8px;letter-spacing:1px;text-transform:uppercase;flex:none}
  textarea#md{flex:1;resize:none;background:var(--bg2);border:0;padding:16px;font-family:"Noto Sans Mono CJK SC",monospace;font-size:13px;line-height:1.75;color:#ddd;border-radius:0}
  .outline{flex:1;overflow:auto;padding:8px}
  .oblock{padding:7px 9px;margin-bottom:3px;border-radius:4px;cursor:pointer;font-size:12px;color:#bbb;border-left:3px solid transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .oblock:hover{background:#242424;color:#fff}
  .oblock.active{background:#2a1a1a;border-left-color:var(--accent);color:#fff}
  .oblock .tag{display:inline-block;font-size:9px;padding:1px 5px;border:1px solid #444;border-radius:3px;margin-right:6px;color:#9a9a9a;vertical-align:middle}
  .edit-panel{padding:10px;border-top:1px solid var(--line);background:var(--bg2);display:none;flex:none}
  .edit-panel.show{display:block}
  .edit-panel label{font-size:11px;color:var(--accent);display:block;margin-bottom:6px}
  .edit-panel textarea{width:100%;min-height:74px;resize:vertical;font-size:12px;line-height:1.6;padding:8px}
  .edit-panel .actions{display:flex;gap:8px;margin-top:8px;justify-content:flex-end}
  .edit-form{max-height:340px;overflow:auto;padding-right:2px}
  .edit-form .frow{display:flex;align-items:center;gap:6px;margin-bottom:6px}
  .edit-form .frow>label{flex:none;width:64px;font-size:10.5px;color:var(--dim);margin:0}
  .edit-form .frow>input,.edit-form .frow>select,.edit-form .frow>textarea{flex:1;min-width:0;font-size:11.5px;padding:4px 6px}
  .edit-form .fsrc{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:4px;align-items:center}
  .edit-form .fsrc input[type=text]{flex:1 1 120px;min-width:0;font-size:11.5px;padding:4px 6px}
  .edit-form .fsrc button{flex:none;font-size:10.5px;padding:3px 6px;border:1px solid var(--line);border-radius:4px;background:#222;color:var(--txt);cursor:pointer}
  .edit-form .fthumb{max-width:100%;max-height:110px;border-radius:4px;border:1px solid var(--line);background:#111;object-fit:contain}
  .edit-form .fthumb-err{font-size:10.5px;color:#ff9a9a;margin-top:4px;line-height:1.5}
  .edit-form textarea{min-height:52px}
  .edit-form .grid{width:100%;border-collapse:collapse;margin:4px 0 6px;table-layout:fixed}
  .edit-form .grid th{font-size:10px;color:var(--dim);font-weight:500;padding:2px 3px;text-align:left}
  .edit-form .grid td{padding:1px 2px}
  .edit-form .grid input{width:100%;box-sizing:border-box;font-size:11px;padding:3px 4px}
  .edit-form .grid .rm{width:18px;height:18px;padding:0;line-height:1;font-size:10px}
  .edit-form .rowbtn{font-size:10.5px;padding:3px 7px;margin:2px 4px 2px 0}
  .edit-form .grp{font-size:10.5px;color:var(--dim);margin:8px 0 4px;border-top:1px dashed var(--line);padding-top:6px}
  .wide-modal{position:fixed;inset:0;z-index:75;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;padding:16px}
  .wide-modal.show{display:flex}
  .wide-modal-inner{width:min(860px,94vw);max-height:82vh;display:flex;flex-direction:column;background:var(--bg2);border:1px solid #444;border-radius:8px;box-shadow:0 16px 48px rgba(0,0,0,.7)}
  .wide-modal-body{flex:1;overflow:auto;padding:12px 16px}
  .wide-modal .grid-wrap{overflow-x:auto}
  .wide-modal .grid{table-layout:auto;width:100%;min-width:max-content}
  .wide-modal .grid input{min-width:96px}
  .wide-modal .actions{padding:10px 16px;border-top:1px solid var(--line);display:flex;justify-content:flex-end;gap:8px}
  .hint{font-size:11px;color:#9a9a9a;padding:8px 12px;line-height:1.7}
  .preview-pane{display:flex;flex-direction:column;min-width:0;min-height:0;background:#1c1c1c;position:relative}
  .preview-bar{flex:none;height:36px;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid var(--line);font-size:11px;color:var(--dim);letter-spacing:.5px}
  .preview-bar b{color:#ddd;font-weight:600}
  .cards-wrap{flex:1;overflow:auto;padding:22px}
  .cards{display:flex;flex-wrap:wrap;gap:20px 22px;justify-content:center;align-items:flex-start}
  .cardwrap{display:flex;flex-direction:column;align-items:center;gap:6px}
  .cap{font-size:10px;color:#9a9a9a;letter-spacing:1px}
  .card .page-warn{position:absolute;right:6px;top:6px;z-index:2;background:#3a2a10;border:1px solid #8a6a20;color:#f0d890;font-size:10px;padding:2px 6px;border-radius:3px;pointer-events:none}
  .oblock.card-active{outline:1px solid var(--accent);background:#2a1a1a}
  .zoom-ctl{display:inline-flex;align-items:center;gap:4px}
  .card{position:relative;overflow:hidden;border-radius:2px;box-shadow:0 10px 34px rgba(0,0,0,.55);background:#fff;flex:0 0 auto}
  .card iframe{border:0;transform-origin:top left;pointer-events:none;display:block}
  
  .panel{display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line);background:var(--bg2)}
  .panel-head{flex:none;padding:10px 14px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:1px;color:var(--dim);text-transform:uppercase}
  .panel-body{flex:1;overflow:auto;padding:4px 0 30px}
  details.sec{border-bottom:1px solid var(--line)}
  details.sec>summary{cursor:pointer;padding:11px 14px;font-size:12px;color:#ddd;display:flex;align-items:center;gap:8px;list-style:none;user-select:none}
  details.sec>summary::-webkit-details-marker{display:none}
  details.sec>summary::before{content:"▸";color:#9a9a9a;font-size:10px;transition:transform .15s}
  details.sec[open]>summary::before{transform:rotate(90deg)}
  details.sec>summary .badge{margin-left:auto;font-size:10px;color:#9a9a9a;font-weight:400;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sec-body{padding:2px 14px 14px}
  .field{display:flex;align-items:center;gap:8px;margin-bottom:9px}
  .field>label{width:56px;flex:none;font-size:11px;color:var(--dim)}
  .field select,.field input[type=text]{flex:1;min-width:0;font-size:12px;padding:5px 8px}
  .field.chrome{flex-wrap:wrap;row-gap:5px}
  .field.chrome>label{width:50px}
  .field.chrome select{flex:0 0 68px!important}
  .field.chrome .resolved{flex:1;min-width:0;font-size:10.5px;color:#9aa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .field.chrome .resolved.doc{color:#8ab}
  .field.chrome .resolved.none{color:#9a9a9a}
  .field.chrome input[type=text]{display:none;flex:1 1 100%!important}
  .field.chrome.custom .resolved{display:none}
  .field.chrome.custom input[type=text]{display:block}
  .field .unit{font-size:10px;color:#9a9a9a;width:22px;flex:none}
  .field input[type=range]{flex:1;min-width:0;accent-color:var(--accent);padding:0}
  .field .pct{width:42px;flex:none;text-align:right;font-size:11px;color:var(--dim);font-family:monospace}
  .fs-group{font-size:10px;color:var(--accent);letter-spacing:1px;margin:10px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--line)}
  .fs-group:first-of-type{margin-top:2px}
  .fs-in{font-family:monospace}
  .color-row{display:flex;align-items:center;gap:7px;margin-bottom:8px}
  .color-row>label{width:48px;flex:none;font-size:11px;color:var(--dim)}
  .color-row input[type=color]{width:28px;height:26px;padding:0;border:1px solid #444;background:none;flex:none;cursor:pointer}
  .color-row input.hex{flex:1;min-width:0;font-family:monospace;font-size:11px;padding:4px 6px}
  .row-btns{display:flex;gap:8px;margin-top:6px}
  .row-btns button{flex:1;font-size:11px;padding:5px}
  .note{font-size:10px;color:#9a9a9a;line-height:1.6;margin-top:6px}
  pre.cli{white-space:pre-wrap;word-break:break-all;background:#111;border:1px solid #333;border-radius:4px;padding:8px;font-size:10.5px;line-height:1.6;color:#9ad;margin-top:8px;max-height:150px;overflow:auto}
  .export-card{flex:none;border-top:1px solid var(--line);background:#101a10;padding:10px 16px;font-size:11px;display:none}
  .export-card.show{display:block;position:relative}
  .export-card .export-close{position:absolute;right:8px;top:8px;background:#1a241a;border:1px solid #3a5a3a;color:#b6ffb6}
  .confirm-modal{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.62);display:none;align-items:center;justify-content:center;padding:16px}
  .confirm-modal.show{display:flex}
  .confirm-box{width:min(460px,94vw);background:var(--bg3);border:1px solid #444;border-radius:8px;padding:16px 18px;box-shadow:0 16px 48px rgba(0,0,0,.7)}
  .confirm-box h4{font-size:13px;margin-bottom:8px;color:#fff}
  .confirm-box p{font-size:12px;line-height:1.7;color:#ccc;white-space:pre-line;margin-bottom:14px}
  .confirm-box .actions{display:flex;justify-content:flex-end;gap:8px}
  .export-card a{color:#7fd67f;text-decoration:none;margin-right:12px;border-bottom:1px dashed #3a5a3a}
  .export-card a:hover{color:#b6ffb6}
  .export-card .path{color:#6a8a6a;font-family:monospace;font-size:10px}
  .fm-add{display:flex;gap:6px;margin:6px 0}
  .fm-add input{flex:1;min-width:0;font-size:11.5px;padding:4px 6px}
  .fm-act{display:flex;justify-content:flex-end;margin-bottom:4px}
  .fm-row{display:flex;align-items:center;gap:6px;margin-bottom:5px}
  .fm-row>label{flex:none;width:62px;font-size:10.5px;color:var(--dim);margin:0}
  .fm-row>input{flex:1;min-width:0;font-size:11.5px;padding:4px 6px}
  .fm-row .rm{width:18px;height:18px;padding:0;line-height:1;font-size:10px;flex:none}
  .fm-slots{display:flex;flex-wrap:wrap;gap:6px}
  .fm-slots button{font-size:10px;padding:3px 8px;border:1px solid var(--line);border-radius:4px;background:#222;color:#bcd;cursor:pointer}
  .fm-slots button:hover{border-color:var(--accent);color:#fff}
  .draft-bar{display:none;flex:none;gap:10px;align-items:center;padding:8px 16px;background:#2a2410;border-bottom:1px solid #5a4a20;font-size:12px;color:#f0d890}
  .draft-bar.show{display:flex}
  .draft-bar span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .draft-bar button{font-size:11px;padding:4px 10px;border:1px solid #7a6630;border-radius:4px;background:#3a3218;color:#ffe8a0;cursor:pointer}
  .draft-bar button:hover{background:#4a3e1c}
  .source-tag{font-size:10px;color:#6a9a6a;white-space:nowrap}
  .source-tag.copy{color:#a08a60}
  .source-tag.dirty{color:#e0a060}
  .export-progress{display:flex;align-items:center;gap:10px;margin-bottom:6px}
  .export-progress .bar{flex:1;height:6px;background:#2c3a2c;border-radius:3px;overflow:hidden}
  .export-progress .bar i{display:block;height:100%;background:#7fd67f;transition:width .2s}
  .export-card.err{background:#2a1414;border-top:1px solid #6a2020}
  .export-card .err-title{color:#ff9a9a;font-weight:700;margin-bottom:6px}
  .export-card .err-msg{color:#f0d0d0;margin-bottom:4px}
  .export-card .err-tip{color:#bcd;margin-bottom:6px}
  .export-card .err-actions{display:flex;gap:10px;align-items:center;margin-top:6px}
  .export-card .err-actions button{font-size:11px;padding:4px 10px;border:1px solid #6a3030;background:#3a1c1c;color:#ffd0d0;cursor:pointer;border-radius:4px}
  .export-card pre.diag{max-height:140px;overflow:auto;background:#1a1010;padding:8px;font-size:10px;color:#d99;margin-top:8px;white-space:pre-wrap}
  .toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(20px);background:#2a2a2a;border:1px solid #444;color:#fff;padding:9px 18px;border-radius:6px;font-size:12px;opacity:0;pointer-events:none;transition:all .2s}
  .toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
  .hide{display:none!important}
  @media(min-width:1321px){body.no-panel main{grid-template-columns:minmax(300px,26%) 210px 1fr}}
  @media(max-width:1320px){main{grid-template-columns:minmax(260px,30%) 1fr 300px}.outline-pane{display:none}
    body.no-panel main{grid-template-columns:minmax(260px,34%) 1fr}}
  @media(max-width:1040px){main{grid-template-columns:1fr}
    .mtabs{display:flex;flex:none;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--bg2);position:relative;z-index:20}
    .preview-bar{flex-wrap:wrap;height:auto;min-height:36px;padding:6px 10px;gap:8px}
    .preview-bar>span:nth-child(1),.preview-bar>span:nth-child(2){display:none}
    .mtabs button{flex:1;font-size:12px;padding:6px}
    .mtabs button.on{border-color:var(--accent);color:#fff}
    .source-pane,.preview-pane,.panel{display:none}
    .panel{border-left:0}
    body.m-view-src .source-pane{display:flex}
    body.m-view-prev .preview-pane{display:flex}
    body.m-view-panel .panel{display:flex}
    body.m-view-outline .outline-pane{display:flex!important;position:static;width:auto;box-shadow:none}
    body.m-view-outline .source-pane,body.m-view-outline .preview-pane,body.m-view-outline .panel{display:none}
    body.m-view-outline .outline-mask{display:none}
    body.no-panel .panel{display:none!important}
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
  .support-pop .st.full{color:#5cd69a}.support-pop .st.partial{color:#f0b849}.support-pop .st.none{color:#ff7b72}
  .support-pop .tip{margin-top:10px;color:var(--muted)}

  /* ---- 三模式（v1.3 §25.2）：一个 body 类名切换，不做组件级显隐 ---- */
  body.mode-fast main{grid-template-columns:minmax(300px,30%) 1fr 316px}
  body.mode-fast.no-panel main{grid-template-columns:minmax(300px,34%) 1fr}
  body.mode-fast .outline-pane{display:none}
  /* 快模式默认只留模板与页眉页脚：后者是客户最常要改的（去品牌痕迹），不能藏在二级菜单里 */
  body.mode-fast .panel .sec:not(#secTpl):not(#secChrome){display:none}
  body.mode-fast .panel-head span::after{content:" · 简洁";color:var(--accent)}
  body.mode-src .preview-pane,body.mode-src .outline-pane,body.mode-src .panel{display:none}
  body.mode-src main{grid-template-columns:1fr}
  body.mode-src textarea#md{font-size:14px;line-height:1.9}

  /* 首屏模板卡片：比任何引导文案都有效 —— 第一屏是成品的形状 */
  .tpl-group{margin-bottom:10px}
  .tpl-group h4{margin:0 0 6px;font-size:10px;color:var(--dim);letter-spacing:1px;font-weight:600}
  .tpl-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:2px 0 4px}
  .tpl-card{border:1px solid var(--line);border-radius:6px;background:#1d1d1d;color:var(--txt);
    padding:10px;cursor:pointer;text-align:left;font-family:inherit;line-height:1.5;transition:border-color .12s}
  .tpl-card:hover{border-color:var(--accent);background:#231a1a}
  .tpl-card b{display:block;font-size:12px;margin-bottom:3px}
  .tpl-card span{font-size:10px;color:var(--dim)}
  .tpl-card .th{font-size:9px;color:#9a9a9a;margin-top:5px;letter-spacing:.5px}

  /* 块工具条：悬停出现，四个动作。放在大纲里而不是预览里 —— 预览是 srcdoc 产出物本身，
     往里注入脚本就等于改变了产出物，所见即所得当场失效 */
  .oblock{position:relative;padding-right:64px}
  .oblock .btns{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:none;gap:2px}
  .oblock:hover .btns,.oblock.active .btns,.oblock:focus-within .btns{display:flex}
  @media(hover:none){.oblock .btns{display:flex}}
  .oblock .btns button{padding:1px 4px;font-size:10px;line-height:1.5;background:#2a2a2a;border:1px solid #444;border-radius:3px}
  .oblock .btns button:hover{border-color:var(--accent);color:#fff}
  .blockpop{position:fixed;z-index:70;background:var(--bg3);border:1px solid #3a3a3a;border-radius:6px;
    padding:6px;display:flex;flex-wrap:wrap;gap:4px;max-width:260px;box-shadow:0 10px 30px rgba(0,0,0,.6)}
  .blockpop button{font-size:11px;padding:4px 8px;background:#242424;border:1px solid #3d3d3d;border-radius:4px}
  .blockpop button:hover{border-color:var(--accent);color:#fff}
  .tp-hint{font-size:10px;color:var(--dim);padding:6px 7px 2px}
  .tp-grid{display:grid;grid-template-columns:repeat(8,16px);gap:2px;padding:5px 7px 7px}
  .tp-grid button{width:16px;height:16px;padding:0;border:1px solid #3d3d3d;background:#242424;border-radius:2px;cursor:pointer}
  .tp-grid button.on{background:var(--accent);border-color:var(--accent)}

  /* B1：header 不裁切「更多 ▾」；≤1320px 用抽屉让块大纲/块级表单始终可达 */
  #btnOutline{display:none}
  @media(max-width:1320px){
    header select{flex:0 1 auto;min-width:56px}
    header #brand,header .status{display:none}
    #btnOutline{display:inline-flex}
  }
  @media(max-width:640px){
    header #theme,header #platform,header #mode{display:none}
    header .logo{font-size:11px}
    header .lg-studio{display:none}
    header #btnPanel{padding:6px 6px;min-width:0}
  }
  .outline-mask{position:fixed;inset:0;z-index:64;background:rgba(0,0,0,.55);display:none}
  body.outline-drawer .outline-mask{display:block}
  body.outline-drawer .outline-pane{display:flex!important;position:fixed;left:0;top:56px;bottom:0;width:min(320px,88vw);z-index:65;background:var(--bg2);box-shadow:0 0 30px rgba(0,0,0,.7)}
  body.outline-drawer .outline-pane .pane-title::after{content:"✕ 关闭大纲";cursor:pointer;color:var(--dim);font-size:10px}
</style></head><body>
<header>
  <div class="logo">TYPO<span>FORGE</span><em class="lg-studio" style="font-style:normal"> STUDIO</em></div>
  <select id="theme" title="主题"></select>
  <select id="platform" title="输出平台">${cfg.platforms.map((p) => `<option value="${p.id}">${p.label}</option>`).join('')}</select>
  <select id="brand" title="品牌资产"><option value="">无品牌</option>${cfg.brands.map((b) => `<option value="${b.id}">${b.name}</option>`).join('')}</select>
  <div class="spacer"></div>
  <span class="status" id="status">就绪</span>
  <select id="mode" title="界面模式：简洁只看模板与导出；完整全部参数；源码只写不预览">
    <option value="fast">简洁</option><option value="fine">完整</option><option value="src">源码</option>
  </select>
  <button id="btnOutline" title="打开块大纲与块级表单（Ctrl/⌘ + Shift + O）">大纲</button>
  <button id="btnPanel" title="显示/隐藏参数台">参数台</button>
  <details class="more" id="moreMenu"><summary title="更多操作">更多 ▾</summary>
    <div class="more-pop">
      <button id="btnLink" title="复制当前配置的分享链接">复制链接</button>
      <button id="btnSupport" title="这个引擎支持哪些 Markdown 语法">语法支持</button>
    </div>
  </details>
  <button class="primary" id="btnExport" title="导出当前稿件">导出产物</button>
</header>
<div class="mtabs" id="mtabs"><button data-m="src">源码</button><button data-m="outline">大纲</button><button data-m="prev" class="on">预览</button><button data-m="panel">参数</button></div>
<div class="outline-mask" id="outlineMask"></div>
<div class="confirm-modal" id="confirmModal"><div class="confirm-box">
  <h4 id="confirmTitle">确认</h4><p id="confirmMsg"></p>
  <div class="actions"><button id="confirmCancel">取消</button><button class="primary" id="confirmOk">确定</button></div>
</div></div>
<div class="wide-modal" id="wideEditModal"><div class="wide-modal-inner">
  <div class="panel-head"><span id="wideEditTitle">编辑数据</span><button class="mini" id="wideEditClose" title="关闭">✕</button></div>
  <div class="wide-modal-body" id="wideEditBody"></div>
  <div class="actions"><button id="wideEditCancel">取消</button><button class="primary" id="wideEditSave">写回源码</button></div>
</div></div>
<div class="draft-bar" id="draftBar"></div>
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
      <span class="tools"><span id="meta">—</span></span>
    </div>
    <div class="src-file"><span class="filetag" id="fileTag"></span><span class="source-tag" id="sourceTag"></span>
      <button class="mini hide" id="btnFmJump" title="跳回 frontmatter 开头"></button></div>
    <div class="src-tools">
      <button class="mini" id="btnOpenMd" title="打开本地 .md 文件（也可直接拖进来，或用 Ctrl/⌘+O）">打开</button>
      <button class="mini" id="btnSaveSource" title="显式写回源文件（Ctrl/⌘ + S；仅桌面版关联源文件时写回，浏览器模式下载副本）">保存</button>
      <button class="mini" id="btnUndo" title="撤销上一步块编辑（Ctrl/⌘ + Z）" aria-label="撤销">↶</button>
      <button class="mini" id="btnRedo" title="重做（Ctrl/⌘ + Shift + Z）" aria-label="重做">↷</button>
      <button class="mini" id="btnInsertImg" title="上传图片并插入到光标处（支持中文/空格文件名）">图片</button>
      <select id="insKind" class="mini" title="在光标处插入块">
        <option value="">插入块…</option>${INS_GROUPS.map((g) => `<optgroup label="${g.label}">${g.ids.map((id) => { const x = MD_BLOCK_SNIPPETS.find((s) => s.id === id); return x ? `<option value="${x.id}">${x.label}</option>` : ''; }).join('')}</optgroup>`).join('')}
      </select>
    </div>
    <textarea id="md" spellcheck="false" placeholder="在这里写内容，或把 .md 文件拖进来…"></textarea>
    <input type="file" id="mFile" accept=".md,.markdown,.mdx,.txt,text/markdown,text/plain" class="hide">
    <input type="file" id="mImgFile" accept="image/*" class="hide">
  </section>
  <section class="pane outline-pane">
    <div class="pane-title"><span>块大纲</span><span id="outline-count">—</span></div>
    <div class="outline" id="outline"></div>
    <div class="edit-panel" id="editPanel">
      <label id="editLabel">编辑块</label>
      <textarea id="editText"></textarea>
      <div class="edit-form hide" id="editForm"></div>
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
      <label class="zoom-ctl">缩放 <select id="zoomPreset" class="mini" title="预览缩放"><option value="fit">适应</option><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option></select></label>
      <select id="pageJump" class="mini" title="跳转到指定页"></select>
      <span id="iPages">—</span>
    </div>
    <div class="cards-wrap"><div class="cards" id="cards"></div></div>
    <div class="export-card" id="exportCard"></div>
  </section>
  <aside class="panel" id="panel">
    <div class="panel-head"><span>参数台</span><span style="display:flex;gap:6px"><button class="mini hide" id="btnUnlockParams" title="切换到完整模式，解锁全部参数">展开全部参数 →</button><button class="mini" id="btnReset" title="清空全部覆盖，回到主题">全部重置</button></span></div>
    <div class="panel-body">

      <details class="sec" id="secTpl" open><summary>从模板开始<span class="badge" id="bdTpl">16 张</span></summary>
        <div class="sec-body">
          <div id="tplGroups"></div>
          <div class="note">点一张就替换当前内容并自动配好主题。想从头写，直接在左边清空即可。</div>
        </div>
      </details>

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
          <div class="field"><label>字号</label><input type="range" id="fontScale" min="60" max="200" step="5" value="100"><span class="pct" id="fontScaleVal">100%</span></div>
          <div class="row-btns"><button id="btnFontScaleReset">字号回到 100%</button></div>
          <div class="note">选了宿主机字体后会自动 base64 内嵌 @font-face，换机器不掉字、排版不变。字号一次缩放全部文字（标题/正文/页眉页脚/表格/脚注），不改留白与行高；分页自动重算。</div>
        </div>
      </details>

      <details class="sec" open><summary>版式<span class="badge" id="bdRecipe">跟随主题</span></summary>
        <div class="sec-body">
          <div class="field"><label>原型</label><select id="archetype"><option value="">跟随主题</option>${cfg.archetypes.map((a) => `<option value="${a.id}">${a.label}</option>`).join('')}</select></div>
          <div class="field"><label>密度</label><select id="density"><option value="">跟随主题</option>${cfg.densities.map((d) => `<option value="${d.id}">${d.label}</option>`).join('')}</select></div>
          <div class="note">原型换骨架（标题装饰 / 列表符号 / 栅格 / 页眉页脚），密度换呼吸感（行高 / 段距 / 字阶）。</div>
        </div>
      </details>

      <details class="sec" id="secFontSize"><summary>各级字号<span class="badge" id="bdFontSize">跟随主题</span></summary>
        <div class="sec-body">
          <div class="note">每个部分可独立指定像素字号（${FONT_SIZE_MIN}–${FONT_SIZE_MAX}px），留空跟随主题/全局字号倍率；这里的覆盖优先级高于倍率与画幅。估算与实绘同源，分页自动重算。</div>
          ${fontSizeRows}
          <div class="row-btns"><button id="btnFontSizeClear">全部回到跟随</button></div>
        </div>
      </details>

      <details class="sec" id="secImageFrame"><summary>图片装裱<span class="badge" id="bdImageFrame">跟随预设</span></summary>
        <div class="sec-body">
          <div class="note">给图片加外框、纸底色与倾斜角度；单张图也可以在 Markdown 行尾写 {frame=sticky,tone=yellow,rotate=-3} 单独指定，优先级高于这里。</div>
          <div class="field"><label>帧样式</label><select id="imageFrame"><option value="">跟随预设</option>${IMAGE_FRAME_KINDS.map((k) => `<option value="${k}">${k}</option>`).join('')}</select></div>
          <div class="field"><label>外边框</label><select id="imageBorder"><option value="">跟随帧</option>${IMAGE_BORDER_KINDS.map((k) => `<option value="${k}">${k}</option>`).join('')}</select></div>
          <div class="field"><label>纸底色</label><select id="imageTone"><option value="">跟随帧</option>${IMAGE_TONES.map((k) => `<option value="${k}">${k}</option>`).join('')}</select></div>
          <div class="field"><label>倾斜</label><input type="range" id="imageRotate" min="${FRAME_MIN.rotate}" max="${FRAME_MAX.rotate}" step="1" value="0"><span class="pct" id="imageRotateVal">跟随帧</span></div>
          <div class="row-btns"><button id="btnImageFrameClear">全部回到跟随</button></div>
        </div>
      </details>

      <details class="sec" id="secFm"><summary>文档属性<span class="badge" id="bdFm">无</span></summary>
        <div class="sec-body">
          <div id="fmForm"></div>
          <div class="fm-add"><input type="text" id="fmNewKey" placeholder="新字段名，如 author" spellcheck="false"><button class="mini" id="fmAddBtn">添加</button></div>
          <div class="fm-act"><button class="mini primary" id="fmApply">应用到文档</button></div>
          <div class="note">写回 YAML 头部；留空表示删除该键。改完点「应用」。</div>
        </div>
      </details>

      <details class="sec" id="secChrome" open><summary>页眉页脚<span class="badge" id="bdChrome">跟随主题</span></summary>
        <div class="sec-body">
          <div class="field chrome" data-slot="header"><label>页眉</label>
            <select id="headerMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="headerVal"></span>
            <input type="text" id="headerText" placeholder="如 ACME / 内部" spellcheck="false"></div>
          <div class="field chrome" data-slot="kicker"><label>封面标识</label>
            <select id="kickerMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="kickerVal"></span>
            <input type="text" id="kickerText" placeholder="如 FEATURE / 专题" spellcheck="false"></div>
          <div class="field chrome" data-slot="footer"><label>页脚</label>
            <select id="footerMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="footerVal"></span>
            <input type="text" id="footerText" placeholder="如 每期一句 · 只写结论" spellcheck="false"></div>
          <div class="field chrome" data-slot="pageNumber"><label>页码</label>
            <select id="pageNumberMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="pageNumberVal"></span>
            <input type="text" id="pageNumberText" placeholder="如 第 {n} / {total} 页" spellcheck="false"></div>
          <div class="field chrome" data-slot="pageCode"><label>页脚编号</label>
            <select id="pageCodeMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="pageCodeVal"></span>
            <input type="text" id="pageCodeText" placeholder="如 P{n}" spellcheck="false"></div>
          <div class="field chrome" data-slot="badge"><label>徽标</label>
            <select id="badgeMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="badgeVal"></span>
            <input type="text" id="badgeText" placeholder="题头附加徽章（可选）" spellcheck="false"></div>
          <div class="field chrome" data-slot="prev"><label>上一章</label>
            <select id="prevMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="prevVal"></span>
            <input type="text" id="prevText" placeholder="如 第二章 · 杀年猪" spellcheck="false"></div>
          <div class="field chrome" data-slot="next"><label>下一章</label>
            <select id="nextMode"><option value="">跟随</option><option value="__remove__">移除</option><option value="__custom__">自定义</option></select>
            <span class="resolved" id="nextVal"></span>
            <input type="text" id="nextText" placeholder="如 第四章 · 接先人" spellcheck="false"></div>
          <div class="field hide" id="fmSlots"><label>文档字段</label><div class="fm-slots" id="fmSlotList"></div></div>
          <div class="note">八项各自独立：跟随主题/文档 / 移除 / 自定义。文档含 YAML frontmatter 时自动绑定封面标识（badge）、页眉（series·chapter·season）、页脚（footer）与章节导航（prev/next）；文案模板支持 {title} 与任意 frontmatter 键（{date} 需在 frontmatter 提供 date，否则报 FM-003）。优先级：自定义 &gt; frontmatter &gt; 主题。</div>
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
<script${nonce ? ` nonce="${nonce}"` : ''}>
// S3：会话令牌 —— 所有同源 API 请求自动带上，恶意外站页面拿不到它。
const __TF_TOKEN = '${sessionToken}';
const __tfFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const u = typeof input === 'string' ? input : (input && input.url) || '';
  if (u.indexOf('/api/') !== -1) {
    init = init || {};
    const headers = new Headers(init.headers || {});
    headers.set('X-TF-Token', __TF_TOKEN);
    return __tfFetch(input, Object.assign({}, init, { headers }));
  }
  return __tfFetch(input, init);
};
const $ = (id) => document.getElementById(id);
// S6：所有拼进 innerHTML 的字符串一律过 esc —— 主题名/模板/大纲/错误信息都可能来自不可信输入
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const md = $('md'), cards = $('cards'), statusEl = $('status'), outline = $('outline');
// 指令块模板由 studio-options 单一维护，这里只负责注入（避免模板字符串二次转义）
const SNIPS = ${JSON.stringify(Object.fromEntries(MD_BLOCK_SNIPPETS.map((s) => [s.id, s.text])))};
// 块级表单用的枚举与边界（服务端单一真源，前端只做展示）
const FRAME_META = ${JSON.stringify({
  kinds: IMAGE_FRAME_KINDS, borders: IMAGE_BORDER_KINDS, shadows: IMAGE_SHADOW_KINDS,
  tones: IMAGE_TONES, min: FRAME_MIN, max: FRAME_MAX,
})};
// 插入面板的 14 种块（§26.2）同样由服务端单一维护：模板自身合法性已被测试盯住
const MD_BLOCKS = ${JSON.stringify(MD_BLOCK_SNIPPETS.map((s) => ({ id: s.id, label: s.label, text: s.text, caret: s.caret })))};
// 各级字号的部件清单与边界由服务端单一维护（与 CLI / 估算 / 实绘同源）
const FS_PARTS = ${JSON.stringify(FONT_SIZE_PARTS)};
const FS_MIN = ${FONT_SIZE_MIN}, FS_MAX = ${FONT_SIZE_MAX};
const FS_DEFAULT = {};
// 富文本粘贴：把服务端那一份转换器的源码注进来（同一份实现，见 html2md.ts 的注释）
${htmlToMdSource()}
${draftScriptSource()}
const editPanel = $('editPanel'), editText = $('editText'), editLabel = $('editLabel'), editFormEl = $('editForm');
const FM_KNOWN = ${JSON.stringify(FM_KNOWN_KEYS)};
let timer = null, currentBlock = null, outlineData = [], lastCli = '', baseColors = {}, themeColors = {};
let lastChrome = {}, lastBindings = {}, lastFmKeys = [];
let seq = 0;   // 预览请求序号：快速改参数时丢弃过期响应，避免卡片与状态栏错位

const S = { theme: 'editorial', platform: 'xhs', brand: '', ratio: '', size: '', paper: 'solid',
            paperOpts: {}, colors: {}, font: '', mono: '', fontFiles: [], archetype: '', density: '', fontScale: 1, fontSizes: {},
            header: undefined, footer: undefined, coverKicker: undefined,
            pageNumber: undefined, pageCode: undefined, badge: undefined, prev: undefined, next: undefined,
            file: '', panel: true, mode: 'fast', sourceFile: '', openedHash: '' };

// 撤销栈（§26.1）：只存 md 字符串快照。不需要逆操作 —— 每次操作产出的就是完整新串
const UNDO = [];
const REDO = [];
const UNDO_MAX = 20;
let typingBefore = null, typingTimer = null;
function syncUndo() {
  $('btnUndo').disabled = UNDO.length === 0;
  $('btnRedo').disabled = REDO.length === 0;
}
function pushUndo(prev) { UNDO.push(prev); if (UNDO.length > UNDO_MAX) UNDO.shift(); syncUndo(); }
function flushTypingUndo() {
  clearTimeout(typingTimer);
  if (typingBefore !== null && typingBefore !== md.value) {
    pushUndo(typingBefore);
    REDO.length = 0;
    syncUndo();
  }
  typingBefore = null;
}
// 正文唯一改写入口：所有块操作/插入/写回/模板切换都收敛到这里（B3 统一）
function commitMarkdown(next, reason, opts) {
  if (next === md.value) return;
  fmDirty = false; fmDraft = {};
  clearTimeout(typingTimer); typingBefore = null;
  pushUndo(md.value);
  REDO.length = 0;
  md.value = next;
  currentBlock = null; editPanel.classList.remove('show');
  renderOutline();
  if (!(opts && opts.silent)) { touched(); schedule(); }
  else { updateBadges(); saveHash(); }
  scheduleDraft(); markDirty();
}

// 三模式：只切 body 类名，不销毁任何控件 —— syncControls() 读 .value 依旧正常
function applyMode() {
  document.body.classList.remove('mode-fast', 'mode-fine', 'mode-src');
  document.body.classList.add('mode-' + (S.mode || 'fast'));
  $('mode').value = S.mode || 'fast';
  const unlock = $('btnUnlockParams');
  if (unlock) unlock.classList.toggle('hide', (S.mode || 'fast') !== 'fast');
  // 简洁模式下正文非空时折叠模板区，把最常用的页眉页脚留在首屏；空稿时仍展开当引导
  const tplSec = $('secTpl');
  if (tplSec && (S.mode || 'fast') === 'fast') tplSec.open = !md.value.trim();
  // 坑 25-a：display:none 的元素 offsetWidth 是 0。这里显式声明一次，
  // 以后任何依赖布局尺寸的逻辑都必须先判 offsetParent —— test 里有一条哨兵盯着。
  if (S.mode === 'src') setStatus('源码模式：预览已隐藏，写完切回简洁即可看到成图');
}

// B6：DOM 确认条替代 window.confirm（保留 Promise 语义，内嵌 WebView 不被拦截）
let confirmResolve = null;
function confirmDialog(title, msg, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    confirmResolve = resolve;
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmOk').textContent = o.okText || '确定';
    $('confirmCancel').textContent = o.cancelText || '取消';
    $('confirmModal').classList.add('show');
  });
}
function finishConfirm(v) {
  $('confirmModal').classList.remove('show');
  const fn = confirmResolve; confirmResolve = null;
  if (fn) fn(v);
}
$('confirmOk').onclick = () => finishConfirm(true);
$('confirmCancel').onclick = () => finishConfirm(false);

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1800);
}
function setStatus(msg, isErr) {
  statusEl.className = 'status' + (isErr ? ' err' : '');
  statusEl.textContent = msg;
  statusEl.title = msg;
}
// ---- 状态序列化进 URL，刷新/分享不丢配置 ----
function saveHash() {
  // 内部追踪字段（真实源文件路径/哈希）不进 URL，避免泄露本地路径与污染分享链接
  const { sourceFile, openedHash, ...pub } = S;
  history.replaceState(null, '', '#' + encodeURIComponent(JSON.stringify(pub)));
}
function loadHash() {
  if (!location.hash || location.hash.length < 3) return false;
  try {
    const raw = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    for (const k of Object.keys(S)) if (raw[k] !== undefined) S[k] = raw[k];
    if (!Array.isArray(S.fontFiles)) S.fontFiles = [];
    if (!S.paperOpts || typeof S.paperOpts !== 'object') S.paperOpts = {};
    if (!S.colors || typeof S.colors !== 'object') S.colors = {};
    if (typeof S.fontScale !== 'number' || !Number.isFinite(S.fontScale) || S.fontScale < 0.6 || S.fontScale > 2) S.fontScale = 1;
    if (!S.fontSizes || typeof S.fontSizes !== 'object' || Array.isArray(S.fontSizes)) S.fontSizes = {};
    return true;
  } catch (e) { /* 静默：URL hash 恢复失败＝当成没有可恢复状态，走首屏模板 */ return false; }
}
async function loadThemes(keep) {
  const r = await fetch('/api/themes'); const list = await r.json();
  // 只列设计模板：量产主题库存已移除，主题下拉不再被两百项糊住
  $('theme').innerHTML = list.map(t => '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>').join('');
  if (keep && list.some(t => t.id === keep)) $('theme').value = keep;
  else if (list.length) $('theme').value = S.theme = list[0].id;
}
// ---- 页眉页脚：三态控件的“生效值”展示 ----
// 数据流：/api/preview 返回 bindings（frontmatter 绑定来源）与 chrome（应用完全部覆盖后的值）。
// 跟随/移除态只读展示，自定义态才出现全宽输入框；绝不把展示逻辑反写进 S。
const CHROME_SLOTS = [
  ['header', 'headerMode', 'headerText', 'headerVal', 'brand'],
  ['coverKicker', 'kickerMode', 'kickerText', 'kickerVal', 'coverKicker'],
  ['footer', 'footerMode', 'footerText', 'footerVal', 'footer'],
  ['pageNumber', 'pageNumberMode', 'pageNumberText', 'pageNumberVal', 'pageNumber'],
  ['pageCode', 'pageCodeMode', 'pageCodeText', 'pageCodeVal', 'pageCode'],
  ['badge', 'badgeMode', 'badgeText', 'badgeVal', 'badge'],
  ['prev', 'prevMode', 'prevText', 'prevVal', 'prev'],
  ['next', 'nextMode', 'nextText', 'nextVal', 'next'],
];
function updateChromeResolved() {
  for (const [key, modeId, textId, valId, slot] of CHROME_SLOTS) {
    const mode = $(modeId), val = $(valId), inp = $(textId);
    if (!mode || !val) continue;
    const field = mode.closest('.field.chrome');
    const custom = mode.value === '__custom__';
    if (field) field.classList.toggle('custom', custom);
    if (inp) inp.disabled = !custom;
    if (custom) { val.textContent = ''; val.removeAttribute('title'); continue; }
    if (mode.value === '__remove__') {
      val.className = 'resolved';
      val.textContent = '已移除';
      val.title = '该段已显式移除，不出现在页面上';
      continue;
    }
    const r = lastChrome ? lastChrome[slot] : undefined;
    const from = lastBindings ? lastBindings[slot] : '';
    if (r !== undefined && r !== '') {
      val.className = 'resolved' + (from ? ' doc' : '');
      val.textContent = (from ? '文档：' : '主题：') + r;
      val.title = (from ? '来自 frontmatter.' + from + '：' : '来自主题默认：') + r;
    } else if (key === 'pageNumber') {
      val.className = 'resolved';
      val.textContent = '主题：n / total';
      val.title = '主题默认按页码渲染：当前页 / 总页数（可自定义为 第 {n} / {total} 页）';
    } else if (key === 'pageCode') {
      val.className = 'resolved';
      val.textContent = '主题：TF·nn';
      val.title = '主题默认渲染为 TF·两位页码（可自定义为 P{n}）';
    } else {
      val.className = 'resolved none';
      val.textContent = '未设置';
      val.title = '当前无生效值（主题默认也未设置）';
    }
  }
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
  const fsPct = Math.round((S.fontScale || 1) * 100);
  $('fontScale').value = fsPct;
  $('fontScaleVal').textContent = fsPct + '%';
  document.querySelectorAll('.fs-in').forEach((el) => {
    const k = el.getAttribute('data-fs');
    el.value = S.fontSizes && S.fontSizes[k] !== undefined ? S.fontSizes[k] : '';
    el.placeholder = FS_DEFAULT[k] !== undefined ? FS_DEFAULT[k] + 'px' : '跟随';
  });
  // v2.6 图片装裱
  $('imageFrame').value = S.imageFrame || '';
  $('imageBorder').value = S.imageBorder || '';
  $('imageTone').value = S.imageTone || '';
  $('imageRotate').value = S.imageRotate === undefined ? 0 : S.imageRotate;
  $('imageRotateVal').textContent = S.imageRotate === undefined ? '跟随帧' : S.imageRotate + '°';
  const frameBits = [S.imageFrame, S.imageBorder, S.imageTone].filter(Boolean);
  if (S.imageRotate !== undefined) frameBits.push(S.imageRotate + '°');
  $('bdImageFrame').textContent = frameBits.length ? frameBits.join('·') : '跟随预设';
  // 文案三态 → (select mode, input text)
  const chromeSync = (key, modeId, textId) => {
    const v = S[key], mode = $(modeId), text = $(textId);
    if (v === undefined) { mode.value = ''; text.value = ''; }
    else if (v === '') { mode.value = '__remove__'; text.value = ''; }
    else { mode.value = '__custom__'; text.value = v; }
    text.disabled = mode.value !== '__custom__';
  };
  chromeSync('header', 'headerMode', 'headerText');
  chromeSync('coverKicker', 'kickerMode', 'kickerText');
  chromeSync('footer', 'footerMode', 'footerText');
  chromeSync('pageNumber', 'pageNumberMode', 'pageNumberText');
  chromeSync('pageCode', 'pageCodeMode', 'pageCodeText');
  chromeSync('badge', 'badgeMode', 'badgeText');
  chromeSync('prev', 'prevMode', 'prevText');
  chromeSync('next', 'nextMode', 'nextText');
  updateChromeResolved();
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
  const fsPct = Math.round((S.fontScale || 1) * 100);
  $('bdFont').textContent = (S.font ? S.font.slice(0, 18) : '跟随主题') + (fsPct !== 100 ? ' · 字号 ' + fsPct + '%' : '');
  $('bdFontSize').textContent = Object.keys(S.fontSizes || {}).length
    ? Object.keys(S.fontSizes).length + ' 项独立' : '跟随主题';
  $('bdRecipe').textContent = (S.archetype || '主题') + ' / ' + (S.density || '主题');
  // 徽章读 DOM 当前的选中态，不读 S[key]：自定义但还没输入时 S[key] 是 ''，
  // 从数据看和「移除」一样，但用户实际选的是自定义 —— 徽章必须反映 UI，不能反推。
  const ch = [['headerMode', 'header'], ['kickerMode', '封面标识'], ['footerMode', '页脚'],
              ['pageNumberMode', '页码'], ['pageCodeMode', '编号'], ['badgeMode', '徽标'],
              ['prevMode', '上一章'], ['nextMode', '下一章']]
    .map(([id]) => $(id).value).filter((v) => v !== '');
  const boundMap = [['headerMode', 'brand'], ['kickerMode', 'coverKicker'], ['footerMode', 'footer'],
    ['pageNumberMode', 'pageNumber'], ['pageCodeMode', 'pageCode'], ['badgeMode', 'badge'],
    ['prevMode', 'prev'], ['nextMode', 'next']];
  const docBound = boundMap.filter(([id, slot]) => $(id).value === '' && lastBindings && lastBindings[slot]).length;
  const parts = [];
  if (ch.length) parts.push(ch.map((v) => (v === '__remove__' ? '移除' : '自定义')).join('·'));
  if (docBound) parts.push('文档绑定 ' + docBound + ' 项');
  const badgeEl = $('bdChrome');
  badgeEl.textContent = parts.length ? parts.join(' · ') : '跟随主题';
  badgeEl.title = parts.length ? '显式覆盖 ' + ch.length + ' 项，frontmatter 绑定 ' + docBound + ' 项' : '八项均跟随主题默认';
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
    if (d.fontSizes) for (const p of FS_PARTS) if (d.fontSizes[p.key] !== undefined) FS_DEFAULT[p.key] = d.fontSizes[p.key];
    document.querySelectorAll('.fs-in').forEach((el) => {
      const k = el.getAttribute('data-fs');
      if ((!S.fontSizes || S.fontSizes[k] === undefined) && FS_DEFAULT[k] !== undefined) el.placeholder = FS_DEFAULT[k] + 'px';
    });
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
    lastChrome = d.chrome || {};
    lastBindings = d.bindings || {};
    updateChromeResolved();
    updateBadges();
    renderFrontmatterSlots(d.frontmatter);
  renderFmForm(d.frontmatter, { preserveDraft: fmDirty });
    const sums = d.summary || [];
    setStatus(sums.length ? '已同步 · ' + sums.join(' · ') : '已同步 · 全程跟随主题');
  } catch (e) { setStatus(e.message, true); }
}
function fmLineCount() {
  const lines = md.value.split('\\n');
  if (!lines.length || lines[0].trim() !== '---') return 0;
  for (let i = 1; i < lines.length; i++) if (lines[i].trim() === '---') return i + 1;
  return 0;
}
function updateFmJump() {
  const btn = $('btnFmJump'); if (!btn) return;
  const n = fmLineCount();
  btn.classList.toggle('hide', n === 0);
  if (n) btn.textContent = 'frontmatter · ' + (lastFmKeys.length || Math.max(0, n - 2)) + ' 字段 ↑';
}
// 打开含 frontmatter 的文档时把源码视图定位到正文首行：原文仍是唯一编辑真相，不改一个字节
function scrollPastFrontmatter() {
  const n = fmLineCount();
  updateFmJump();
  if (!n) return;
  requestAnimationFrame(() => {
    const lh = parseFloat(getComputedStyle(md).lineHeight) || 22;
    const target = Math.max(0, (n + 1) * lh - 12);
    // 正文短到一屏能放下时不要滚出半截 frontmatter（滚动会被浏览器夹在中途，反而更乱）
    const max = md.scrollHeight - md.clientHeight;
    if (max >= target) md.scrollTop = target;
  });
}
function renderFrontmatterSlots(fm) {
  const box = $('fmSlots'), list = $('fmSlotList');
  const keys = fm ? Object.keys(fm) : [];
  lastFmKeys = keys;
  updateFmJump();
  box.classList.toggle('hide', !keys.length);
  if (!keys.length) { list.innerHTML = ''; return; }
  list.innerHTML = keys.map(k => '<button data-fm="' + esc(k) + '" title="' + esc(fm[k]) + '">{' + esc(k) + '}</button>').join('');
  list.querySelectorAll('button').forEach(b => b.onclick = () => insertAtCursor('{' + b.getAttribute('data-fm') + '}', '插入模板变量'));
}
// ---- 文档属性（v2.7）：frontmatter 表单，改完点「应用」写回 YAML 头部 ----
let fmDraft = {}, fmDirty = false;
function renderFmForm(fm, opts) {
  const box = $('fmForm');
  // B2：预览触发时只跳过 fmDraft 重置，仍重建 DOM；应用成功后显式刷新
  if (!(opts && opts.preserveDraft)) { fmDraft = Object.assign({}, fm || {}); fmDirty = false; }
  const keys = Object.keys(fmDraft);
  const extra = keys.filter(function (k) { return !FM_KNOWN.some(function (f) { return f.key === k; }); });
  box.innerHTML = '';
  const row = function (key, label, val, removable) {
    const r = document.createElement('div'); r.className = 'fm-row';
    const l = document.createElement('label'); l.textContent = label; l.title = key;
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = val || '';
    inp.placeholder = '留空 = 不设置';
    inp.oninput = function () { fmDraft[key] = inp.value; fmDirty = true; };
    r.appendChild(l); r.appendChild(inp);
    if (removable) {
      const b = document.createElement('button'); b.className = 'rm'; b.type = 'button'; b.textContent = '✕';
      b.title = '删除该字段';
      b.onclick = function () { delete fmDraft[key]; fmDirty = true; renderFmForm(fmDraft, { preserveDraft: true }); };
      r.appendChild(b);
    }
    box.appendChild(r);
  };
  FM_KNOWN.forEach(function (f) { row(f.key, f.label, fmDraft[f.key], false); });
  extra.forEach(function (k) { row(k, k, fmDraft[k], true); });
  const badge = $('bdFm');
  if (badge) badge.textContent = keys.length ? keys.length + ' 字段' : '无';
}
$('fmApply').onclick = async function () {
  setStatus('写回文档属性…');
  try {
    const r = await fetch('/api/frontmatter', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, values: fmDraft }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '写回失败');
    if (!d.changed) return toast('没有改动');
    commitMarkdown(d.markdown, '写回文档属性');
    fmDirty = false;
    await preview();
    renderFmForm(d.frontmatter || {});
    toast('已写回文档属性');
  } catch (e) { setStatus(e.message, true); }
};
$('fmAddBtn').onclick = function () {
  const inp = $('fmNewKey');
  const k = (inp.value || '').trim();
  if (!/^[A-Za-z_][\w.-]*$/.test(k)) return toast('字段名只能是字母/数字/下划线/点/连字符，且以字母或下划线开头');
  if (Object.prototype.hasOwnProperty.call(fmDraft, k)) return toast('字段已存在：' + k);
  fmDraft[k] = ''; fmDirty = true;
  inp.value = '';
  renderFmForm(fmDraft, { preserveDraft: true });
};

let lastPreview = null, zoomPreset = 'fit';
// B5：纯前端重算卡片尺寸，零后端请求（拖窗口不再触发 /api/preview）
function layoutCards() {
  const d = lastPreview;
  if (!d || !d.html || !d.html.length) return;
  const w = d.meta.canvas.width, h = d.meta.canvas.height;
  const aspect = w / h;
  const aspectMaxW = aspect < 0.9 ? 380 : (aspect <= 1.15 ? 420 : 620);
  const availW = Math.max(280, (cards.parentElement ? cards.parentElement.clientWidth : window.innerWidth) - 44);
  const maxW = Math.min(aspectMaxW, availW);   // 消灭 1321–1440px 横画幅右切
  const maxH = Math.max(300, window.innerHeight - 190);
  let cw = zoomPreset === 'fit' ? maxW : Math.round(w * Number(zoomPreset));
  let ch = Math.round(cw * h / w);
  if (zoomPreset === 'fit' && ch > maxH) { ch = maxH; cw = Math.round(ch * w / h); }
  const scale = cw / w;
  cards.querySelectorAll('.cardwrap').forEach((outer, i) => {
    const wrap = outer.querySelector('.card');
    const f = outer.querySelector('iframe');
    wrap.style.width = cw + 'px'; wrap.style.height = ch + 'px';
    f.style.transform = 'scale(' + scale + ')';
    const warn = (d.warnings || []).find((x) => x.page === i + 1 && x.message);
    const tag = wrap.querySelector('.page-warn');
    if (warn) { if (tag) tag.textContent = warn.message; else { const n = fEl('div', 'page-warn', warn.message); wrap.appendChild(n); } }
    else if (tag) tag.remove();
  });
}
function highlightOutlineBlock(id) {
  const el = Array.from(outline.querySelectorAll('.oblock')).find((x) => x.getAttribute('data-bid') === id);
  if (!el) return;
  el.classList.add('card-active');
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  setTimeout(() => el.classList.remove('card-active'), 2200);
}
function renderCards(d) {
  lastPreview = d;
  const decode = (b64) => decodeURIComponent(escape(atob(b64)));
  cards.innerHTML = '';
  d.html.forEach((b64, i) => {
    const outer = document.createElement('div');
    outer.className = 'cardwrap';
    outer.setAttribute('data-page-idx', String(i));
    const wrap = document.createElement('div');
    wrap.className = 'card';
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-same-origin');
    f.srcdoc = decode(b64);
    f.style.width = d.meta.canvas.width + 'px'; f.style.height = d.meta.canvas.height + 'px';
    wrap.appendChild(f);
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = '第 ' + (i + 1) + ' / ' + d.html.length + ' 页';
    outer.appendChild(wrap); outer.appendChild(cap);
    // 点击卡片高亮该页首个块的大纲项（不往 srcdoc 注入任何脚本）
    outer.onclick = () => {
      const ids = (d.pageBlockIds || [])[i] || [];
      if (ids.length) highlightOutlineBlock(ids[0]);
    };
    cards.appendChild(outer);
  });
  const jump = $('pageJump');
  jump.innerHTML = d.html.map((_, i) => '<option value="' + i + '">第 ' + (i + 1) + ' 页</option>').join('');
  layoutCards();
}
$('zoomPreset').onchange = function () { zoomPreset = $('zoomPreset').value; layoutCards(); };
$('pageJump').onchange = function () {
  const el = cards.querySelectorAll('.cardwrap')[Number($('pageJump').value)];
  if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
};
// ---- 块大纲与双向绑定 ----
function renderOutline() {
  outline.innerHTML = '';
  outlineData.forEach((b, i) => {
    const el = document.createElement('div');
    el.className = 'oblock' + (currentBlock === b.id ? ' active' : '');
    el.setAttribute('data-bid', b.id);
    el.setAttribute('tabindex', '0');
    el.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); selectBlock(b); } };
    if (b.depth) el.style.marginLeft = (b.depth * 14) + 'px';
    const txt = (b.text || '').replace(/\\n/g, ' ').slice(0, 18) || '(空)';
    // 「型」只在"一段文字"上出现：表格/代码/图片改成标题只会把结构拍平（服务端也会拒）
    const canRetype = ['paragraph', 'heading', 'list', 'quote'].includes(b.type);
    // 分页符没有文字：不显示"(空)"、也不给「改」（点了只会把 :::page 覆盖成一段空白）
    const isBreak = b.type === 'page-break';
    el.innerHTML = '<span class="tag">' + esc(isBreak ? '分页符' : b.type) + '</span>' + (isBreak ? '' : esc(txt)) +
      '<span class="btns">' +
      (isBreak ? '' : '<button data-op="edit" title="改文字">改</button>') +
      (canRetype ? '<button data-op="type" title="换类型">型</button>' : '') +
      '<button data-op="ins" title="在它后面插入">插</button>' +
      '<button data-op="up" title="上移">↑</button>' +
      '<button data-op="del" title="删除">✕</button></span>';
    el.querySelectorAll('button[data-op]').forEach(btn => {
      btn.onclick = (ev) => { ev.stopPropagation(); blockAction(btn.getAttribute('data-op'), b, i, btn); };
    });
    el.onclick = () => selectBlock(b);
    outline.appendChild(el);
  });
}

// ---- 块操作：全部走服务端纯函数，前端只负责拿新 md 再排版 ----
const RETYPES = [['paragraph','正文'],['h2','标题'],['h3','小标题'],['ul','无序列表'],['ol','有序列表'],['quote','引用']];
async function blockAction(op, b, idx, anchor) {
  if (op === 'edit') return selectBlock(b);
  if (op === 'ins') return openInsPop(b, anchor);
  if (op === 'up') {
    if (idx <= 0) return toast('已经是第一块了');
    return runBlockOp({ op: 'swap', idA: b.id, idB: outlineData[idx - 1].id });
  }
  if (op === 'del') return runBlockOp({ op: 'delete', id: b.id });
  if (op === 'type') return openTypePop(b, anchor);
}
let popEl = null;
function closePop() { if (popEl) { popEl.remove(); popEl = null; } }
function popAt(anchor, html) {
  closePop();
  popEl = document.createElement('div');
  popEl.className = 'blockpop';
  popEl.innerHTML = html;
  document.body.appendChild(popEl);
  const r = anchor.getBoundingClientRect();
  popEl.style.left = Math.min(window.innerWidth - 190, Math.max(8, r.left)) + 'px';
  popEl.style.top = (r.bottom + 4) + 'px';
  return popEl;
}
document.addEventListener('click', (e) => { if (popEl && !popEl.contains(e.target)) closePop(); });
function openTypePop(b, anchor) {
  const el = popAt(anchor || outline, RETYPES.map(([v, l]) =>
    '<button data-to="' + esc(v) + '">' + esc(l) + '</button>').join(''));
  el.querySelectorAll('button[data-to]').forEach(btn => {
    btn.onclick = () => { closePop(); runBlockOp({ op: 'retype', id: b.id, to: btn.getAttribute('data-to') }); };
  });
}
function openInsPop(b, anchor) {
  const el = popAt(anchor || outline, MD_BLOCKS.map((x) =>
    '<button data-sn="' + esc(x.id) + '">' + esc(x.label) + '</button>').join(''));
  el.querySelectorAll('button[data-sn]').forEach(btn => {
    btn.onclick = () => { closePop(); runBlockOp({ op: 'insert', id: b.id, snippet: btn.getAttribute('data-sn') }); };
  });
}
async function runBlockOp(body) {
  const prev = md.value;
  setStatus('改写源码中…');
  try {
    const r = await fetch('/api/block', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ markdown: prev, state: S }, body)) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '操作失败');
    commitMarkdown(d.markdown, '块操作');
    await preview();
    toast(d.note || '已改写源码');
  } catch (e) { setStatus(e.message, true); }
}
// B1：大纲抽屉（≤1320px 桌面/笔电）与快捷键
function closeOutlineDrawer() { document.body.classList.remove('outline-drawer'); }
function toggleOutlineDrawer() {
  if (document.body.classList.contains('outline-drawer')) return closeOutlineDrawer();
  if (S.mode === 'src') { S.mode = 'fine'; applyMode(); saveHash(); }
  document.body.classList.add('outline-drawer');
}
$('btnOutline').onclick = toggleOutlineDrawer;
$('outlineMask').onclick = closeOutlineDrawer;
document.querySelectorAll('.outline-pane .pane-title').forEach((el) => { el.onclick = closeOutlineDrawer; });

$('btnUnlockParams').onclick = () => { S.mode = 'fine'; applyMode(); saveHash(); };
$('btnUndo').onclick = async () => {
  const prev = UNDO.pop();
  if (prev === undefined) { syncUndo(); return toast('没有可撤销的操作'); }
  REDO.push(md.value);
  md.value = prev; saveHash(); scheduleDraft(); await preview(); toast('已撤销');
  syncUndo();
};
$('btnRedo').onclick = async () => {
  const next = REDO.pop();
  if (next === undefined) { syncUndo(); return toast('没有可重做的操作'); }
  UNDO.push(md.value);
  md.value = next; saveHash(); scheduleDraft(); await preview(); toast('已重做');
  syncUndo();
};
// ---- 块级表单（v2.7）：自造语法的表单投影 ----
// 表单不存第二份状态：渲染自 outline[].form（服务端从 IR 提取），保存发回 op:'form'，
// 由服务端 validateForm + renderFormSource 生成标准源码。这里只做控件与内存对象。
let currentForm = null, formDirty = false, discardGuard = null;
function closeWideModal() { $('wideEditModal').classList.remove('show'); }
$('wideEditClose').onclick = closeWideModal;
$('wideEditCancel').onclick = () => { closeWideModal(); $('editCancel').click(); };
$('wideEditSave').onclick = () => { $('editSave').click(); };
function fEl(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
function fInput(val, ph, type) { const i = fEl('input'); i.type = type || 'text'; i.value = val == null ? '' : String(val); if (ph) i.placeholder = ph; return i; }
function fArea(val, rows) { const t = fEl('textarea'); t.value = val == null ? '' : String(val); if (rows) t.rows = rows; return t; }
function fSelect(val, opts) { const s = fEl('select'); opts.forEach(function (o) { const op = fEl('option', null, o[1]); op.value = o[0]; s.appendChild(op); }); s.value = val == null ? '' : String(val); return s; }
function fRow(label, ctrl) { const r = fEl('div', 'frow'); r.appendChild(fEl('label', null, label)); r.appendChild(ctrl); return r; }
function fGroup(txt) { return fEl('div', 'grp', txt); }
function fBtn(txt, fn) { const b = fEl('button', 'rowbtn', txt); b.type = 'button'; b.onclick = fn; return b; }
function fOpts(list, blank) { const out = blank ? [['', blank]] : []; list.forEach(function (v) { out.push([v, v]); }); return out; }

function renderBlockForm(form) {
  currentForm = JSON.parse(JSON.stringify(form));
  const f = currentForm;
  formDirty = false;
  const wide = f.kind === 'table' || f.kind === 'chart';
  const target = wide ? $('wideEditBody') : editFormEl;
  editFormEl.classList.toggle('hide', wide);
  $('wideEditModal').classList.toggle('show', wide);
  if (wide) $('wideEditTitle').textContent = '编辑 ' + (f.kind === 'table' ? '表格' : '图表');
  target.innerHTML = '';
  const add = function (n) { target.appendChild(n); return n; };
  target.oninput = target.onchange = function () { formDirty = true; };

  if (f.kind === 'image') {
    f.frame = f.frame || {};
    // v3.0 图片路径 + 上传 + 缩略图：图片块必须能换图；旧版表单只读 src，插入占位图后无从替换
    const thumb = fEl('img', 'fthumb');
    thumb.alt = '图片预览';
    const thumbErr = fEl('div', 'fthumb-err hide', '无法加载预览：请检查路径是否存在或越界');
    thumb.onerror = function () { thumb.classList.add('hide'); thumbErr.classList.remove('hide'); };
    thumb.onload = function () { thumbErr.classList.add('hide'); };
    const srcInp = fInput(f.src, './assets/placeholder-image.svg');
    let thumbTimer = null;
    function refreshThumb() {
      const v = String(f.src || '').trim();
      if (!v) { thumb.classList.add('hide'); thumbErr.classList.add('hide'); return; }
      thumb.classList.remove('hide');
      thumbErr.classList.add('hide');
      thumb.src = '/api/asset?path=' + encodeURIComponent(v) + '&f=' + encodeURIComponent(S.file || '');
    }
    srcInp.oninput = function () {
      f.src = srcInp.value;
      clearTimeout(thumbTimer);
      thumbTimer = setTimeout(refreshThumb, 300);
    };
    const pick = fEl('button', null, '选择图片…');
    pick.type = 'button';
    const pickFile = fEl('input');
    pickFile.type = 'file'; pickFile.accept = 'image/*'; pickFile.className = 'hide';
    pick.onclick = function () { pickFile.click(); };
    pickFile.onchange = async function () {
      const file = pickFile.files && pickFile.files[0];
      pickFile.value = '';
      if (!file) return;
      const d = await uploadWithGuard(file, pick, { maxBytes: 8 * 1024 * 1024, acceptRe: /\.(png|jpe?g|gif|webp|svg)$/i });
      if (!d || !d.path) return;
      f.src = d.path;
      srcInp.value = d.path;
      refreshThumb();
    };
    const srcWrap = fEl('div', 'fsrc');
    srcWrap.appendChild(srcInp); srcWrap.appendChild(pick); srcWrap.appendChild(pickFile);
    add(fRow('图片路径', srcWrap));
    const thumbRow = fRow('缩略图', thumb);
    thumbRow.appendChild(thumbErr);
    add(thumbRow);
    refreshThumb();
    const alt = fInput(f.alt, '题注（同时是 alt）');
    alt.oninput = function () { f.alt = alt.value; };
    add(fRow('题注', alt));
    add(fGroup('装裱帧（数值留空 = 跟随预设）'));
    const kind = fSelect(f.frame.kind || '', fOpts(FRAME_META.kinds, '跟随全局预设'));
    kind.onchange = function () { if (kind.value) f.frame.kind = kind.value; else delete f.frame.kind; };
    add(fRow('帧', kind));
    const tone = fSelect(f.frame.tone || '', fOpts(FRAME_META.tones, '跟随预设'));
    tone.onchange = function () { if (tone.value) f.frame.tone = tone.value; else delete f.frame.tone; };
    add(fRow('纸底色', tone));
    const border = fSelect(f.frame.border || '', fOpts(FRAME_META.borders, '跟随预设'));
    border.onchange = function () { if (border.value) f.frame.border = border.value; else delete f.frame.border; };
    add(fRow('外边框', border));
    const shadow = fSelect(f.frame.shadow || '', fOpts(FRAME_META.shadows, '跟随预设'));
    shadow.onchange = function () { if (shadow.value) f.frame.shadow = shadow.value; else delete f.frame.shadow; };
    add(fRow('阴影', shadow));
    [['borderWidth', '边框宽'], ['radius', '圆角'], ['pad', '内衬'], ['rotate', '倾斜']].forEach(function (pr) {
      const k = pr[0];
      const inp = fInput(f.frame[k] == null ? '' : f.frame[k], '跟随预设', 'number');
      inp.min = FRAME_META.min[k === 'borderWidth' ? 'border-width' : k];
      inp.max = FRAME_META.max[k === 'borderWidth' ? 'border-width' : k];
      inp.oninput = function () {
        const v = inp.value.trim();
        if (v === '') delete f.frame[k]; else f.frame[k] = Number(v);
      };
      add(fRow(pr[1], inp));
    });
    return;
  }

  if (f.kind === 'stat') {
    const v = fInput(f.value, '如 87%'); v.oninput = function () { f.value = v.value; };
    const l = fInput(f.label, '一句话说明这个数字'); l.oninput = function () { f.label = l.value; };
    const n = fInput(f.note, '来源 / 口径（可空）'); n.oninput = function () { f.note = n.value; };
    add(fRow('数值', v)); add(fRow('说明', l)); add(fRow('来源', n));
    return;
  }

  if (f.kind === 'quote') {
    const c = fInput(f.cite, '署名（可空）'); c.oninput = function () { f.cite = c.value; };
    const t = fArea(f.text, 4); t.oninput = function () { f.text = t.value; };
    add(fRow('署名', c)); add(fRow('引文', t));
    return;
  }

  if (f.kind === 'steps') {
    const title = fInput(f.title, '步骤标题'); title.oninput = function () { f.title = title.value; };
    const ta = fArea(f.items.join('\\n'), 5);
    ta.oninput = function () { f.items = ta.value.split('\\n').map(function (x) { return x.trim(); }).filter(Boolean); };
    add(fRow('标题', title));
    add(fGroup('步骤（每行一步，序号由版式生成）'));
    add(ta);
    return;
  }

  if (f.kind === 'chart') {
    f.options = f.options || {};
    const type = fSelect(f.chartType, fOpts(['bar', 'line', 'timeline', 'pie', 'stacked-bar']));
    type.onchange = function () { f.chartType = type.value; };
    add(fRow('类型', type));
    const title = fInput(f.options.title || '', '可空');
    title.oninput = function () { f.options.title = title.value; };
    add(fRow('标题', title));
    const unit = fInput(f.options.unit || '', '如 万');
    unit.oninput = function () { f.options.unit = unit.value; };
    add(fRow('单位', unit));
    const sorted = fSelect(f.options.sorted || 'none', [['none', '不排序'], ['desc', '降序'], ['asc', '升序']]);
    sorted.onchange = function () { f.options.sorted = sorted.value; };
    add(fRow('排序', sorted));
    const hc = fEl('input'); hc.type = 'checkbox'; hc.checked = !!f.options.horizontal;
    hc.onchange = function () { f.options.horizontal = hc.checked; };
    add(fRow('横向', hc));
    const sc = fEl('input'); sc.type = 'checkbox'; sc.checked = f.options.showValues !== false;
    sc.onchange = function () { f.options.showValues = sc.checked; };
    add(fRow('标数值', sc));
    add(fGroup('数据（首列类别，其余每列一个系列）'));
    const wrap = fEl('div');
    const draw = function () {
      wrap.innerHTML = '';
      const tb = fEl('table', 'grid');
      const hr = fEl('tr');
      hr.appendChild(fEl('th', null, '类别'));
      f.series.forEach(function (s, j) {
        const th = fEl('th');
        const inp = fInput(s.name, '系列' + (j + 1));
        inp.oninput = function () { s.name = inp.value; };
        th.appendChild(inp); hr.appendChild(th);
      });
      tb.appendChild(hr);
      f.categories.forEach(function (c, i) {
        const tr = fEl('tr');
        const ci = fInput(c, '类别');
        ci.oninput = function () { f.categories[i] = ci.value; };
        const td0 = fEl('td'); td0.appendChild(ci); tr.appendChild(td0);
        f.series.forEach(function (s, j) {
          const vi = fInput(s.values[i] == null ? 0 : s.values[i], '', 'number');
          vi.oninput = function () { s.values[i] = Number(vi.value); };
          const td = fEl('td'); td.appendChild(vi); tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      wrap.appendChild(tb);
      wrap.appendChild(fBtn('+ 类别', function () {
        f.categories.push('类别' + (f.categories.length + 1));
        f.series.forEach(function (s) { s.values.push(0); });
        draw();
      }));
      wrap.appendChild(fBtn('- 类别', function () {
        if (f.categories.length <= 1) return toast('至少保留一个类别');
        f.categories.pop(); f.series.forEach(function (s) { s.values.pop(); }); draw();
      }));
      wrap.appendChild(fBtn('+ 系列', function () {
        if (f.series.length >= 6) return toast('最多 6 个系列');
        f.series.push({ name: '系列' + (f.series.length + 1), values: f.categories.map(function () { return 0; }) });
        draw();
      }));
      wrap.appendChild(fBtn('- 系列', function () {
        if (f.series.length <= 1) return toast('至少保留一个系列');
        f.series.pop(); draw();
      }));
    };
    add(wrap); draw();
    return;
  }

  if (f.kind === 'table') {
    const wrap = fEl('div', 'grid-wrap');
    const draw = function () {
      wrap.innerHTML = '';
      const tb = fEl('table', 'grid');
      const hr = fEl('tr');
      f.head.forEach(function (h, k) {
        const th = fEl('th');
        const inp = fInput(h, '列' + (k + 1));
        inp.oninput = function () { f.head[k] = inp.value; };
        th.appendChild(inp); hr.appendChild(th);
      });
      tb.appendChild(hr);
      const ar = fEl('tr');
      f.head.forEach(function (_, k) {
        const td = fEl('td');
        const sel = fSelect(f.align[k] || 'left', [['left', '左'], ['center', '中'], ['right', '右']]);
        sel.onchange = function () { f.align[k] = sel.value; };
        td.appendChild(sel); ar.appendChild(td);
      });
      tb.appendChild(ar);
      f.rows.forEach(function (r, i) {
        const tr = fEl('tr');
        f.head.forEach(function (_, k) {
          const td = fEl('td');
          const inp = fInput(r[k] == null ? '' : r[k], '');
          inp.oninput = function () { r[k] = inp.value; };
          td.appendChild(inp); tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      wrap.appendChild(tb);
      wrap.appendChild(fBtn('+ 行', function () { f.rows.push(f.head.map(function () { return ''; })); draw(); }));
      wrap.appendChild(fBtn('- 行', function () { if (f.rows.length) { f.rows.pop(); draw(); } }));
      wrap.appendChild(fBtn('+ 列', function () {
        if (f.head.length >= 12) return toast('最多 12 列');
        f.head.push('列' + (f.head.length + 1));
        f.rows.forEach(function (r) { r.push(''); });
        f.align.push('left');
        draw();
      }));
      wrap.appendChild(fBtn('- 列', function () {
        if (f.head.length <= 1) return toast('至少保留一列');
        f.head.pop(); f.rows.forEach(function (r) { r.pop(); }); f.align.pop(); draw();
      }));
    };
    add(fGroup('表格（表头 / 对齐 / 数据）'));
    add(wrap); draw();
    return;
  }

  if (f.kind === 'deflist') {
    const wrap = fEl('div');
    const draw = function () {
      wrap.innerHTML = '';
      f.items.forEach(function (it, i) {
        const term = fInput(it.term, '术语'); term.oninput = function () { it.term = term.value; };
        const def = fInput(it.def, '定义'); def.oninput = function () { it.def = def.value; };
        const row = fEl('div', 'frow');
        row.appendChild(term); row.appendChild(def);
        row.appendChild(fBtn('✕', function () { if (f.items.length <= 1) return toast('至少保留一项'); f.items.splice(i, 1); draw(); }));
        wrap.appendChild(row);
      });
      wrap.appendChild(fBtn('+ 术语', function () { f.items.push({ term: '', def: '' }); draw(); }));
    };
    add(fGroup('术语 / 定义')); add(wrap); draw();
    return;
  }

  if (f.kind === 'footnotes') {
    const wrap = fEl('div');
    const draw = function () {
      wrap.innerHTML = '';
      f.items.forEach(function (it, i) {
        const id = fInput(it.id, '编号'); id.style.flex = '0 0 52px';
        id.oninput = function () { it.id = id.value; };
        const tx = fInput(it.text, '注文'); tx.oninput = function () { it.text = tx.value; };
        const row = fEl('div', 'frow');
        row.appendChild(id); row.appendChild(tx);
        row.appendChild(fBtn('✕', function () { if (f.items.length <= 1) return toast('至少保留一条'); f.items.splice(i, 1); draw(); }));
        wrap.appendChild(row);
      });
      wrap.appendChild(fBtn('+ 脚注', function () { f.items.push({ id: String(f.items.length + 1), text: '' }); draw(); }));
    };
    add(fGroup('脚注编号 / 注文')); add(wrap); draw();
    return;
  }
}

function hasUnsavedBlockEdit() {
  if (currentForm) return formDirty;
  return !editText.classList.contains('hide') && editText.value !== (selectBlock._snapshot || '');
}
function confirmDiscardForm(b) {
  if (!hasUnsavedBlockEdit()) return true;
  if (discardGuard && discardGuard.id === b.id) {
    clearTimeout(discardGuard.t); discardGuard = null; return true;
  }
  if (discardGuard) clearTimeout(discardGuard.t);
  discardGuard = { id: b.id, t: setTimeout(() => { discardGuard = null; }, 4000) };
  toast('当前块有未写回的修改：再点一次切换将丢弃，或点「写回源码」保存');
  return false;
}
function selectBlock(b) {
  if (!confirmDiscardForm(b)) return;
  currentBlock = b.id;
  formDirty = false; discardGuard = null;
  closeWideModal();
  editLabel.textContent = '编辑块 ' + b.id + ' · ' + b.type + ' · 行 ' + (b.start + 1) + '-' + (b.end + 1);
  if (b.form) {
    editText.classList.add('hide');
    editFormEl.classList.remove('hide');
    renderBlockForm(b.form);
  } else {
    currentForm = null;
    editFormEl.classList.add('hide');
    editFormEl.innerHTML = '';
    editText.classList.remove('hide');
    editText.value = b.text;
    selectBlock._snapshot = b.text;
  }
  editPanel.classList.add('show');
  renderOutline();
  const lines = md.value.split('\\n');
  let before = 0;
  for (let i = 0; i < b.start; i++) before += lines[i].length + 1;
  md.focus(); md.setSelectionRange(before, before);
  const lh = parseFloat(getComputedStyle(md).lineHeight) || 24;
  md.scrollTop = Math.max(0, b.start * lh - md.clientHeight / 2);
}
$('editCancel').onclick = () => { editPanel.classList.remove('show'); currentBlock = null; currentForm = null; formDirty = false; discardGuard = null; closeWideModal(); editFormEl.innerHTML = ''; renderOutline(); };
$('editSave').onclick = async () => {
  if (!currentBlock) return;
  setStatus('写回源码中…');
  try {
    // 结构化块走表单通道：服务端 validateForm + renderFormSource 生成标准源码
    if (currentForm) {
      formDirty = false; discardGuard = null; closeWideModal();
      const r = await fetch('/api/block', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: md.value, state: S, op: 'form', id: currentBlock, form: currentForm }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '写回失败');
      commitMarkdown(d.markdown, '写回表单');
      await preview();
      toast(d.note || '已写回源码并重新排版');
      return;
    }
    const r = await fetch('/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, id: currentBlock, text: editText.value, state: S }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '写回失败');
    formDirty = false; discardGuard = null;
    commitMarkdown(d.markdown, '写回块');
    await preview();
    // rewritten:true 时必须告警：那是"格式被规范化"的信号，沉默就等于骗人
    toast(d.warning ? '已写回（' + d.warning + '）' : '已写回源码并重新排版');
  } catch (e) { setStatus(e.message, true); }
};

// ---- 首屏模板（§25.3）----
const TPLS = ${JSON.stringify(TEMPLATES.map((t) => ({ id: t.id, name: t.name, hint: t.hint, theme: t.theme, group: t.group })))};
const TPL_GROUPS = ${JSON.stringify(TEMPLATE_GROUPS)};
const TEMPLATES_DEFAULT = ${JSON.stringify(defaultTemplate())};
function renderTplCards() {
  const root = $('tplGroups');
  root.innerHTML = '';
  const badge = $('bdTpl');
  if (badge) badge.textContent = TPLS.length + ' 张';
  for (const grp of TPL_GROUPS) {
    const items = TPLS.filter(t => t.group === grp);
    if (!items.length) continue;
    const box = document.createElement('div');
    box.className = 'tpl-group';
    const h = document.createElement('h4');
    h.textContent = grp;
    box.appendChild(h);
    const g = document.createElement('div');
    g.className = 'tpl-grid';
    items.forEach(t => {
      const b = document.createElement('button');
      b.className = 'tpl-card';
      b.innerHTML = '<b>' + esc(t.name) + '</b><span>' + esc(t.hint) + '</span><div class="th">主题 ' + esc(t.theme) + '</div>';
      b.onclick = () => loadTemplate(t.id);
      g.appendChild(b);
    });
    box.appendChild(g);
    root.appendChild(box);
  }
}
async function loadTemplate(id) {
  if (md.value.trim() && !(await confirmDialog('载入模板', '载入模板会替换当前正文，并解除与源文件的关联。继续？'))) return;
  setStatus('载入模板…');
  try {
    const r = await fetch('/api/template?id=' + encodeURIComponent(id));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '模板载入失败');
    commitMarkdown(d.text, '载入模板');
    // 模板的版式与主题是一起设计的，拆开就不好看 —— 所以模板自带主题
    S.theme = d.theme; S.brand = ''; S.ratio = ''; S.size = '';
    S.paper = 'solid'; S.paperOpts = {}; S.colors = {};
    S.font = ''; S.mono = ''; S.archetype = ''; S.density = ''; S.file = '';
    S.fontScale = 1; S.fontSizes = {};   // B2：换模板不残留上个模板的字号覆盖
    S.imageFrame = undefined; S.imageBorder = undefined; S.imageTone = undefined; S.imageRotate = undefined;
    S.sourceFile = ''; S.openedHash = '';
    S.header = undefined; S.footer = undefined; S.coverKicker = undefined;   // 换模板回到主题默认，不残留上个模板的文案
    S.pageNumber = undefined; S.pageCode = undefined;
    S.badge = undefined; S.prev = undefined; S.next = undefined;
    currentBlock = null; editPanel.classList.remove('show');
  saveHash(); syncControls();
  await preview();
  scrollPastFrontmatter();
  toast('已载入「' + d.name + '」模板');
  markClean();
  } catch (e) { setStatus(e.message, true); }
}

// ---- 富文本粘贴（§26.4）：读 text/html，转成 md 再插入 ----
md.addEventListener('paste', (e) => {
  const html = e.clipboardData && e.clipboardData.getData('text/html');
  if (!html || !/<(h[1-6]|p|ul|ol|table|strong|b|em|i|a)\b/i.test(html)) return;   // 纯文本照常粘
  e.preventDefault();
  const plain = e.clipboardData.getData('text/plain') || '';
  let converted = '';
  try { converted = htmlToMd(html); } catch (err) { /* 静默：转换失败退回纯文本，用户至少拿到文字；下面是空的才有提示 */ converted = plain; }
  if (!converted.trim()) converted = plain;
  const s = md.selectionStart == null ? md.value.length : md.selectionStart;
  const en = md.selectionEnd == null ? s : md.selectionEnd;
  commitMarkdown(md.value.slice(0, s) + converted + md.value.slice(en), '粘贴富文本');
  const pos = s + converted.length;
  md.focus(); md.setSelectionRange(pos, pos);
  setStatus('已把富文本转成 Markdown（' + converted.length + ' 字）');
});

// ---- 控件事件 ----
$('mode').onchange = (e) => {
  S.mode = e.target.value;
  applyMode(); saveHash();
  if (S.mode !== 'src') schedule();
};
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
$('fontScale').oninput = (e) => {
  S.fontScale = Number(e.target.value) / 100;
  $('fontScaleVal').textContent = e.target.value + '%';
  touched();
};
$('btnFontScaleReset').onclick = () => { S.fontScale = 1; syncControls(); touched(); };
$('imageFrame').onchange = (e) => { S.imageFrame = e.target.value || undefined; touched(); };
$('imageBorder').onchange = (e) => { S.imageBorder = e.target.value || undefined; touched(); };
$('imageTone').onchange = (e) => { S.imageTone = e.target.value || undefined; touched(); };
$('imageRotate').oninput = (e) => {
  S.imageRotate = Number(e.target.value);
  $('imageRotateVal').textContent = S.imageRotate + '°';
  $('bdImageFrame').textContent = [S.imageFrame, S.imageBorder, S.imageTone, S.imageRotate + '°'].filter(Boolean).join('·');
  touched();
};
$('btnImageFrameClear').onclick = () => {
  S.imageFrame = undefined; S.imageBorder = undefined; S.imageTone = undefined; S.imageRotate = undefined;
  syncControls(); touched();
};
document.querySelectorAll('.fs-in').forEach((el) => {
  const k = el.getAttribute('data-fs');
  const read = () => {
    const raw = el.value.trim();
    if (!raw) { delete S.fontSizes[k]; touched(); return; }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < FS_MIN || n > FS_MAX) {
      setStatus('字号须为 ' + FS_MIN + '–' + FS_MAX + ' 的整数 px', true);
      return;
    }
    S.fontSizes[k] = n;
    touched();
  };
  el.onchange = read;
  el.oninput = () => { if (!el.value.trim()) read(); };
});
$('btnFontSizeClear').onclick = () => { S.fontSizes = {}; syncControls(); touched(); };
$('archetype').onchange = (e) => { S.archetype = e.target.value; touched(); };
$('density').onchange = (e) => { S.density = e.target.value; touched(); };
// 文案三态：mode 决定 undefined / '' / 自定义；自定义时以输入框为准。
// 关键：编辑过程中绝不能调 syncControls() —— 它会拿 S[key] 反推 mode，
// 而「自定义但输入框还空」在数据里就是 ''，会被误判成「移除」并把下拉弹回、输入框禁用。
// UI 的选中态由 DOM 自己持有；只有 reset / 载入状态时才由 syncControls 从数据重建。
const chromeBind = (key, modeId, textId) => {
  const mode = $(modeId), text = $(textId);
  const read = () => {
    if (mode.value === '') S[key] = undefined;
    else if (mode.value === '__remove__') S[key] = '';
    else S[key] = text.value.trim();   // 自定义允许暂时为空，数据等价于移除，但 UI 保持自定义态
    updateChromeResolved();
  };
  mode.onchange = () => { read(); touched(); };
  text.oninput = () => { if (mode.value === '__custom__') { read(); touched(); } };
  text.onchange = () => { if (mode.value === '__custom__') { read(); touched(); } };
};
chromeBind('header', 'headerMode', 'headerText');
chromeBind('coverKicker', 'kickerMode', 'kickerText');
chromeBind('footer', 'footerMode', 'footerText');
chromeBind('pageNumber', 'pageNumberMode', 'pageNumberText');
chromeBind('pageCode', 'pageCodeMode', 'pageCodeText');
chromeBind('badge', 'badgeMode', 'badgeText');
chromeBind('prev', 'prevMode', 'prevText');
chromeBind('next', 'nextMode', 'nextText');
$('btnReset').onclick = () => {
  S.ratio = ''; S.size = ''; S.paper = 'solid'; S.paperOpts = {}; S.colors = {};
  S.font = ''; S.mono = ''; S.fontFiles = []; S.archetype = ''; S.density = ''; S.brand = ''; S.fontScale = 1; S.fontSizes = {};
  S.imageFrame = undefined; S.imageBorder = undefined; S.imageTone = undefined; S.imageRotate = undefined;
  S.header = undefined; S.footer = undefined; S.coverKicker = undefined;
  S.pageNumber = undefined; S.pageCode = undefined; S.badge = undefined; S.prev = undefined; S.next = undefined;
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
$('btnSupport').onclick = () => { $('moreMenu').open = false; $('supportPop').classList.toggle('on'); };
$('btnLink').onclick = async () => {
  $('moreMenu').open = false;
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
async function openMd(file) {
  if (!file) return;
  if (!MD_EXT.test(file.name) && !/^text\\//.test(file.type)) { toast('只支持 .md / .markdown / .mdx / .txt'); return; }
  if (file.size > 8 * 1024 * 1024) { toast('文件过大（上限 8MB）'); return; }
  setStatus('读取中…');
  let text;
  try { text = String(await file.text()).replace(/^\\uFEFF/, ''); }        // 去掉 Windows 记事本的 BOM
  catch (e) { setStatus('读取失败：' + (e.message || e), true); return; }
  if (text.includes('\\uFFFD')) { setStatus('文件不是合法 UTF-8，已拒绝载入', true); return; }
  await flushDraft();                       // 先保存当前草稿，避免切换丢失
  const desk = window.typoforgeDesktop;
  const real = desk && desk.getPath ? desk.getPath(file) : '';
  const doUpload = async () => {
    const u = '/api/upload?name=' + encodeURIComponent(file.name)
      + (real ? '&realpath=' + encodeURIComponent(real) : '');
    const r = await fetch(u, { method: 'POST', body: file });
    const d = await r.json();
    if (!r.ok || !d.path) throw new Error(d.error || '上传工作副本失败');
    return d;
  };
  let up = null;
  try { up = await doUpload(); }
  catch (e) {
    const onlyTemp = await confirmDialog('工作副本上传失败', '工作副本上传失败：' + (e.message || e)
      + '\\n\\n「仅临时打开」= 不关联源文件，同目录图片可能无法解析\\n「放弃打开」= 保留当前内容',
      { okText: '仅临时打开', cancelText: '放弃打开' });
    if (!onlyTemp) { setStatus('已取消打开', true); return; }
  }
  // 上传成功（或用户明确选择仅临时打开）后，一次性切换正文与状态，绝不沿用旧 S.file
  commitMarkdown(text, '打开 ' + file.name, { silent: true });
  UNDO.length = 0; REDO.length = 0; syncUndo();
  S.file = up ? up.path : '';
  S.sourceFile = real || '';
  S.openedHash = up ? up.contentHash : '';
  $('fileTag').textContent = up ? (up.savedName || file.name) : file.name;
  $('fileTag').title = up
    ? up.path + (up.originDir ? ' · 图片目录：' + up.originDir : ' · 浏览器模式：同目录图片无法自动加载')
    : '仅临时打开：未关联工作副本与源文件';
  currentBlock = null; editPanel.classList.remove('show');
  saveHash(); syncControls();
  await preview();
  scrollPastFrontmatter();
  toast('已载入 ' + file.name + '（' + text.length + ' 字，撤销栈已重置）' + (up ? '' : ' · 仅临时打开'));
  markClean();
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

// ---- 上传：图片 / 字体文件都落到 .studio/uploads（文件名保真，支持中文/空格/全角标点） ----
async function upload(file, onDone) {
  const r = await fetch('/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
  const d = await r.json();
  if (!r.ok) { toast(d.error || '上传失败'); return null; }
  if (onDone) onDone(d.path);
  toast('已上传：' + (d.savedName || d.path));
  return d;
}
// B3：上传防重入 + 前端体积/类型前置校验（避免等服务端拒收）
async function uploadWithGuard(file, btn, opts) {
  const o = opts || {};
  if (o.acceptRe && !o.acceptRe.test(file.name)) { toast('不支持的文件类型：' + file.name); return null; }
  if (o.maxBytes && file.size > o.maxBytes) {
    toast('文件过大（上限 ' + Math.round(o.maxBytes / 1024 / 1024) + 'MB）');
    return null;
  }
  const oldText = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '上传中…'; }
  try { return await upload(file, o.onDone); }
  catch (err) { toast('上传失败：' + (err.message || err)); return null; }
  finally { if (btn) { btn.disabled = false; btn.textContent = oldText; } }
}
function insertAtCursor(text, reason) {
  const start = md.selectionStart == null ? md.value.length : md.selectionStart;
  const end = md.selectionEnd == null ? start : md.selectionEnd;
  commitMarkdown(md.value.slice(0, start) + text + md.value.slice(end), reason || '插入');
  md.focus();
  md.selectionStart = md.selectionEnd = start + text.length;
}
$('btnInsertImg').onclick = () => $('mImgFile').click();
$('mImgFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const d = await uploadWithGuard(f, $('btnInsertImg'), { maxBytes: 8 * 1024 * 1024, acceptRe: /\.(png|jpe?g|gif|webp|svg)$/i });
    if (!d || !d.path) return;
    const label = (d.savedName || f.name).replace(/\\.[^.]+$/, '');
    // 用 <...> 包裹真实相对路径：中文、空格、全角标点都能被块/行内图片解析
    insertAtCursor('![' + label + '](<' + d.path + '>)\\n', '插入图片');
  } catch (err) { toast('图片插入失败：' + (err.message || err)); }
};
$('pUpload').onclick = () => $('pFile').click();
$('pFile').onchange = (e) => { if (e.target.files[0]) uploadWithGuard(e.target.files[0], $('pUpload'), { maxBytes: 8 * 1024 * 1024, acceptRe: /\.(png|jpe?g|gif|webp|svg)$/i, onDone: (p) => { S.paperOpts.image = p; syncControls(); touched(); } }); };
$('fUpload').onclick = () => $('fFile').click();
$('fFile').onchange = (e) => {
  if (!e.target.files[0]) return;
  uploadWithGuard(e.target.files[0], $('fUpload'), { maxBytes: 20 * 1024 * 1024, acceptRe: /\.(woff2?|ttf|otf)$/i, onDone: (p) => { S.fontFiles = (S.fontFiles || []).concat([p]); syncControls(); touched(); } });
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

// ---- 导出：轮询阶段进度 + 结构化错误面板（B5）----
let exportPollTimer = null, exportDismissed = false;
async function pollExport(id, startedAt) {
  try {
    const r = await fetch('/api/export/status?id=' + encodeURIComponent(id));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '查询导出状态失败');
    const waited = d.waitedSec == null ? Math.round((Date.now() - startedAt) / 1000) : d.waitedSec;
    const last = d.stages[d.stages.length - 1];
    const pct = last ? last.pct : 5;
    const card = $('exportCard');
    if (exportDismissed) return;   // 已手动关闭：轮询继续，但不再弹回卡片
    card.className = 'export-card show' + (d.status === 'error' ? ' err' : '');
    card.innerHTML = '<button class="mini export-close" id="btnExportClose" title="关闭导出栏">✕</button>';
    $('btnExportClose').onclick = () => { exportDismissed = true; card.classList.remove('show'); };
    if (d.status === 'running' || d.status === 'queued') {
      const queued = d.status === 'queued';
      const trail = queued ? '排队等待空闲导出槽位（最多 2 个并发）'
        : d.stages.slice(-4).map(s => s.stage + (s.detail ? ' ' + s.detail : '')).join(' → ');
      card.innerHTML = '<button class="mini export-close" id="btnExportClose" title="关闭导出栏">✕</button>'
        + '<div class="export-progress"><b>' + (queued ? '排队中…' : '导出中…') + '</b><span class="bar"><i style="width:' + esc(pct) + '%"></i></span><span>' + esc(pct) + '% · 已等待 ' + esc(waited) + 's</span></div>'
        + '<div class="path">' + esc(trail) + '</div>';
      $('btnExportClose').onclick = () => { exportDismissed = true; card.classList.remove('show'); };
      setStatus((queued ? '排队中' : '导出中') + '：' + (last ? last.stage + ' ' + last.detail : (queued ? '等待中' : '准备中')) + '（' + waited + 's）');
      exportPollTimer = setTimeout(() => pollExport(id, startedAt), 350);
      return;
    }
    clearTimeout(exportPollTimer);
    if (d.status === 'error') {
      const e = d.error || { code: 'UNKNOWN', title: '导出失败', message: '未知错误', suggestion: '重试' };
      const diag = esc(d.diagnostic || '');
      card.innerHTML = '<button class="mini export-close" id="btnExportClose" title="关闭导出栏">✕</button>'
        + '<div class="err-title">[' + esc(e.code) + '] ' + esc(e.title) + '</div>'
        + '<div class="err-msg">' + esc(e.message) + '</div>'
        + '<div class="err-tip">建议：' + esc(e.suggestion) + '</div>'
        + (e.pathOrLine ? '<div class="path">位置：' + esc(e.pathOrLine) + '</div>' : '')
        + '<div class="err-actions"><button id="btnExportRetry">重试</button><button id="btnCopyDiag">复制诊断</button><span class="path">已等待 ' + esc(waited) + 's</span></div>'
        + '<pre class="diag">' + diag + '</pre>';
      $('btnExportClose').onclick = () => { exportDismissed = true; card.classList.remove('show'); };
      $('btnExportRetry').onclick = () => $('btnExport').click();
      $('btnCopyDiag').onclick = () => navigator.clipboard.writeText(d.diagnostic || '').then(() => toast('诊断已复制'));
      setStatus('导出失败：' + e.title, true);
      return;
    }
    const res = d.result || {};
    const links = (res.outputs || []).map(o => '<a href="' + esc(o.url) + '" target="_blank">' + esc(o.name) + '</a>').join('');
    card.innerHTML = '<button class="mini export-close" id="btnExportClose" title="关闭导出栏">✕</button>'
      + '<div>' + links + '<a href="' + esc(res.zipUrl) + '"><b>⤓ 全部打包 .zip</b></a></div>' +
      '<div class="path">' + esc(res.outDir) + ' · 用时 ' + esc(waited) + 's</div>';
    $('btnExportClose').onclick = () => { exportDismissed = true; card.classList.remove('show'); };
    setStatus('导出完成：' + (res.outputs || []).length + ' 个文件');
  } catch (e) {
    clearTimeout(exportPollTimer);
    setStatus(e.message, true);
  }
}
$('btnExport').onclick = async () => {
  const btn = $('btnExport'); btn.disabled = true; setStatus('提交导出任务…');
  try {
    const r = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md.value, state: S }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '导出失败');
    clearTimeout(exportPollTimer);
    exportDismissed = false;
    await pollExport(d.id, Date.now());
  } catch (e) { setStatus(e.message, true); }
  finally { btn.disabled = false; }
};

// 插入块：光标处插入，光标落到 caret 行（指令块模板落到可改写的那一行）
function insertBlockText(text, caret) {
  const s = md.selectionStart == null ? md.value.length : md.selectionStart;
  const en = md.selectionEnd == null ? s : md.selectionEnd;
  const before = md.value.slice(0, s), after = md.value.slice(en);
  const t = text.replace(/\\n+$/, '');
  // 块边界靠空行：插入前后各保证一个空行，免得新块与邻块粘成一段
  const pre = before === '' || before.endsWith('\\n\\n') ? '' : (before.endsWith('\\n') ? '\\n' : '\\n\\n');
  const post = after === '' ? '\\n' : (after.startsWith('\\n\\n') ? '' : (after.startsWith('\\n') ? '\\n' : '\\n\\n'));
  const next = before + pre + t + post + after;
  const lines = t.split('\\n');
  let off = 0;
  for (let i = 0; i < Math.min(caret || 0, lines.length); i++) off += lines[i].length + 1;
  commitMarkdown(next, '插入块');
  const pos = s + pre.length + off;
  md.focus(); md.setSelectionRange(pos, pos);
}
// 表格：选行列（8×8 网格）再生成骨架 —— 不让用户手敲一堆竖线
function openTablePicker() {
  const anchor = $('insKind');
  let html = '<div class="tp-hint">选行 × 列</div><div class="tp-grid" id="tpGrid">';
  for (let r = 1; r <= 8; r++) for (let c = 1; c <= 8; c++) html += '<button type="button" data-r="' + r + '" data-c="' + c + '"></button>';
  html += '</div>';
  const el = popAt(anchor, html);
  const btns = Array.prototype.slice.call(el.querySelectorAll('#tpGrid button'));
  const hl = function (r, c) {
    btns.forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-r')) <= r && Number(b.getAttribute('data-c')) <= c); });
  };
  btns.forEach(function (b) {
    b.onmouseenter = function () { hl(Number(b.getAttribute('data-r')), Number(b.getAttribute('data-c'))); };
    b.onclick = function () {
      closePop();
      const r = Number(b.getAttribute('data-r')), c = Number(b.getAttribute('data-c'));
      const cells = function (fn) { return '| ' + Array.from({ length: c }, function (_, i) { return fn(i); }).join(' | ') + ' |'; };
      const out = [cells(function (i) { return '列' + (i + 1); }), cells(function () { return '---'; })];
      for (let i = 1; i < r; i++) out.push(cells(function () { return ' '; }));
      insertBlockText(out.join('\\n') + '\\n', 0);
    };
  });
}
$('insKind').onchange = (e) => {
  const k = e.target.value;
  e.target.value = '';
  if (k === 'table') return openTablePicker();
  const sn = MD_BLOCKS.find(function (x) { return x.id === k; });
  if (!sn) return;
  insertBlockText(sn.text, sn.caret);
};

// 逐字输入：把一次连续输入会话合并成一步 Undo（800ms 静默或失焦即结算），
// 并触发草稿防抖保存；绝不让每个字符都占一个撤销槽。
md.addEventListener('focus', () => { typingBefore = md.value; });
md.addEventListener('beforeinput', () => { if (typingBefore === null) typingBefore = md.value; });
md.addEventListener('blur', flushTypingUndo);
editText.addEventListener('input', () => { formDirty = true; });
md.addEventListener('input', () => {
  if (typingBefore === null) typingBefore = md.value;
  saveHash(); schedule(); scheduleDraft(); markDirty();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(flushTypingUndo, 800);
});
md.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); preview(); } });
window.addEventListener('resize', () => { if (lastPreview) requestAnimationFrame(layoutCards); });
// ---- 显式写回源文件（B4）：默认不静默覆盖，仅桌面版关联源文件时写回 ----
let sourceDirty = false;
function syncSourceTag() {
  const tag = $('sourceTag');
  if (S.sourceFile) {
    tag.className = 'source-tag' + (sourceDirty ? ' dirty' : '');
    tag.textContent = sourceDirty ? '● 源文件有未保存改动' : '✓ 已关联源文件';
    tag.title = S.sourceFile;
    $('btnSaveSource').textContent = '保存';
  } else {
    tag.className = 'source-tag copy';
    tag.textContent = '副本模式 · 未修改源文件';
    $('btnSaveSource').textContent = '下载 .md';
    tag.title = '浏览器模式或未关联真实 MD 文件';
  }
}
function markDirty() { sourceDirty = true; syncSourceTag(); }
function markClean() { sourceDirty = false; syncSourceTag(); }
async function refreshSourceInfo() {
  try {
    const r = await fetch('/api/source/info', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: S }) });
    const d = await r.json();
    if (d.linked) { S.sourceFile = d.realPath; S.openedHash = d.openedHash; }
    else { S.sourceFile = ''; S.openedHash = ''; }
  } catch { /* 静默：查不到关联时按副本模式处理，状态栏照常显示 */ }
  syncSourceTag();
}
async function saveSource(force) {
  const okDraft = await flushDraft();
  if (!okDraft && !S.sourceFile) return;   // 草稿都写不进去，绝不假报成功
  // 浏览器模式 / 未关联真实源文件：下载副本并明确提示
  if (!S.sourceFile) {
    const blob = new Blob([md.value], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ($('fileTag').textContent || 'typoforge').replace(/\\.md$/i, '') + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('当前为副本模式：已下载 .md，未修改任何源文件');
    return;
  }
  setStatus('写回源文件中…');
  try {
    const desk = window.typoforgeDesktop;
    let res;
    if (desk && desk.saveFile) {
      res = await desk.saveFile(S.sourceFile, md.value, S.openedHash, !!force);
    } else {
      const r = await fetch('/api/source/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: md.value, state: S, baseHash: S.openedHash, force: !!force }),
      });
      res = await r.json();
      if (r.status === 409) res = { ...res, conflict: true };
      else if (!r.ok) throw new Error(res.error || '写回失败');
    }
    if (res.conflict) {
      setStatus('冲突：源文件已被外部修改，未覆盖', true);
      const overwrite = await confirmDialog('源文件已被外部修改', '源文件已被外部修改，拒绝直接覆盖。\\n\\n「强制覆盖」= 仍会先备份外部版本\\n「放弃写回」= 保留当前编辑', { okText: '强制覆盖', cancelText: '放弃写回' });
      if (overwrite) return saveSource(true);
      return;
    }
    S.openedHash = res.hash;
    markClean();
    setStatus('已写回源文件' + (res.backup ? '（已备份 ' + res.backup + '）' : ''));
    toast('已写回源文件' + (res.backup ? ' · 备份：' + res.backup : ''));
  } catch (e) { setStatus('写回失败：' + (e.message || e), true); }
}
$('btnSaveSource').onclick = () => saveSource();
$('btnFmJump').onclick = () => { md.scrollTop = 0; md.focus(); md.setSelectionRange(0, 0); };
document.addEventListener('click', (e) => {
  const d = $('moreMenu');
  if (d && d.open && !d.contains(e.target)) d.open = false;
});
document.querySelectorAll('#mtabs button').forEach((b) => {
  b.onclick = () => {
    const m = b.getAttribute('data-m');
    if (S.mode === 'src') { S.mode = 'fine'; applyMode(); saveHash(); }
    if (m === 'outline') closeOutlineDrawer();
    document.body.classList.remove('m-view-src', 'm-view-outline', 'm-view-prev', 'm-view-panel');
    document.body.classList.add('m-view-' + m);
    document.querySelectorAll('#mtabs button').forEach((x) => x.classList.toggle('on', x === b));
  };
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === '.') { e.preventDefault(); togglePanel(); }
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (e.key === 'Escape') { if (confirmResolve) finishConfirm(false); closeOutlineDrawer(); closeWideModal(); closePop(); $('moreMenu').open = false; return; }
  if (mod && e.shiftKey && key === 'o') { e.preventDefault(); toggleOutlineDrawer(); return; }
  if (mod && key === 's') { e.preventDefault(); saveSource(); return; }
  if (mod && (key === 'z' && e.shiftKey || key === 'y')) { e.preventDefault(); $('btnRedo').click(); return; }
  if (mod && key === 'z' && document.activeElement !== md) { e.preventDefault(); flushTypingUndo(); $('btnUndo').click(); }
});

(async () => {
  const restored = loadHash();
  if (!S.mode) S.mode = 'fast';
  await loadThemes(S.theme);
  renderTplCards();
  applyMode();
  syncUndo();
  if (restored) {
    // 刷新/分享链接：先查草稿，有则弹恢复条且不盲闪 demo
    const hasDraft = await checkDraft();
    if (!hasDraft) {
      try { const r = await fetch('/api/demo'); md.value = await r.text(); }
      catch (e) { setStatus('示例载入失败，已放入空白模板', true); md.value = '# 标题\\n\\n正文'; }
    }
  } else {
    // 首屏不空白（§25.3）：直接放一份成品，用户看到的是"能做成什么样"，不是一片空白 + 说明
    try {
      const r0 = await fetch('/api/template?id=' + encodeURIComponent(TEMPLATES_DEFAULT));
      const d0 = await r0.json();
      if (!r0.ok) throw new Error(d0.error || '模板载入失败');
      md.value = d0.text;
      S.theme = d0.theme;
      saveHash();
    } catch (e) {
      setStatus('模板载入失败，已退回示例文本', true);
      try { const r = await fetch('/api/demo'); md.value = await r.text(); } catch (e2) { /* 静默：已提示过模板载入失败，这里再失败就放一句占位文字 */ md.value = '# 标题\\n\\n正文'; }
    }
  }
  syncControls();
  syncPanel();
  applyMode();
  if (!document.body.classList.contains('m-view-src') && !document.body.classList.contains('m-view-panel')) document.body.classList.add('m-view-prev');
  if (!restored) saveHash();
  await refreshSourceInfo();
  await preview();
  scrollPastFrontmatter();
  await checkDraft();
})();
</script></body></html>`;
}
