// S3 Studio：零构建本地 Web 编辑器（Node 原生 HTTP，无前端框架无打包）
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { compileToPlan, loadTheme } from './compiler';
import { buildHTML } from './renderer';
import { supportedPlatforms } from './adapters';
import { compileAndRender } from './compiler';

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
  body{font-family:"Noto Sans CJK SC",system-ui,sans-serif;background:#141414;color:#e8e8e8;height:100vh;display:flex;flex-direction:column}
  header{height:56px;display:flex;align-items:center;gap:16px;padding:0 20px;border-bottom:1px solid #2a2a2a;flex:none}
  .logo{font-weight:700;letter-spacing:1px;color:#fff}
  .logo span{color:#e60000}
  .spacer{flex:1}
  select,button,input{background:#222;color:#e8e8e8;border:1px solid #3a3a3a;border-radius:4px;padding:7px 12px;font-size:13px;font-family:inherit;cursor:pointer}
  button.primary{background:#e60000;border-color:#e60000;color:#fff;font-weight:700}
  button:disabled{opacity:.5;cursor:not-allowed}
  main{flex:1;display:grid;grid-template-columns:minmax(320px,38%) 1fr;min-height:0}
  .editor-pane{border-right:1px solid #2a2a2a;display:flex;flex-direction:column;min-height:0}
  .pane-title{padding:10px 16px;font-size:12px;color:#888;border-bottom:1px solid #2a2a2a;display:flex;justify-content:space-between}
  textarea{flex:1;resize:none;background:#181818;color:#ddd;border:0;padding:20px;font-family:"Noto Sans Mono CJK SC",monospace;font-size:14px;line-height:1.7;outline:none}
  .preview-pane{overflow:auto;padding:24px;background:#1c1c1c}
  .cards{display:flex;flex-wrap:wrap;gap:24px;justify-content:center}
  .card{width:405px;height:540px;overflow:hidden;border-radius:2px;box-shadow:0 8px 30px rgba(0,0,0,.5);background:#fff;position:relative}
  .card iframe{width:1080px;height:1440px;border:0;transform:scale(.375);transform-origin:top left;pointer-events:none}
  .status{font-size:12px;color:#888}
  .err{color:#ff6b6b}
  @media(max-width:900px){main{grid-template-columns:1fr;grid-template-rows:40vh 1fr}.editor-pane{border-right:0;border-bottom:1px solid #2a2a2a}}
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
  <div class="editor-pane">
    <div class="pane-title"><span>MARKDOWN 源码</span><span id="meta">—</span></div>
    <textarea id="md" spellcheck="false" placeholder="在这里写内容…"></textarea>
  </div>
  <div class="preview-pane"><div class="cards" id="cards"></div></div>
</main>
<script>
const $=id=>document.getElementById(id);
const md=$('md'),themeSel=$('theme'),platformSel=$('platform'),cards=$('cards'),status=$('status');
let timer=null;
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
      f.srcdoc=decode(h);  // 通过 DOM 属性赋值，无需转义
      wrap.appendChild(f);cards.appendChild(wrap);
    });
    $('meta').textContent=d.blocks+' 块 / '+d.html.length+' 页';
    status.textContent='已同步 · '+new Date().toLocaleTimeString('zh-CN');
  }catch(e){status.className='status err';status.textContent=e.message;}
}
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
        return json(res, 200, { blocks: ir.blocks.length, pages: encoded.length, html: encoded });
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
