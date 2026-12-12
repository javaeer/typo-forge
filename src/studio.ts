// S3 Studio：零构建本地 Web 编辑器（Node 原生 HTTP，无前端框架无打包）
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { compileToPlan, loadTheme } from './compiler';
import { buildHTML } from './renderer';
import { supportedPlatforms } from './adapters';
import { compileAndRender } from './compiler';
import { editableBlocks, patchBlock } from './binding';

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

function themeList(): { id: string; name: string }[] {
  const dir = path.resolve(process.cwd(), 'themes');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
      return { id: t.id, name: t.name };
    });
}

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TypoForge Studio</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:"Noto Sans CJK SC",system-ui,sans-serif;background:#141414;color:#e8e8e8;height:100vh;display:flex;flex-direction:column;overflow:hidden}
  header{height:56px;display:flex;align-items:center;gap:16px;padding:0 20px;border-bottom:1px solid #2a2a2a;flex:none}
  .logo{font-weight:700;letter-spacing:1px;color:#fff}
  .logo span{color:#e60000}
  .spacer{flex:1}
  select,button,input,textarea{background:#222;color:#e8e8e8;border:1px solid #3a3a3a;border-radius:4px;padding:7px 12px;font-size:13px;font-family:inherit;cursor:pointer}
  button.primary{background:#e60000;border-color:#e60000;color:#fff;font-weight:700}
  button:disabled{opacity:.5;cursor:not-allowed}
  main{flex:1;display:grid;grid-template-columns:minmax(280px,30%) 240px 1fr;min-height:0}
  .pane{display:flex;flex-direction:column;min-height:0;border-right:1px solid #2a2a2a}
  .pane-title{padding:10px 14px;font-size:11px;color:#888;border-bottom:1px solid #2a2a2a;display:flex;justify-content:space-between;letter-spacing:1px;text-transform:uppercase;flex:none}
  textarea#md{flex:1;resize:none;background:#181818;border:0;padding:18px;font-family:"Noto Sans Mono CJK SC",monospace;font-size:13px;line-height:1.7;outline:none;color:#ddd;border-radius:0}
  .outline{flex:1;overflow:auto;padding:8px}
  .oblock{padding:8px 10px;margin-bottom:4px;border-radius:4px;cursor:pointer;font-size:12px;color:#bbb;border-left:3px solid transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .oblock:hover{background:#242424;color:#fff}
  .oblock.active{background:#2a1a1a;border-left-color:#e60000;color:#fff}
  .oblock .tag{display:inline-block;font-size:9px;padding:1px 5px;border:1px solid #444;border-radius:3px;margin-right:6px;color:#888;vertical-align:middle}
  .edit-panel{padding:12px;border-top:1px solid #2a2a2a;background:#181818;display:none;flex:none}
  .edit-panel.show{display:block}
  .edit-panel label{font-size:11px;color:#e60000;display:block;margin-bottom:8px}
  .edit-panel textarea{width:100%;min-height:80px;resize:vertical;font-size:12px;line-height:1.6;padding:8px;border-radius:4px}
  .edit-panel .actions{display:flex;gap:8px;margin-top:8px;justify-content:flex-end}
  .edit-panel button{padding:5px 12px;font-size:12px}
  .preview-pane{overflow:auto;padding:24px;background:#1c1c1c;min-width:0}
  .cards{display:flex;flex-wrap:wrap;gap:24px;justify-content:center}
  .card{width:405px;height:540px;overflow:hidden;border-radius:2px;box-shadow:0 8px 30px rgba(0,0,0,.5);background:#fff;position:relative;cursor:pointer}
  .card.active{outline:3px solid #e60000}
  .card iframe{width:1080px;height:1440px;border:0;transform:scale(.375);transform-origin:top left;pointer-events:none}
  .status{font-size:12px;color:#888}
  .err{color:#ff6b6b}
  .hint{font-size:11px;color:#666;padding:8px 14px;line-height:1.6}
  @media(max-width:1100px){main{grid-template-columns:minmax(240px,32%) 1fr}.outline-pane{display:none}}
</style></head><body>
<header>
  <div class="logo">TYPO<span>FORGE</span> STUDIO</div>
  <select id="theme" title="主题"></select>
  <select id="platform" title="平台">${supportedPlatforms().map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
  <div class="spacer"></div>
  <span class="status" id="status">就绪</span>
  <button class="primary" id="export">导出产物</button>
</header>
<main>
  <div class="pane">
    <div class="pane-title"><span>MARKDOWN 源码</span><span id="meta">—</span></div>
    <textarea id="md" spellcheck="false" placeholder="在这里写内容…"></textarea>
  </div>
  <div class="pane outline-pane">
    <div class="pane-title"><span>块大纲 · 点击编辑</span><span id="outline-count">—</span></div>
    <div class="outline" id="outline"></div>
    <div class="hint">点选块 → 编辑文字 → 写回源码，双向同步</div>
    <div class="edit-panel" id="editPanel">
      <label id="editLabel">编辑块</label>
      <textarea id="editText"></textarea>
      <div class="actions"><button id="editCancel">取消</button><button class="primary" id="editSave">写回源码</button></div>
    </div>
  </div>
  <div class="preview-pane"><div class="cards" id="cards"></div></div>
</main>
<script>
const $=id=>document.getElementById(id);
const md=$('md'),themeSel=$('theme'),platformSel=$('platform'),cards=$('cards'),status=$('status');
const outline=$('outline'),editPanel=$('editPanel'),editText=$('editText'),editLabel=$('editLabel');
let timer=null,currentBlock=null,outlineData=[];
async function loadThemes(){
  const r=await fetch('/api/themes');const list=await r.json();
  themeSel.innerHTML=list.map(t=>'<option value="'+t.id+'">'+t.name+'</option>').join('');
  if(list.length)themeSel.value=list[0].id;
}
async function preview(){
  status.className='status';status.textContent='排版中…';
  try{
    const r=await fetch('/api/preview',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({markdown:md.value,theme:themeSel.value})});
    const d=await r.json();
    if(!r.ok)throw new Error(d.error||'预览失败');
    const decode = b64 => decodeURIComponent(escape(atob(b64)));
    cards.innerHTML='';
    d.html.forEach(h=>{
      const wrap=document.createElement('div');wrap.className='card';
      const f=document.createElement('iframe');
      f.setAttribute('sandbox','allow-same-origin');
      f.srcdoc=decode(h);
      wrap.appendChild(f);cards.appendChild(wrap);
    });
    outlineData=d.outline||[];
    $('meta').textContent=d.blocks+' 块 / '+d.html.length+' 页';
    $('outline-count').textContent=outlineData.length+' 项';
    renderOutline();
    status.textContent='已同步 · '+new Date().toLocaleTimeString('zh-CN');
  }catch(e){status.className='status err';status.textContent=e.message;}
}
function renderOutline(){
  outline.innerHTML='';
  outlineData.forEach(b=>{
    const el=document.createElement('div');el.className='oblock'+(currentBlock===b.id?' active':'');
    el.dataset.id=b.id;
    const preview=b.text.replace(/\\n/g,' ').slice(0,22)||'(空)';
    el.innerHTML='<span class="tag">'+b.type+'</span>'+preview;
    el.onclick=()=>selectBlock(b);
    outline.appendChild(el);
  });
}
function selectBlock(b){
  currentBlock=b.id;
  editLabel.textContent='编辑块 '+b.id+' · '+b.type+' · 行 '+(b.start+1)+'-'+(b.end+1);
  editText.value=b.text;
  editPanel.classList.add('show');
  renderOutline();
  // 源码高亮：滚动到对应行
  const lines=md.value.split('\\n');
  const before=lines.slice(0,b.start).join('\\n').length+(b.start?1:0);
  md.focus();md.setSelectionRange(before,before);
  const lineH=24,scrollTop=Math.max(0,b.start*lineH-md.clientHeight/2);
  md.scrollTop=scrollTop;
}
$('editCancel').onclick=()=>{editPanel.classList.remove('show');currentBlock=null;renderOutline();};
$('editSave').onclick=async()=>{
  if(!currentBlock)return;
  status.textContent='写回源码中…';
  try{
    const r=await fetch('/api/patch',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({markdown:md.value,id:currentBlock,text:editText.value,theme:themeSel.value})});
    const d=await r.json();
    if(!r.ok)throw new Error(d.error||'写回失败');
    md.value=d.markdown;
    editPanel.classList.remove('show');currentBlock=null;
    await preview();
    status.textContent='✓ 已写回源码并重新排版';
  }catch(e){status.className='status err';status.textContent=e.message;}
};
function schedule(){clearTimeout(timer);timer=setTimeout(preview,500);}
md.addEventListener('input',schedule);
themeSel.addEventListener('change',preview);
$('export').onclick=async()=>{
  const btn=$('export');btn.disabled=true;status.textContent='导出中…';
  try{
    const r=await fetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({markdown:md.value,theme:themeSel.value,platform:platformSel.value})});
    const d=await r.json();
    if(!r.ok)throw new Error(d.error||'导出失败');
    status.textContent='导出完成：'+d.outputs.length+' 个文件 → '+d.outDir;
  }catch(e){status.className='status err';status.textContent=e.message;}
  finally{btn.disabled=false;}
};
(async()=>{
  await loadThemes();
  try{const r=await fetch('/api/demo');md.value=await r.text();}catch(e){md.value='# 标题\\n\\n正文';}
  await preview();
})();
</script></body></html>`;

export function startStudio(port = 4321): void {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://localhost:${port}`);
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(PAGE);
        return;
      }
      if (url.pathname === '/api/themes') {
        return json(res, 200, themeList());
      }
      if (url.pathname === '/api/demo') {
        const demo = path.resolve(process.cwd(), 'examples', 'demo.md');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(fs.existsSync(demo) ? fs.readFileSync(demo, 'utf-8') : '# 标题\n\n正文');
        return;
      }
      if (url.pathname === '/api/preview' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const token = loadTheme(body.theme || 'editorial');
        const { ir, plan } = compileToPlan(body.markdown || '', token, 'studio.md');
        const total = plan.pages.length;
        const pages = plan.pages.map((slots, i) => buildHTML(slots, token, i + 1, total, 1));
        // base64 编码避免 srcdoc 引号/转义问题
        const encoded = pages.map((h) => Buffer.from(h, 'utf-8').toString('base64'));
        return json(res, 200, {
          blocks: ir.blocks.length,
          pages: encoded.length,
          html: encoded,
          outline: editableBlocks(ir.blocks),
        });
      }
      if (url.pathname === '/api/patch' && req.method === 'POST') {
        // 双向绑定：把某个块的编辑写回 Markdown 源码
        const body = JSON.parse(await readBody(req));
        const token = loadTheme(body.theme || 'editorial');
        const { ir } = compileToPlan(body.markdown || '', token, 'studio.md');
        const block = ir.blocks.find((b) => b.id === body.id);
        if (!block) return json(res, 404, { error: `块不存在：${body.id}` });
        const patched = patchBlock(body.markdown || '', block, String(body.text ?? ''));
        return json(res, 200, { markdown: patched });
      }
      if (url.pathname === '/api/export' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const outDir = path.resolve(process.cwd(), 'output', `studio-${Date.now()}`);
        const manifest = await compileAndRender(body.markdown || '', {
          theme: body.theme || 'editorial',
          platform: body.platform || 'xhs',
          outDir,
          source: 'studio.md',
        });
        return json(res, 200, { outputs: manifest.outputs, outDir });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (e: any) {
      console.error('[studio]', e);
      return json(res, 500, { error: e.message || String(e) });
    }
  });
  server.listen(port, () => {
    console.log(`TypoForge Studio 已启动 → http://localhost:${port}`);
    console.log('按 Ctrl+C 停止');
  });
}
