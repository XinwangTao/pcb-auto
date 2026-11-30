// 探针：直接写标题栏的**属性图元**（Title / Version / Drawed / Reviewed / Part Number / Company）
// 之前的「死接口」结论只针对 dmt_Schematic.modifySchematicPageTitleBlock（页面 API）。
// 属性层这些字段都在，而且 Drawed/Reviewed/Part Number 本来就 vis:true，只是值为空。
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

const FILL = A.fill || {};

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
  // 标题栏父图元：从 Company 那条反查
  const company = (attrs || []).find(a => String(a.key) === 'Company');
  if (!company) { log('NO_COMPANY', '找不到标题栏父图元'); return { ok: false, L }; }
  const tbId = company.parentPrimitiveId;
  log('tbId', tbId);
  const tbAttrs = (attrs || []).filter(a => a.parentPrimitiveId === tbId);
  log('tbAttrs', tbAttrs.map(a => ({ key: a.key, val: a.value, vis: a.valueVisible, x: a.x, y: a.y })));

  // 写入
  const results = [];
  for (const [key, spec] of Object.entries(FILL)) {
    const a = tbAttrs.find(x => String(x.key) === key);
    if (!a) { results.push({ key, wrote: false, why: 'no-attr' }); continue; }
    const patch = { value: String(spec.value) };
    if (spec.visible !== false) patch.valueVisible = true;
    if (Number.isFinite(spec.x)) patch.x = spec.x;
    if (Number.isFinite(spec.y)) patch.y = spec.y;
    try {
      const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, patch);
      results.push({ key, wrote: r !== undefined, ret: typeof r });
    } catch (e) {
      results.push({ key, wrote: false, why: String(e && e.message).slice(0, 120) });
    }
  }
  log('wrote', results);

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
  log('readback', tbAttrs.map(a => {
    const x = map.get(a.primitiveId);
    return { key: a.key, before: a.value, after: x ? x.value : 'GONE', vis: x ? x.valueVisible : null };
  }));
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
