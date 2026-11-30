// 探针：标题栏文本 + 位号可见性
// 目的：R12（标题栏非空）与 R7（nameVisible）。都只改画布/源数据，不影响网表。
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

  // ── 1) 标题栏文本：试三种参数形状 ────────────────────────────────────
  const shapes = [
    { projectId: projUuid, schematicName, pageName, x: 700, y: 200, text: 'PROBE_T1' },
    { projectId: projUuid, schematicName, pageName, x: 700, y: 185, text: 'PROBE_T2', fontSize: 15, rotation: 0 },
    { projectId: projUuid, schematicName, pageName, content: 'PROBE_T3', x: 700, y: 170 },
  ];
  for (let i = 0; i < shapes.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveText.add(shapes[i]);
      log('textAdd', { i, ok: r && r.ok, value: r && r.value, error: r && r.error });
    } catch (e) { log('textErr', { i, m: String(e && e.message).slice(0, 200) }); }
  }

  // 读回：真的写进去了吗
  try {
    const all = await eda.sch_SourcePrimitiveText.getAll({ projectId: projUuid, schematicName, pageName });
    log('textAll', { ok: all && all.ok, n: (all && Array.isArray(all.value)) ? all.value.length : null,
      sample: (all && Array.isArray(all.value)) ? all.value.slice(-3) : (all && all.error) });
  } catch (e) { log('textAllErr', String(e && e.message).slice(0, 200)); }

  // ── 2) 位号可见性：nameVisible 是否可写 ──────────────────────────────
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
  await sleep(2000);
  let attrs = [];
  for (let k = 1; k <= 4; k++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs = []; }
    if ((attrs || []).length) break;
    await sleep(1200);
  }
  log('attrTotal', (attrs || []).length);
  const keys = [...new Set((attrs || []).map(a => String(a.key)))];
  log('attrKeys', keys);
  const name = (attrs || []).find(a => String(a.key) === 'Designator' || String(a.key) === 'Name');
  log('nameAttrSample', name ? { id: name.primitiveId, key: name.key, visible: name.nameVisible } : null);
  if (name) {
    try {
      const r = await eda.sch_PrimitiveAttribute.modify(name.primitiveId, { nameVisible: true });
      log('nameModify', { ok: r !== undefined, ret: typeof r });
      const after = await eda.sch_PrimitiveAttribute.getAll();
      const again = (after || []).find(a => a.primitiveId === name.primitiveId);
      log('nameAfter', again ? { nameVisible: again.nameVisible } : null);
    } catch (e) { log('nameModifyErr', String(e && e.message).slice(0, 200)); }
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
