// 探针：能不能通过**标题栏属性**改图幅（Size / Width / Height）
// 这是之前没试过的路 —— 只试过 modifySchematicPageTitleBlock（死）和 createSchematicPage（死）。
// 标题栏属性里 Size="A4" / Width=1170 / Height=825 都是可写的 sch_PrimitiveAttribute。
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

  let attrs = [];
  for (let k = 1; k <= 4; k++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs = []; }
    if ((attrs || []).length) break;
    await sleep(1200);
  }
  const company = (attrs || []).find(a => String(a.key) === 'Company' && a.parentPrimitiveId);
  const tbId = company ? company.parentPrimitiveId : null;
  const tb = tbId ? (attrs || []).filter(a => a.parentPrimitiveId === tbId) : [];
  log('before', tb.filter(a => ['Size', 'Width', 'Height', 'Page Size', 'Title Block Position', 'X Region Count', 'Y Region Count']
    .includes(String(a.key))).map(a => ({ key: a.key, val: a.value, vis: a.valueVisible })));

  // 图框包围盒（改之前）
  const bboxOf = async () => {
    try { return await eda.sch_Primitive.getPrimitivesBBox(); } catch (e) { return String(e && e.message).slice(0, 80); }
  };
  log('bboxBefore', await bboxOf());

  // A3 = 420x297mm = 16.54x11.69in = 1654x1169 单位（1 单位 = 0.01in）
  const want = { Size: 'A3', Width: '1654', Height: '1169' };
  const wrote = [];
  for (const [k2, v2] of Object.entries(want)) {
    const a = tb.find(x => String(x.key) === k2);
    if (!a) { wrote.push({ key: k2, r: 'no-attr' }); continue; }
    try {
      const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, { value: v2 });
      wrote.push({ key: k2, ret: r === undefined ? 'undefined' : typeof r });
    } catch (e) { wrote.push({ key: k2, err: String(e && e.message).slice(0, 100) }); }
  }
  log('wrote', wrote);

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(3000);
  log('bboxAfter', await bboxOf());

  // 读回属性
  let after = [];
  for (let k = 1; k <= 4; k++) {
    try { after = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { after = []; }
    if ((after || []).length) break;
    await sleep(1000);
  }
  const map = new Map((after || []).map(a => [a.primitiveId, a]));
  log('readback', tb.filter(a => ['Size', 'Width', 'Height', 'Page Size'].includes(String(a.key)))
    .map(a => ({ key: a.key, before: a.value, after: map.get(a.primitiveId) ? map.get(a.primitiveId).value : 'GONE' })));
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
