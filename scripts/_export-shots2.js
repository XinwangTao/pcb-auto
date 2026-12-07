// _export-shots2.js —— 一次性：出高清原理图（SCH_Document.renderRegion）+ PCB 整板视图。
// 只读工程、只写 PNG。3D 模型已另有导出（_export-3d-open.js）。
const A = __CLI__.args || {};
const PROJECT = A.projectUuid;
const DIR = String(A.outDir || '').replace(/[\\/]+$/, '');
const ec = eda.dmt_EditorControl;
const fs = eda.sys_FileSystem;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: [], saved: [] };
const log = (k, v) => out.steps.push({ k, v });

async function save(fileLike, name) {
  if (!fileLike) return { ok: false, why: 'null file' };
  const size = fileLike.size != null ? fileLike.size : null;
  let ok = false;
  try { ok = !!(await fs.saveFileToFileSystem(DIR + '/' + name, fileLike, '')); } catch (e) { log('save1err', String(e && e.message).slice(0, 120)); }
  if (!ok) { try { ok = !!(await fs.saveFileToFileSystem(DIR + '/', fileLike, name)); } catch (e) { log('save2err', String(e && e.message).slice(0, 120)); } }
  if (ok) out.saved.push({ name, size });
  return { ok, size, path: DIR + '/' + name };
}

await eda.dmt_Project.openProject(PROJECT);
await sleep(2500);
try { await eda.dmt_Project.waitForReady(PROJECT, 90000); } catch (e) { log('readyErr', String(e && e.message).slice(0, 120)); }

const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
const board = boards.find((b) => b.schematic && b.schematic.page && b.schematic.page.length && b.pcb);
if (!board) return { ok: false, err: 'no board' };
const schName = board.schematic.name;
const pageName = board.schematic.page[0].name;
log('names', { schName, pageName, pcbUuid: board.pcb.uuid });

// ---------- 1. 高清原理图（文档级 renderRegion，落盘由调用方做）----------
try {
  // A4 = 1170 x 825（10 mil 单位，见 test/sch-render.mjs 的 PAPER）
  const r = await eda.sch_Document.renderRegion({
    projectId: PROJECT,
    schematicName: schName,
    pageName,
    region: { minX: 0, minY: 0, maxX: 1170, maxY: 825 },
    width: 2600,
    format: 'png',
  });
  log('renderRegion', { ok: r && r.ok, err: r && r.error ? r.error.code : null });
  if (r && r.ok && r.value) {
    const s = await save(r.value, '1-schematic-hi.png');
    out.schHi = s;
  }
} catch (e) {
  log('renderRegionErr', String((e && e.message) || e).slice(0, 200));
}

// ---------- 2. PCB 整板视图 ----------
const pcbUuid = board.pcb.uuid || (board.pcb.page && board.pcb.page[0] && board.pcb.page[0].uuid);
if (pcbUuid) {
  await ec.openDocument(pcbUuid);
  await ec.waitForDocumentReady(pcbUuid, 120000);
  await sleep(2500);
  try { const z = await eda.pcb_Document.zoomToBoardOutline(); log('zoomToBoardOutline', z); } catch (e) { log('zoomErr', String((e && e.message) || e).slice(0, 160)); }
  await sleep(1800);
  let img = null;
  for (let t = 0; t < 8 && !img; t++) {
    if (t) await sleep(500);
    try { img = await ec.getCurrentRenderedAreaImage(); } catch (e) { img = null; }
  }
  if (img) {
    try {
      const ab = await img.arrayBuffer();
      const blob = new Blob([ab], { type: img.type || 'image/png' });
      out.pcb = await save(blob, '2-pcb-2d.png');
    } catch (e) { log('pcbSaveErr', String(e && e.message).slice(0, 160)); }
  } else {
    log('pcbShot', 'none');
  }
}

out.ok = out.saved.length > 0;
return out;
