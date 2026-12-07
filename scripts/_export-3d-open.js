// _export-3d-open.js —— 一次性：打开工程 → 打开并激活 PCB 文档 → 导 3D 模型（OBJ/STEP）。
// 只读工程、只写文件。为什么要先打开 PCB：get3DFile 在 PCB 不是前台文档时返回 null
// （scripts/export-3d-activate.js 实测），且新建窗口里只有 Start Page 一个标签页。
const A = __CLI__.args || {};
const PROJECT = A.projectUuid;
const DIR = String(A.outDir || '').replace(/[\\/]+$/, '');
const BASE = String(A.baseName || 'Board');
const ec = eda.dmt_EditorControl;
const fs = eda.sys_FileSystem;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: [], tries: [], saved: [] };
const log = (k, v) => out.steps.push({ k, v });

await eda.dmt_Project.openProject(PROJECT);
await sleep(2500);
try { await eda.dmt_Project.waitForReady(PROJECT, 90000); } catch (e) { log('readyErr', String(e && e.message).slice(0, 120)); }

const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
const board = boards.find((b) => b.schematic && b.pcb);
if (!board) return { ok: false, err: 'no board', boards: boards.map((b) => b.name), steps: out.steps };
const pcbUuid = board.pcb.uuid || (board.pcb.page && board.pcb.page[0] && board.pcb.page[0].uuid);
log('pcbUuid', pcbUuid);

await ec.openDocument(pcbUuid);
await ec.waitForDocumentReady(pcbUuid, 120000);
await sleep(2500);
try {
  const tree = await ec.getSplitScreenTree();
  out.tabsAfterOpen = ((tree && tree.tabs) || []).map((t) => ({ title: t.title, doctype: t.data && t.data.doctype }));
} catch (e) { log('treeErr', String(e && e.message).slice(0, 120)); }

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
    try { ok = !!(await fs.saveFileToFileSystem(DIR + '/' + name, f, '')); } catch (e) { out.tries.push({ type, p1: String(e && e.message).slice(0, 120) }); }
    if (!ok) { try { ok = !!(await fs.saveFileToFileSystem(DIR + '/', f, name)); } catch (e) { out.tries.push({ type, p2: String(e && e.message).slice(0, 120) }); } }
    if (ok) out.saved.push({ name, size });
  } catch (e) { out.tries.push({ type, err: String((e && e.message) || e).slice(0, 200) }); }
}
out.ok = out.saved.length > 0;
return out;
