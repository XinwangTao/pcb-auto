// 探针：标题栏能不能通过**属性图元**写进去
// 之前的结论是「modifySchematicPageTitleBlock 是死接口」—— 那只测了页面 API。
// 属性层有 Company / Version / Part Number / Drawed / Reviewed 这些键，可能能写。
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

const WANT = ['Title Block', 'Company', 'Version', 'Part Number', 'Drawed', 'Reviewed',
  'Size', 'Name', 'Description', 'Page Size', '@Project Name', '@Board Name', '@Schematic Name'];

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
  log('total', (attrs || []).length);
  log('attrShape', (attrs || []).length ? Object.keys(attrs[0]) : []);

  // 找出标题栏相关属性（没有 parentPrimitiveId 的 = 页面级/标题栏级）
  const tb = (attrs || []).filter(a => WANT.includes(String(a.key)));
  log('titleAttrs', tb.map(a => ({
    id: a.primitiveId, key: a.key, val: a.value,
    vis: a.valueVisible, parent: a.parentPrimitiveId || null,
    x: a.x, y: a.y,
  })).slice(0, 20));

  // 挑几个能写的试
  const targets = tb.filter(a => !a.parentPrimitiveId).slice(0, 8);
  log('targets', targets.map(a => a.key));
  for (const a of targets) {
    try {
      const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, {
        value: 'AI_' + String(a.key).replace(/\W/g, '').slice(0, 8),
        valueVisible: true,
      });
      log('modify', { key: a.key, ret: r === undefined ? 'undefined' : typeof r });
    } catch (e) { log('modifyErr', { key: a.key, m: String(e && e.message).slice(0, 160) }); }
  }

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(2500);

  // 读回
  let after = [];
  for (let k = 1; k <= 4; k++) {
    try { after = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { after = []; }
    if ((after || []).length) break;
    await sleep(1000);
  }
  const map = new Map((after || []).map(a => [a.primitiveId, a]));
  log('after', targets.map(a => {
    const x = map.get(a.primitiveId);
    return { key: a.key, before: a.value, after: x ? x.value : 'GONE', vis: x ? x.valueVisible : null };
  }));
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
