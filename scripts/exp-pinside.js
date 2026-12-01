// 探针：竖放（rotation=90）的无源件，它的引脚 side 与坐标是什么关系？
// 假设：R3（10k 下拉，R3.1=3V3 / R3.2=BOOT）竖放后两个引脚在上下，
// 但 pinGeo.side 若被判成同侧（都 left/right），两个网络标志就会叠在一起 ⇒ 并网。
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
  await sleep(2000);

  const WANT = ['R3', 'R2', 'R1', 'C3', 'SW4'];
  // 画布层才有 getAll（Source 层没有）
  const all = await eda.sch_PrimitiveComponent.getAll();
  const raw = (all && Array.isArray(all)) ? all : ((all && Array.isArray(all.value)) ? all.value : []);
  const list = raw.map((c) => ({ primitiveId: c.primitiveId, designator: c.designator || c.des }));
  log('total', list.length);

  for (const c of list) {
    const des = String(c.designator || '');
    if (!WANT.includes(des)) continue;
    const g = await eda.sch_SourcePrimitiveComponent.get({
      projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
    const v = (g && g.ok) ? g.value : null;
    const pins = (v && v.pins) || [];
    // 用 getGeometry 再取一次 side
    let geoPins = [];
    try {
      const gg = await eda.sch_SourcePin.getGeometry({
        projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
      if (gg && gg.ok && Array.isArray(gg.value)) geoPins = gg.value;
    } catch (e) { /* 探针不阻断 */ }
    const geoMap = new Map(geoPins.map((p) => [String(p.pinNumber), p]));
    log('comp', {
      des,
      x: v && v.x, y: v && v.y, rotation: v && v.rotation,
      pins: pins.map((p) => {
        const g2 = geoMap.get(String(p.pinNumber)) || {};
        return {
          n: String(p.pinNumber), x: p.x, y: p.y,
          sideGet: g2.side, sideLen: g2.length,
          // 相对器件中心的方位（这是排版侧真正的判据）
          dx: Math.round(p.x - (v.x || 0)), dy: Math.round(p.y - (v.y || 0)),
        };
      }),
    });
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };

