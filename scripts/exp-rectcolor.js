// 探针：矩形能不能设颜色 / 线宽 / 线型（参照图的块框是黑色粗线，器件是红色）
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

try {
  const projUuid = A.projectUuid;
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2000);
  await eda.dmt_Project.waitForReady(projUuid, 90000);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const b = boards[0];
  const schematicName = b.schematic.name, pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;

  const base = { projectId: projUuid, schematicName, pageName, x: 120, y: 620, width: 160, height: 90 };
  const variants = [
    { tag: 'color-number', extra: { color: 0 } },
    { tag: 'color-hex', extra: { color: '#000000' } },
    { tag: 'lineWidth', extra: { lineWidth: 3 } },
    { tag: 'line-width-alt', extra: { linewidth: 3 } },
    { tag: 'lineType', extra: { lineType: 2 } },
    { tag: 'strokeWidth+color', extra: { strokeWidth: 3, color: '#000000' } },
  ];
  for (const v of variants) {
    try {
      const r = await eda.sch_SourcePrimitiveRectangle.add({ ...base, ...v.extra });
      log('rect', { tag: v.tag, ok: r && r.ok, err: r && r.error && r.error.message });
    } catch (e) { log('rectErr', { tag: v.tag, m: String(e && e.message).slice(0, 140) }); }
  }

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(2000);
  // 读回：矩形图元的字段（看有没有 color / lineWidth）
  try {
    const ids = await eda.sch_PrimitiveRectangle.getAll();
    log('canvas', { ok: ids && ids.ok, n: (ids && Array.isArray(ids.value)) ? ids.value.length : null,
      sample: (ids && Array.isArray(ids.value)) ? ids.value.slice(0, 3) : (ids && ids.error) });
  } catch (e) { log('canvasErr', String(e && e.message).slice(0, 160)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
