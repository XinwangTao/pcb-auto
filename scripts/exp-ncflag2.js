// 探针 v2：NC 引脚挂同名网络标志，CHECKFLOATPIN 会不会消失？
// v1 失败原因：用 `/\(/.test(name)` 过滤「网络标志」时把真器件也滤掉了
// （器件 name 可能是空串），于是 `real` 为空、made=0。
// v2 改用 **netlist 的 pinInfoMap** 为准：net 为空的脚就是未连接脚，
// 再从画布层取它们的坐标。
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

  // 1) 以网表为准：net 为空的 (des,pin) 就是未连接脚
  let nl = null;
  for (let k = 1; k <= 5; k++) {
    try { nl = JSON.parse(await eda.sch_Netlist.getNetlist()); break; } catch (e) { await sleep(2500); }
  }
  if (!nl) { log('NO_NETLIST'); return { ok: false, L }; }
  const emptyPins = [];
  for (const c of Object.values(nl.components || {})) {
    const des = String(c.props?.Designator || '');
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) {
      if (!pi || !pi.net) emptyPins.push({ des, pin: String(pn) });
    }
  }
  log('emptyPins', emptyPins.length, emptyPins.slice(0, 6));

  // 2) 从画布层取每个 (des,pin) 的坐标
  const all = await eda.sch_PrimitiveComponent.getAll();
  const arr = (all && Array.isArray(all)) ? all : ((all && Array.isArray(all.value)) ? all.value : []);
  log('canvasTotal', arr.length);
  const posOf = new Map();     // des#pin -> {x, y, side, rotation}
  const ROT90 = { left: 'bottom', bottom: 'right', right: 'top', top: 'left' };
  for (const c of arr) {
    const des = String(c.designator || c.name || '');
    if (!des || /\(/.test(des)) continue;
    // 【必须用 Source 层 get】实测 2026-12-01：画布层 `sch_PrimitiveComponent.get()`
    // 返回的对象里**没有 pins 数组**（pinPositions 读到 0），
    // 而 Source 层 `sch_SourcePrimitiveComponent.get({..., primitiveId})` 有。
    // 这也解释了 v1/v2 两版探针都 made=0 —— 不是逻辑错，是取引脚的方式错了。
    let g = null;
    try {
      g = await eda.sch_SourcePrimitiveComponent.get({
        projectId: projUuid, schematicName, pageName, primitiveId: c.primitiveId });
    } catch (e) { continue; }
    const v = (g && g.ok && g.value) ? g.value : null;
    if (!v || !Array.isArray(v.pins)) continue;
    const rot = Number(v.rotation) || 0;
    for (const p of v.pins) {
      let side = String(p.side || 'left');
      if (rot === 90) side = ROT90[side] || side;
      posOf.set(des + '#' + String(p.pinNumber), { x: p.x, y: p.y, side, rotation: rot });
    }
  }
  log('pinPositions', posOf.size);

  // 3) 给未连接脚挂 NC 标志
  let made = 0, failed = 0, noPos = 0;
  const STUB = 20;
  for (const ep of emptyPins) {
    const pp = posOf.get(ep.des + '#' + ep.pin);
    if (!pp) { noPos++; continue; }
    let ex = pp.x, ey = pp.y;
    if (pp.side === 'left') ex = pp.x - STUB;
    else if (pp.side === 'right') ex = pp.x + STUB;
    else if (pp.side === 'top') ey = pp.y + STUB;
    else ey = pp.y - STUB;
    try {
      // 【网名必须每脚唯一】实测 2026-12-01：39 个 NC 脚共用一个 `NC` 网名时，
      // EDA 把它当**全局网**，全连到一起 ⇒ CHECKFLOATPIN 2→0（悬空消失）
      // 但 GLOBALNETSHORTED 0→2、FLAGTONET 0→4。
      // 改成 `NC_<des>_<pin>` 每脚独立，才既消悬空又不并网。
      const ncNet = 'NC_' + ep.des + '_' + ep.pin;
      await eda.sch_SourcePrimitiveWire.add({
        projectId: projUuid, schematicName, pageName,
        line: [pp.x, pp.y, ex, ey], net: ncNet });
      const rotFlag = (pp.side === 'left') ? 90 : (pp.side === 'right') ? 270 : 0;
      const r2 = await eda.sch_SourcePrimitiveComponent.addNetFlag({
        projectId: projUuid, schematicName, pageName,
        type: 'Power', net: ncNet, x: ex, y: ey, rotation: rotFlag });
      if (r2 && r2.ok) made++; else failed++;
    } catch (e) { failed++; }
  }
  log('ncFlags', { made, failed, noPos });

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(4000);
  log('drcAfter', await drcOf());
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
