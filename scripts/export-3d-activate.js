// 激活 PCB 文档后再导 3D。
//
// 线索：`get3DFile` 返回 null 而不抛错，而上一轮成功导出（Board.step 22 MB）时
// 前台是 PCB。当前前台是原理图页，所以先 activateDocument 到 PCB 再试。
const A = __CLI__.args || {};
const DIR = String(A.outDir || '');
const ec = eda.dmt_EditorControl;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: [] };
const log = (k, v) => out.steps.push({ k, v });

log('activateSrc', String(ec.activateDocument).slice(0, 400));
log('openDocumentSrc', String(ec.openDocument).slice(0, 400));

// 找到 PCB tab
let pcbTab = null;
try {
  const tree = await ec.getSplitScreenTree();
  const tabs = (tree && tree.tabs) || [];
  log('tabs', tabs.map((t) => ({ id: t.tabId, title: t.title, doctype: t.data && t.data.doctype })));
  pcbTab = tabs.find((t) => t.data && t.data.doctype === 3) || null;
} catch (e) { log('treeErr', String(e && e.message)); }

if (pcbTab) {
  for (const call of [
    () => ec.activateDocument(pcbTab.tabId),
    () => ec.activateDocument({ tabId: pcbTab.tabId }),
    () => ec.activateDocument(pcbTab.data.pid, pcbTab.data['data-model-sheet-uuid']),
  ]) {
    try { const r = await call(); log('activateOk', r === undefined ? 'undefined' : r); break; } catch (e) { log('activateErr', String(e && e.message)); }
  }
  await sleep(1200);
  try { log('readyState', await ec.getDocumentReadyState()); } catch (e) { log('readyErr', String(e && e.message)); }
}

// 再导
const fs = eda.sys_FileSystem;
const INCLUDE = ['Component Model', 'Via', 'Silkscreen', 'Track'];
const BASE = 'Board';
for (const type of ['obj', 'step']) {
  try {
    const f = await eda.pcb_ManufactureData.get3DFile(BASE, type, INCLUDE);
    if (!f) { log('export.' + type, 'null'); continue; }
    const size = f.size != null ? f.size : (f.blobData ? f.blobData.size : null);
    let head = 'n/a';
    try {
      const b = new Uint8Array(await f.slice(0, 4).arrayBuffer());
      head = Array.from(b).map((v) => v.toString(16).padStart(2, '0')).join(' ');
    } catch (e) { }
    log('export.' + type, { name: f.name, size, mime: f.type, head });
    if (DIR && size) {
      const name = `${BASE}.${type}`;
      let ok = false;
      try { ok = !!(await fs.saveFileToFileSystem(DIR + '/' + name, f, '')); } catch (e) { ok = String(e && e.message); }
      if (ok !== true) { try { ok = !!(await fs.saveFileToFileSystem(DIR + '/', f, name)); } catch (e) { ok = String(e && e.message); } }
      log('saved.' + type, { name, ok });
    }
  } catch (e) {
    log('exportErr.' + type, String(e && e.message));
  }
}
return out;
