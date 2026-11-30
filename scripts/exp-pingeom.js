// 探针：真实工程里「引脚坐标」与「符号包围盒」到底什么关系
// 决定布线器的避障判据要不要内缩（引脚如果落在 bbox 内部，向外的第一段必然穿本体）
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

try {
  const projUuid = A.projectUuid;
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2000);
  await eda.dmt_Project.waitForReady(projUuid, 90000);
  const boards = await eda.dmt_Board.getAllBoardsInfo();
  const b = (boards && boards.length) ? boards[0] : null; if (!b) { log('NO_BOARD', JSON.stringify(boards).slice(0,400)); return { ok:false, L }; }
  const schematicName = b.schematic.name, pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;

  const dump = await eda.sch_SourcePrimitiveComponent.getAll({
    projectId: projUuid, schematicName, pageName });
  const list = (dump && dump.ok && Array.isArray(dump.value)) ? dump.value : [];
  log('count', list.length);
  log('shape', list.length ? Object.keys(list[0]) : []);

  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
  await sleep(1500);

  for (const c of list.slice(0, 6)) {
    const g = await eda.sch_SourcePrimitiveComponent.get({
      projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
    const v = (g && g.ok) ? g.value : null;
    const pins = (v && v.pins) || [];
    log('comp', {
      des: c.designator || c.des,
      x: v && v.x, y: v && v.y,
      bbox: v && (v.bbox || v.boundingBox || v.box) || null,
      keys: v ? Object.keys(v) : [],
      pinCount: pins.length,
      pins: pins.slice(0, 6).map(p => ({ n: p.pinNumber, x: p.x, y: p.y, side: p.side })),
    });
    // 再试 getGeometry
    try {
      const gg = await eda.sch_SourcePin.getGeometry({
        projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
      log('geom', { des: c.designator || c.des, ok: gg && gg.ok,
        isArr: Array.isArray(gg && gg.value), n: (gg && Array.isArray(gg.value)) ? gg.value.length : null,
        sample: (gg && Array.isArray(gg.value)) ? gg.value.slice(0, 3) : (gg && gg.error) || null });
    } catch (e) { log('geomErr', String(e && e.message).slice(0, 160)); }
  }

  // 包围盒：画布层
  try {
    const bb = await eda.sch_Primitive.getPrimitivesBBox();
    log('primitivesBBox', bb);
  } catch (e) { log('bboxErr', String(e && e.message).slice(0, 160)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };

