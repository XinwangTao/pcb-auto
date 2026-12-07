// _render-3d.js —— 只做一件事：把 PCB 的三维光追渲染图导出成 PNG。
// 一次性脚本，只读工程、只写 PNG。每一步失败都留痕，不静默。
//
// 用法（经 scripts/run.ps1）：
//   -Json '{"outDir":"<绝对目录>","projectUuid":"<uuid>"}'
//
// 关键点：`pcb_RayTracerEngine.init()` 必须先让 **三维预览标签页真的打开并渲染出首帧**，
// 否则 init 抛异常、exportImage 恒返回 null（实测 2026-12-06：openPcb3DPreview 返回
// undefined，init 抛 undefined，exportImage 连续 10 次 null，兜底截图拿到的是二维画布）。
// 所以这里加长等待、并在每次重试前重新打开预览。

const A = __CLI__.args || {};
const OUT = String(A.outDir || '').replace(/[\\/]+$/, '');
const PROJECT = A.projectUuid;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fs = eda.sys_FileSystem;
const notes = [];

async function save(blob, name) {
  if (!blob || !fs || typeof fs.saveFileToFileSystem !== 'function') {
    return { ok: false, why: 'blob 或 FileSystem 不可用' };
  }
  const full = OUT + '\\' + name;
  try {
    const ok = await fs.saveFileToFileSystem(full, blob, name);
    return { ok: !!ok, bytes: blob.size, path: full };
  } catch (e) {
    return { ok: false, why: String((e && e.message) || e).slice(0, 200) };
  }
}

try {
  if (!OUT || !PROJECT) return { ok: false, why: '缺 outDir 或 projectUuid' };
  await eda.dmt_Project.openProject(PROJECT);
  await sleep(3000);
  try { await eda.dmt_Project.waitForReady(PROJECT, 120000); } catch (e) {
    notes.push({ step: 'waitForReady', err: String((e && e.message) || e).slice(0, 120) });
  }

  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const board = boards.find((b) => b.pcb);
  if (!board) return { ok: false, why: '找不到有 PCB 的板', notes };
  const pcbUuid = board.pcb.uuid || (board.pcb.page && board.pcb.page[0] && board.pcb.page[0].uuid);

  await eda.dmt_EditorControl.openDocument(pcbUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid, 120000);
  await sleep(3000);

  const openFn = eda.dmt_EditorControl && eda.dmt_EditorControl.openPcb3DPreview;
  if (typeof openFn !== 'function') return { ok: false, why: 'openPcb3DPreview 不存在', notes };

  // 反复「打开预览 → 等 → init → 等首帧 → exportImage」，最多 5 轮
  let blob = null;
  for (let round = 1; round <= 5 && !blob; round++) {
    try {
      const r = await openFn.call(eda.dmt_EditorControl, pcbUuid);
      notes.push({ round, step: 'openPcb3DPreview', returned: String(r).slice(0, 40) });
    } catch (e) {
      notes.push({ round, step: 'openPcb3DPreview', err: String((e && e.message) || e).slice(0, 120) });
    }
    await sleep(6000 + round * 4000);   // 越往后等越久：首帧渲染慢

    try {
      const ir = await eda.pcb_RayTracerEngine.init();
      notes.push({ round, step: 'init', returned: String(ir).slice(0, 60) });
    } catch (e) {
      notes.push({ round, step: 'init', err: String((e && e.message) || e).slice(0, 120) });
    }
    await sleep(5000 + round * 5000);

    for (let t = 0; t < 6 && !blob; t++) {
      try {
        const b = await eda.pcb_RayTracerEngine.exportImage();
        if (b) { blob = b; notes.push({ round, t, step: 'exportImage', got: 'blob', bytes: b.size }); }
        else notes.push({ round, t, step: 'exportImage', got: 'null' });
      } catch (e) {
        notes.push({ round, t, step: 'exportImage', err: String((e && e.message) || e).slice(0, 120) });
      }
      if (!blob) await sleep(4000);
    }
  }

  if (!blob) return { ok: false, why: '五轮都没拿到光追首帧', notes };
  const saved = await save(blob, '3-pcb-3d.png');
  return { ok: saved.ok, saved, notes };
} catch (e) {
  return { ok: false, fatal: String((e && e.message) || e).slice(0, 400), notes };
}
