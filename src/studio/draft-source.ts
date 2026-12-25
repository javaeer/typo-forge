// Studio 前端自动草稿模块（以源码注入 pageHTML，避免前端打包；与 htmlToMdSource 同模式）
// IndexedDB 优先、localStorage 退回；写入失败/配额不足明确提示且绝不显示"已保存"。
export function draftScriptSource(): string {
  return String.raw`
// ---- 自动草稿（B3）----
const DRAFT_KEY = 'tf_draft_v1';
const DRAFT_DISMISS = 'tf_draft_dismissed';
const DRAFT_DB = 'tf_drafts';
const DRAFT_STORE = 'drafts';
let __draftDB = null;
function draftDB() {
  if (__draftDB) return __draftDB;
  __draftDB = new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('no indexedDB'));
    try {
      const req = indexedDB.open(DRAFT_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb open failed'));
    } catch (e) { reject(e); }
  });
  return __draftDB;
}
async function draftRead() {
  try {
    const db = await draftDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readonly');
      const req = tx.objectStore(DRAFT_STORE).get(DRAFT_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try { const raw = localStorage.getItem(DRAFT_KEY); return raw ? JSON.parse(raw) : null; }
    catch { return null; }
  }
}
async function draftWrite(rec) {
  try {
    const db = await draftDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readwrite');
      tx.objectStore(DRAFT_STORE).put(rec, DRAFT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('idb write failed'));
      tx.onabort = () => reject(tx.error || new Error('idb abort'));
    });
    return true;
  } catch {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(rec)); return true; }
    catch { return false; }
  }
}
function draftHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
let draftTimer = null, draftPending = null;
function scheduleDraft() {
  draftPending = {
    markdown: md.value,
    state: Object.assign({}, S),
    fileName: S.file || $('fileTag').textContent || '未命名.md',
    updatedAt: Date.now(),
    contentHash: draftHash(md.value),
  };
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { flushDraft(); }, 700);
}
async function flushDraft() {
  clearTimeout(draftTimer);
  if (!draftPending) return false;
  const rec = draftPending;
  const okSave = await draftWrite(rec);
  if (!okSave) { setStatus('草稿保存失败：存储空间不足，请先另存为文件', true); return false; }
  // E5：成功后清掉待写快照 —— 否则切换文档/再次 flush 会把旧草稿重复写回去。
  // 只在期间没有新输入（draftPending 仍是同一份快照）时清，避免吞掉并发的新草稿。
  if (draftPending === rec) draftPending = null;
  return true;
}
function draftText(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
async function checkDraft() {
  try {
    const rec = await draftRead();
    if (!rec || !rec.markdown) return false;
    let dismissed = '';
    try { dismissed = localStorage.getItem(DRAFT_DISMISS) || ''; } catch {}
    if (dismissed === rec.contentHash) return false;
    const bar = $('draftBar');
    const when = new Date(rec.updatedAt).toLocaleString();
    const summary = String(rec.markdown).replace(/\s+/g, ' ').slice(0, 70);
    bar.innerHTML = '<span>发现草稿：' + draftText(rec.fileName) + ' · ' + draftText(when) + ' · ' + draftText(summary) + '…</span>' +
      '<button id="btnDraftRestore">恢复草稿</button><button id="btnDraftDismiss">放弃</button>';
    bar.classList.add('show');
    $('btnDraftRestore').onclick = async () => {
      commitMarkdown(rec.markdown, '恢复草稿');
      if (rec.state && typeof rec.state === 'object') {
        Object.assign(S, rec.state);
        delete S.sourceFile; delete S.openedHash;
        syncControls();
      }
      bar.classList.remove('show');
      await preview(); toast('已恢复草稿');
    };
    $('btnDraftDismiss').onclick = () => {
      try { localStorage.setItem(DRAFT_DISMISS, rec.contentHash); } catch {}
      bar.classList.remove('show');
      toast('已放弃该草稿');
    };
  } catch {}
}
`;
}
