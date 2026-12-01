// 探针：画布层 sch_PrimitiveText.create 位置参数 + 矩形组合，验证「块框 + 双语块名」
// 矩形已经验证能渲染（scripts/exp-rect3.js：位置参数 OK，截图上黑框清晰可见）。
// 这条再验证文本，两件一起验证，就能落地参照图那个最显眼的特征。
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

  const tries = [];
  // 文本：位置参数 (x, y, content, rotation, textColor, fontName, fontSize, bold, italic, underLine, alignMode)
  try {
    const t = await eda.sch_PrimitiveText.create(
      380, 430, '按键 / 指示灯', 0, '#000000', null, 18, true, false, false, 5);
    tries.push({ api: 'createText 中文', ok: !!t,
      id: t && t.getState_PrimitiveId ? t.getState_PrimitiveId() : null });
  } catch (e) { tries.push({ api: 'createText 中文', thrown: String(e && e.message).slice(0, 160) }); }
  try {
    const t2 = await eda.sch_PrimitiveText.create(
      380, 410, 'Key & LED', 0, '#000000', null, 14, false, false, false, 5);
    tries.push({ api: 'createText 英文', ok: !!t2,
      id: t2 && t2.getState_PrimitiveId ? t2.getState_PrimitiveId() : null });
  } catch (e) { tries.push({ api: 'createText 英文', thrown: String(e && e.message).slice(0, 160) }); }
  log('tries', tries);

  await sleep(2000);
  try {
    const all = await eda.sch_PrimitiveText.getAll();
    const arr = Array.isArray(all) ? all : (all && Array.isArray(all.value) ? all.value : []);
    log('textList', { n: arr.length,
      sample: arr.slice(-2).map((x) => ({ x: x.x, y: x.y, c: x.content, s: x.fontSize })) });
  } catch (e) { log('textListErr', String(e && e.message).slice(0, 120)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
