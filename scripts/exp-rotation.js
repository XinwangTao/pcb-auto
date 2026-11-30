// 探针：sch_SourcePrimitiveComponent.add 支持不支持 rotation？
// 「series 件横放在信号路径上」这条 SOTA 规则的唯一前提。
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
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
  await sleep(1500);

  const dev = (await eda.lib_Device.getByLcscIds(['C25804']))[0];
  const base = { projectId: projUuid, schematicName, pageName,
    libraryUuid: dev.libraryUuid, name: dev.name };
  const ids = [];
  const shapes = [
    { ...base, x: 200, y: 200 },                      // 不传 rotation
    { ...base, x: 260, y: 200, rotation: 90 },        // 度？
    { ...base, x: 320, y: 200, rotation: 1 },         // 象限？
    { ...base, x: 380, y: 200, rotation: 2 },
  ];
  for (let i = 0; i < shapes.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveComponent.add(shapes[i]);
      log('add', { i, ok: r && r.ok, value: r && r.value, error: r && r.error });
      if (r && r.ok) ids.push(r.value.primitiveId);
    } catch (e) { log('addErr', { i, m: String(e && e.message).slice(0, 160) }); }
  }

  // 读回 rotation 与引脚坐标 —— 引脚坐标变了才说明真转了
  for (const id of ids) {
    try {
      const g = await eda.sch_SourcePrimitiveComponent.get({
        projectId: projUuid, schematicName, pageName, primitiveId: id });
      const v = g && g.ok ? g.value : null;
      log('get', {
        des: v && v.designator,
        rotation: v && v.rotation,
        x: v && v.x, y: v && v.y,
        pins: (v && v.pins || []).map(p => ({ n: p.pinNumber, x: p.x, y: p.y })),
      });
    } catch (e) { log('getErr', String(e && e.message).slice(0, 160)); }
  }

  // 清理：删掉探针放的件
  for (const id of ids) {
    try {
      await eda.sch_SourcePrimitiveComponent.remove({
        projectId: projUuid, schematicName, pageName, primitiveId: id });
    } catch (e) { log('removeErr', String(e && e.message).slice(0, 120)); }
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
