// 探针：画布层 createNetPort 能不能标「不连接」，以及它和 CHECKFLOATPIN 的关系
// 之前试的都是 Source 层（wire + addNetFlag），这次换**画布层**的
//   sch_PrimitiveComponent.createNetPort / createNetFlag
// 关键问题：createNetPort 建的是什么？会不会被 DRC 当成「已连接」？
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
  const schematicName = b.schematic.name, pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(3000);

  const drcOf = async () => {
    let raw = null;
    for (let k = 1; k <= 4; k++) {
      try { raw = await eda.sch_Drc.check(true, false, true); break; }
      catch (e) { await sleep(2500); }
    }
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.value)) ? raw.value : [];
    const byRule = {};
    for (const v of list) {
      const k2 = String((v && (v.rule || v.type)) || '?');
      byRule[k2] = (byRule[k2] || 0) + 1;
    }
    return { total: list.length, byRule };
  };
  log('drcBefore', await drcOf());

  // 取第一个未连接脚的坐标
  let nl = null;
  for (let k = 1; k <= 5; k++) {
    try { nl = JSON.parse(await eda.sch_Netlist.getNetlist()); break; } catch (e) { await sleep(2500); }
  }
  const emptyPins = [];
  for (const c of Object.values((nl && nl.components) || {})) {
    const des = String(c.props?.Designator || '');
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) {
      if (!pi || !pi.net) emptyPins.push({ des, pin: String(pn) });
    }
  }
  log('emptyPins', emptyPins.length);
  if (!emptyPins.length) { log('NO_NC_PINS'); return { ok: true, L }; }

  // 找第一个未连接脚的坐标（Source 层 get 才有 pins）
  const all = await eda.sch_PrimitiveComponent.getAll();
  const arr = (all && Array.isArray(all)) ? all : [];
  let target = null;
  for (const c of arr) {
    if (target) break;
    let g = null;
    try {
      g = await eda.sch_SourcePrimitiveComponent.get({
        projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
    } catch (e) { continue; }
    const v = (g && g.ok && g.value) ? g.value : null;
    if (!v || !Array.isArray(v.pins)) continue;
    const des = String(v.designator || '');
    for (const p of v.pins) {
      const hit = emptyPins.find((e) => e.des === des && e.pin === String(p.pinNumber));
      if (hit) { target = { des, pin: String(p.pinNumber), x: p.x, y: p.y, side: String(p.side || 'left') }; break; }
    }
  }
  log('target', target);
  if (!target) { log('NO_TARGET'); return { ok: true, L }; }

  // 试三种画布层调用
  const tries = [];
  try {
    const r = await eda.sch_PrimitiveComponent.createNetPort({
      net: 'TESTPORT', x: target.x, y: target.y });
    tries.push({ api: 'createNetPort(net,x,y)', ok: r && r.ok, value: r && r.value, err: r && r.error });
  } catch (e) { tries.push({ api: 'createNetPort(net,x,y)', thrown: String(e && e.message).slice(0, 140) }); }
  try {
    const r = await eda.sch_PrimitiveComponent.createNetFlag({
      net: 'TESTFLAG', x: target.x, y: target.y, type: 'Power' });
    tries.push({ api: 'createNetFlag(net,x,y,type)', ok: r && r.ok, value: r && r.value, err: r && r.error });
  } catch (e) { tries.push({ api: 'createNetFlag', thrown: String(e && e.message).slice(0, 140) }); }
  try {
    const r = await eda.sch_PrimitiveComponent.createShortCircuitFlag({
      x: target.x, y: target.y });
    tries.push({ api: 'createShortCircuitFlag(x,y)', ok: r && r.ok, value: r && r.value, err: r && r.error });
  } catch (e) { tries.push({ api: 'createShortCircuitFlag', thrown: String(e && e.message).slice(0, 140) }); }
  log('tries', tries);

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(3500);
  log('drcAfter', await drcOf());
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
