// 抓图：打开已建好的工程，把原理图 / PCB 顶层 / 底层各存一张 PNG
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

const save = async (dir, name) => {
  let img = null;
  for (let t = 0; t < 6 && !img; t++) {
    if (t) await sleep(700);
    try { img = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(); } catch (e) { img = null; }
  }
  if (!img) { log('shotNone', name); return null; }
  const blob = new Blob([await img.arrayBuffer()], { type: img.type || 'image/png' });
  const full = dir + '\\' + name;
  // uri 不以 "/" 结尾 ⇒ 当作完整文件路径（见 pipeline3.js 里 shot() 的注释）
  const ok = await eda.sys_FileSystem.saveFileToFileSystem(full, blob, name);
  log('shot', { name, bytes: img.size, ok });
  return ok ? full : null;
};

try {
  const projUuid = A.projectUuid;
  const outDir = A.outDir;
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2500);
  await eda.dmt_Project.waitForReady(projUuid, 120000);

  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  log('boards', boards.length);
  if (!boards.length) { log('NO_BOARD'); return { ok: false, L }; }
  const b = boards[0];
  const schematicName = b.schematic.name;
  const pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;
  log('names', { schematicName, pageName, pageUuid });

  // 1) 原理图：打开页面 + 适配全图
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(2500);
  // 【适配全图】`doc api` 查到的真实方法名是 `zoomToAllPrimitives`
  // （DMT_EditorControl 上只有 zoomToRegion / zoomTo / zoomToAllPrimitives /
  //   zoomToSelectedPrimitives，**没有** fitDocumentView）。
  // 原代码写的是 `fitDocumentView?.(pageUuid)` —— 可选调用，方法不存在就静默跳过，
  // 于是截图固定在一个视角上。A3 页面比 A4 大 40%，截出来只能看到一角，
  // 很容易被误读成"布局跑偏"。这类"静默降级"的坑和 `?.` 其它误用是同一类。
  try { await eda.dmt_EditorControl.zoomToAllPrimitives(); } catch (e) { log('fitSchErr', String(e && e.message).slice(0, 100)); }
  try { await eda.sch_SelectControl.clearSelection?.(); } catch (e) { /* 清选中失败不阻断 */ }
  await sleep(1500);
  await save(outDir, '1-schematic.png');

  // 2) PCB 顶层 / 底层
  const pcbUuid = b.pcb && (b.pcb.uuid || b.pcb.page?.[0]?.uuid);
  log('pcbUuid', pcbUuid);
  if (pcbUuid) {
    await eda.dmt_EditorControl.openDocument(pcbUuid);
    await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid, 120000);
    await sleep(2500);
    try { await eda.dmt_EditorControl.fitDocumentView?.(pcbUuid); } catch (e) { /* 适配失败就用当前视图 */ }
    await sleep(1200);
    // 只看顶层
    try {
      await eda.pcb_Layer.setLayerVisible?.('TopLayer', true);
      await eda.pcb_Layer.setLayerVisible?.('BottomLayer', false);
    } catch (e) { log('layerErrTop', String(e && e.message).slice(0, 100)); }
    await sleep(1500);
    await save(outDir, '2-pcb-top.png');
    // 只看底层
    try {
      await eda.pcb_Layer.setLayerVisible?.('TopLayer', false);
      await eda.pcb_Layer.setLayerVisible?.('BottomLayer', true);
    } catch (e) { log('layerErrBot', String(e && e.message).slice(0, 100)); }
    await sleep(1500);
    await save(outDir, '3-pcb-bottom.png');
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
