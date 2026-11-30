// 探针：画布层 sch_PrimitiveRectangle.create（会立刻渲染）vs Source 层
// 上一轮实测：sch_SourcePrimitiveRectangle.add 返回 ok:true，但截图上什么都没有。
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
  const pageUuid = b.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
  await sleep(2000);

  // 画布层：三种参数形状
  const shapes = [
    { tag: 'x,y,w,h', a: { x: 200, y: 620, width: 180, height: 100 } },
    { tag: 'x1,y1,x2,y2', a: { x1: 420, y1: 620, x2: 600, y2: 720 } },
    { tag: 'left,top,right,bottom', a: { left: 640, top: 620, right: 820, bottom: 720 } },
  ];
  for (const s of shapes) {
    try {
      const r = await eda.sch_PrimitiveRectangle.create(s.a);
      log('canvasRect', { tag: s.tag, ok: r && r.ok, value: r && r.value, err: r && r.error && r.error.message });
    } catch (e) { log('canvasRectErr', { tag: s.tag, m: String(e && e.message).slice(0, 160) }); }
  }

  // 画布层文本
  for (const s of [{ text: '用户按键 User KEY', x: 300, y: 640 },
                   { text: 'TEST_TEXT_可见性', x: 500, y: 640 }]) {
    try {
      const r = await eda.sch_PrimitiveText.create(s);
      log('canvasText', { t: s.text, ok: r && r.ok, value: r && r.value, err: r && r.error && r.error.message });
    } catch (e) { log('canvasTextErr', { m: String(e && e.message).slice(0, 160) }); }
  }

  await sleep(2500);
  // 读回：画布层能列出来吗
  try {
    const all = await eda.sch_PrimitiveRectangle.getAll();
    log('rectList', { ok: all && all.ok, n: (all && Array.isArray(all.value)) ? all.value.length : null,
      sample: (all && Array.isArray(all.value)) ? all.value.slice(0, 2) : (all && all.error) });
  } catch (e) { log('rectListErr', String(e && e.message).slice(0, 160)); }
  try {
    const all = await eda.sch_PrimitiveText.getAll();
    log('textList', { ok: all && all.ok, n: (all && Array.isArray(all.value)) ? all.value.length : null });
  } catch (e) { log('textListErr', String(e && e.message).slice(0, 160)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
