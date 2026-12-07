// _export-motor-images.js —— 一次性：从已建好的工程里导出三张图
//   1) 原理图（整页，zoomToAllPrimitives 后取画布渲染）
//   2) PCB 顶层 2D 效果图（全部层可见，适配全板）
//   3) EDA 三维预览 / 光追渲染图（openPcb3DPreview + pcb_RayTracerEngine）
// 只读工程、只写 PNG；不改任何设计数据。
//
// 返回 { ok, shots: [...], notes: [...] }。写盘失败会逐条记 why，不静默。

const A = __CLI__.args || {};
const OUT = String(A.outDir || '').replace(/[\\/]+$/, '');
const PROJECT = A.projectUuid;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fs = eda.sys_FileSystem;

const shots = [];
const notes = [];

function canWrite() {
  return fs && typeof fs.saveFileToFileSystem === 'function';
}

async function saveBlob(blob, fileName) {
  if (!blob) return { ok: false, why: 'blob 为空' };
  if (!canWrite()) return { ok: false, why: 'eda.sys_FileSystem 不可用' };
  const size = blob.size ?? null;
  const full = OUT + '\\' + fileName;
  try {
    const ok = await fs.saveFileToFileSystem(full, blob, fileName);
    shots.push({ fileName, bytes: size, saved: !!ok, path: full });
    return { ok: !!ok, size, path: full };
  } catch (e) {
    return { ok: false, why: String((e && e.message) || e).slice(0, 200) };
  }
}

async function grab(fileName, tag) {
  let img = null;
  for (let t = 0; t < 8 && !img; t++) {
    if (t) await sleep(500);
    try { img = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(); } catch (e) { img = null; }
  }
  if (!img) { notes.push({ tag, shot: 'none' }); return { ok: false, why: 'getCurrentRenderedAreaImage 连续 8 次为空' }; }
  try {
    const ab = await img.arrayBuffer();
    const blob = new Blob([ab], { type: img.type || 'image/png' });
    return await saveBlob(blob, fileName);
  } catch (e) {
    return { ok: false, why: '读图失败: ' + String((e && e.message) || e).slice(0, 160) };
  }
}

async function open3DPreview(pcbUuid) {
  const fn = eda.dmt_EditorControl && eda.dmt_EditorControl.openPcb3DPreview;
  if (typeof fn !== 'function') { notes.push({ step: 'openPcb3DPreview', why: '方法不存在' }); return false; }
  const tries = [pcbUuid, undefined];
  for (const arg of tries) {
    try {
      const r = arg === undefined ? await fn.call(eda.dmt_EditorControl) : await fn.call(eda.dmt_EditorControl, arg);
      notes.push({ step: 'openPcb3DPreview', arg: arg === undefined ? '(none)' : 'pcbUuid', returned: r === undefined ? 'undefined' : String(r).slice(0, 80) });
      return true;
    } catch (e) {
      notes.push({ step: 'openPcb3DPreview', arg: arg === undefined ? '(none)' : 'pcbUuid', err: String((e && e.message) || e).slice(0, 160) });
    }
  }
  return false;
}

try {
  if (!PROJECT) return { ok: false, why: '缺 projectUuid' };
  if (!canWrite()) return { ok: false, why: 'eda.sys_FileSystem 不可用' };

  await eda.dmt_Project.openProject(PROJECT);
  await sleep(2500);
  try { await eda.dmt_Project.waitForReady(PROJECT, 90000); } catch (e) { notes.push({ step: 'waitForReady', err: String((e && e.message) || e).slice(0, 120) }); }

  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const board = boards.find((b) => b.schematic && b.schematic.page && b.schematic.page.length && b.pcb);
  if (!board) return { ok: false, why: '找不到同时有原理图页和 PCB 的板', boards: boards.map((b) => b.name) };

  // ---------- 1. 原理图 ----------
  const pageUuid = board.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(2000);
  try { await eda.dmt_EditorControl.zoomToAllPrimitives(); } catch (e) { notes.push({ step: 'zoomSch', err: String((e && e.message) || e).slice(0, 120) }); }
  try { await eda.sch_SelectControl.clearSelection(); } catch (e) { /* 可选 */ }
  await sleep(1800);
  const sch = await grab('1-schematic.png', 'schematic');

  // ---------- 2. PCB 2D 效果图 ----------
  const pcbUuid = board.pcb && (board.pcb.uuid || (board.pcb.page && board.pcb.page[0] && board.pcb.page[0].uuid));
  let pcb = { ok: false, why: '无 pcbUuid' };
  if (pcbUuid) {
    await eda.dmt_EditorControl.openDocument(pcbUuid);
    await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid, 120000);
    await sleep(2500);
    try { await eda.dmt_EditorControl.zoomToAllPrimitives(); } catch (e) { notes.push({ step: 'zoomPcb', err: String((e && e.message) || e).slice(0, 120) }); }
    try { await eda.pcb_SelectControl.clearSelection(); } catch (e) { /* 可选 */ }
    await sleep(1800);
    pcb = await grab('2-pcb-2d.png', 'pcb-2d');
  }

  // ---------- 3. EDA 三维预览 / 光追 ----------
  let three = { ok: false, why: '未尝试' };
  const opened = await open3DPreview(pcbUuid);
  if (opened) {
    await sleep(4000);
    let rt = null;
    try {
      const initRet = await eda.pcb_RayTracerEngine.init();
      notes.push({ step: 'rayTracerInit', returned: initRet === undefined ? 'undefined（headless 可能不可用）' : String(initRet).slice(0, 80) });
      rt = eda.pcb_RayTracerEngine;
    } catch (e) {
      notes.push({ step: 'rayTracerInit', err: String((e && e.message) || e).slice(0, 160) });
    }
    if (rt && typeof rt.exportImage === 'function') {
      let blob = null;
      for (let t = 0; t < 10 && !blob; t++) {
        if (t) await sleep(1500);
        try { blob = await rt.exportImage(); } catch (e) { notes.push({ step: 'exportImage', t, err: String((e && e.message) || e).slice(0, 120) }); }
      }
      if (blob) {
        three = await saveBlob(blob, '3-pcb-3d.png');
        notes.push({ step: 'exportImage', got: 'blob', bytes: blob.size });
      } else {
        three = { ok: false, why: 'exportImage 连续 10 次返回 null（光追首帧未就绪）' };
      }
    }
    // 光追拿不到时，退一步：3D 预览标签页的画布本身
    if (!three.ok) {
      const alt = await grab('3-pcb-3d.png', 'pcb-3d-canvas');
      if (alt.ok) { three = alt; notes.push({ step: '3d-fallback', how: '三维预览画布截图' }); }
      else three = { ok: false, why: (three.why || '') + ' / 画布兜底也失败: ' + (alt.why || '') };
    }
  }

  return { ok: !!(sch.ok || pcb.ok || three.ok), shots, notes, sch, pcb, three, board: board.name, pcbUuid };
} catch (e) {
  return { ok: false, fatal: String((e && e.message) || e).slice(0, 400), shots, notes };
}
