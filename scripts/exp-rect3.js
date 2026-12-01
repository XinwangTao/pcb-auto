// 探针：画布层 sch_PrimitiveRectangle.create 的**位置参数**调用
// 之前的错误：传了对象（{x,y,width,height} / {x1,y1,x2,y2} / {left,top,right,bottom}），
// 三种全报「调用 PrimitiveRectangle.setState_*() 时传入了错误的数据」。
// 真实签名（doc api 查到）是**位置参数**：
//   create(topLeftX, topLeftY, width, height, cornerRadius?, rotation?,
//          color?, fillColor?, lineWidth?, lineType?, fillStyle?, bindSchematicPageUuid?)
// 这条如果通了，「功能块外框」就能画出来 —— 那是参照图里最显眼的特征。
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

try {
  const projUuid = A.projectUuid;
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2500);
  await eda.dmt_Project.waitForReady(projUuid, 120000);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const b = boards[0];
  const pageUuid = b.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(3000);

  // 1) 读现有矩形数（基线）
  const countOf = async () => {
    try {
      const ids = await eda.sch_PrimitiveRectangle.getAllPrimitiveId();
      return Array.isArray(ids) ? ids.length : (ids && ids.value ? ids.value.length : null);
    } catch (e) { return 'ERR:' + String(e && e.message).slice(0, 80); }
  };
  log('rectsBefore', await countOf());

  // 2) 位置参数建一个醒目的大矩形（黑粗线、无填充）
  const tries = [];
  try {
    const rect = await eda.sch_PrimitiveRectangle.create(
      200, 400, 400, 200,        // x, y, w, h
      0, 0,                      // cornerRadius, rotation
      '#000000', 'none', 4, 0, null, null);
    tries.push({ api: 'create(位置参数)', ok: !!rect,
      id: rect && rect.getState_PrimitiveId ? rect.getState_PrimitiveId() : null,
      w: rect && rect.getState_Width ? rect.getState_Width() : null });
  } catch (e) { tries.push({ api: 'create(位置参数)', thrown: String(e && e.message).slice(0, 180) }); }
  log('tries', tries);

  await sleep(2000);
  log('rectsAfter', await countOf());

  // 3) 再读回这个矩形，确认属性
  try {
    const all = await eda.sch_PrimitiveRectangle.getAll();
    const arr = Array.isArray(all) ? all : (all && Array.isArray(all.value) ? all.value : []);
    log('rectList', { n: arr.length, sample: arr.slice(-2) });
  } catch (e) { log('rectListErr', String(e && e.message).slice(0, 120)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
