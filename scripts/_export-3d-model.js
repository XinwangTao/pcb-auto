// _export-3d-model.js —— 一次性：把当前工程 PCB 的真 3D 模型导成 OBJ（含 MTL），
// 落进 args.outDir。只读工程、只写文件。
//
// 已知（scripts/export-3d-activate.js 的实测）：get3DFile 在 PCB 不是前台文档时
// 可能返回 null；所以这里先找到 PCB 标签页并激活，再导。
const A = __CLI__.args || {};
const DIR = String(A.outDir || '').replace(/[\\/]+$/, '');
const BASE = String(A.baseName || 'Board');
const ec = eda.dmt_EditorControl;
const fs = eda.sys_FileSystem;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: [], saved: [], tries: [] };
const log = (k, v) => out.steps.push({ k, v });

// 1) 找 PCB 标签页并激活（doctype===3）
try {
  const tree = await ec.getSplitScreenTree();
  const tabs = (tree && tree.tabs) || [];
  const pcbTab = tabs.find((t) => t.data && t.data.doctype === 3) || null;
  log('tabs', tabs.map((t) => ({ title: t.title, doctype: t.data && t.data.doctype })));
  if (pcbTab) {
    try { await ec.activateDocument(pcbTab.tabId); log('activated', pcbTab.title); } catch (e) { log('activateErr', String(e && e.message).slice(0, 160)); }
    await sleep(1500);
  }
} catch (e) { log('treeErr', String(e && e.message).slice(0, 160)); }

// 2) 导出：OBJ 优先（three.js 可直接渲染），STEP 备存
const INCLUDE = ['Component Model', 'Via', 'Silkscreen', 'Track'];
for (const type of ['obj', 'step']) {
  try {
    const f = await eda.pcb_ManufactureData.get3DFile(BASE, type, INCLUDE);
    if (!f) { out.tries.push({ type, got: 'null' }); continue; }
    const size = f.size != null ? f.size : (f.blobData ? f.blobData.size : null);
    out.tries.push({ type, name: f.name, size, mime: f.type });
    if (!size) continue;
    const name = `${BASE}.${type}`;
    let ok = false;
    try { ok = !!(await fs.saveFileToFileSystem(DIR + '/' + name, f, '')); } catch (e) { out.tries.push({ type, savePath1Err: String(e && e.message).slice(0, 120) }); }
    if (!ok) {
      try { ok = !!(await fs.saveFileToFileSystem(DIR + '/', f, name)); } catch (e) { out.tries.push({ type, savePath2Err: String(e && e.message).slice(0, 120) }); }
    }
    if (ok) out.saved.push({ name, size });
  } catch (e) {
    out.tries.push({ type, err: String((e && e.message) || e).slice(0, 200) });
  }
}
return out;
