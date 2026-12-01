// 探针 v4：把**全部** 39 个未连接脚都用画布层 createNetPort(位置参数) 标上，
// 看 CHECKFLOATPIN 到底会不会归零。
//
// v3 只标了 1 个脚：CHECKFLOATPIN 仍是 2、还多 1 条 SHOWDANDLING。
// 两种可能：
//   a) CHECKFLOATPIN 不是逐脚计数（那 2 条另有来源）
//   b) 只标 1 个不够，要全标
// 这一版把 b) 试到底。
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
    const samples = [];
    for (const v of list) {
      const k2 = String((v && (v.rule || v.type)) || '?');
      byRule[k2] = (byRule[k2] || 0) + 1;
      if (/CHECKFLOATPIN/i.test(k2) && samples.length < 4) samples.push(v);
    }
    return { total: list.length, byRule, samples };
  };
  log('drcBefore', await drcOf());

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

  // 建 (des,pin) -> 坐标
  const all = await eda.sch_PrimitiveComponent.getAll();
  const arr = (all && Array.isArray(all)) ? all : [];
  const posOf = new Map();
  const ROT90 = { left: 'bottom', bottom: 'right', right: 'top', top: 'left' };
  for (const c of arr) {
    let g = null;
    try {
      g = await eda.sch_SourcePrimitiveComponent.get({
        projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
    } catch (e) { continue; }
    const v = (g && g.ok && g.value) ? g.value : null;
    if (!v || !Array.isArray(v.pins)) continue;
    const des = String(v.designator || '');
    const rot = Number(v.rotation) || 0;
    for (const p of v.pins) {
      let side = String(p.side || 'left');
      if (rot === 90) side = ROT90[side] || side;
      posOf.set(des + '#' + String(p.pinNumber), { x: p.x, y: p.y, side });
    }
  }
  log('posOf', posOf.size);

  const STUB = 20;
  let made = 0, failed = 0, noPos = 0;
  for (const ep of emptyPins) {
    const pp = posOf.get(ep.des + '#' + ep.pin);
    if (!pp) { noPos++; continue; }
    let ex = pp.x, ey = pp.y;
    if (pp.side === 'left') ex = pp.x - STUB;
    else if (pp.side === 'right') ex = pp.x + STUB;
    else if (pp.side === 'top') ey = pp.y + STUB;
    else ey = pp.y - STUB;
    const ncNet = 'NC_' + ep.des + '_' + ep.pin;
    try {
      await eda.sch_SourcePrimitiveWire.add({
        projectId: projUuid, schematicName, pageName,
        line: [pp.x, pp.y, ex, ey], net: ncNet });
      const r = await eda.sch_PrimitiveComponent.createNetPort('BI', ncNet, ex, ey, 0, false);
      if (r) made++; else failed++;
    } catch (e) { failed++; }
  }
  log('ports', { made, failed, noPos });

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(5000);
  log('drcAfter', await drcOf());
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
