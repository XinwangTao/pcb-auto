// 探针：sch_SourcePrimitiveRectangle.add 的参数形状
// 目标：给每个功能块画一个框（参照图 WeAct STM32F405 的「分块 + 双语标题」画法）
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

  const base = { projectId: projUuid, schematicName, pageName };
  const shapes = [
    { ...base, x: 100, y: 300, width: 200, height: 100 },
    { ...base, x: 350, y: 300, x2: 550, y2: 400 },
    { ...base, x1: 600, y1: 300, x2: 800, y2: 400 },
    { ...base, left: 850, top: 300, right: 1050, bottom: 400 },
  ];
  for (let i = 0; i < shapes.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveRectangle.add(shapes[i]);
      log('rectAdd', { i, keys: Object.keys(shapes[i]).filter(k => !['projectId','schematicName','pageName'].includes(k)),
        ok: r && r.ok, value: r && r.value, error: r && r.error });
    } catch (e) { log('rectErr', { i, m: String(e && e.message).slice(0, 200) }); }
  }

  // 文本：块标题（已验证 {x,y,text} 可用）
  const titles = [
    { ...base, x: 200, y: 340, text: '用户按键  User KEY' },
    { ...base, x: 200, y: 320, text: 'User KEY' },
  ];
  for (let i = 0; i < titles.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveText.add(titles[i]);
      log('txtAdd', { i, ok: r && r.ok, value: r && r.value, error: r && r.error });
    } catch (e) { log('txtErr', { i, m: String(e && e.message).slice(0, 160) }); }
  }

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(2000);
  // 画布层读回：矩形真的出现了吗
  try {
    const prims = await eda.sch_Primitive.getAll();
    const rects = (prims || []).filter(p => String(p.primitiveType || '').toLowerCase().includes('rect'));
    log('canvasRects', { total: (prims || []).length, rects: rects.length,
      sample: rects.slice(0, 4).map(p => ({ t: p.primitiveType, x: p.x, y: p.y, w: p.width, h: p.height })) });
  } catch (e) { log('primErr', String(e && e.message).slice(0, 160)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
