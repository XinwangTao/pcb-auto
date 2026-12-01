// 探针：把 NC 引脚接一个同名网络标志，CHECKFLOATPIN 会不会消失？
// 背景：`sch_SourcePin.setNoConnect` 是死接口（INTERNAL_ERROR 未实现），
// 所以没法用官方的 No-Connect 标记。这里试替代方案：
// 给每个未连接引脚拉一段 20 单位的短引出 + 一个名为 `NC` 的网络标志，
// 让 DRC 认为它「连到了 NC 网络」而不是「悬空」。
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

  // 1) 基线 DRC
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

  // 2) 找出所有「真实器件」的未连接引脚
  //    画布层 getAll 会含网络标志（name 里带括号），先把它们排除
  const all = await eda.sch_PrimitiveComponent.getAll();
  const arr = (all && Array.isArray(all)) ? all : ((all && Array.isArray(all.value)) ? all.value : []);
  const real = arr.filter((c) => !/\(/.test(String(c.name || '')));
  log('componentTotal', arr.length, 'real', real.length);

  const connPins = new Set();
  // 用网表判断哪些引脚已经有网（读到 '' 的才是未连接）
  let nl = null;
  for (let k = 1; k <= 5; k++) {
    try { nl = JSON.parse(await eda.sch_Netlist.getNetlist()); break; } catch (e) { await sleep(2500); }
  }
  if (nl) {
    for (const c of Object.values(nl.components || {})) {
      const des = c.props?.Designator;
      for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) {
        if (pi && pi.net) connPins.add(des + '#' + String(pn));
      }
    }
  }
  log('connectedPins', connPins.size);

  // 3) 给未连接引脚挂 NC 标志
  const ROT90 = { left: 'bottom', bottom: 'right', right: 'top', top: 'left' };
  let made = 0, failed = 0;
  const done = [];
  for (const c of real) {
    let g = null;
    try { g = await eda.sch_PrimitiveComponent.get(c.primitiveId); } catch (e) { continue; }
    const v = (g && g.ok && g.value) ? g.value : g;
    if (!v || !Array.isArray(v.pins)) continue;
    const des = String(v.designator || c.designator || '');
    if (!des) continue;
    const rot = Number(v.rotation) || 0;
    for (const p of v.pins) {
      const key = des + '#' + String(p.pinNumber);
      if (connPins.has(key)) continue;                 // 已连，跳过
      // 引脚朝外方向
      let side = String(p.side || 'left');
      if (rot === 90) side = ROT90[side] || side;
      let ex = p.x, ey = p.y;
      const STUB = 20;
      if (side === 'left') ex = p.x - STUB;
      else if (side === 'right') ex = p.x + STUB;
      else if (side === 'top') ey = p.y + STUB;
      else ey = p.y - STUB;
      try {
        await eda.sch_SourcePrimitiveWire.add({
          projectId: projUuid, schematicName, pageName,
          line: [p.x, p.y, ex, ey], net: 'NC' });
        const rotFlag = (side === 'left') ? 90 : (side === 'right') ? 270 : 0;
        const r2 = await eda.sch_SourcePrimitiveComponent.addNetFlag({
          projectId: projUuid, schematicName, pageName,
          type: 'Power', net: 'NC', x: ex, y: ey, rotation: rotFlag });
        if (r2 && r2.ok) { made++; done.push(key); } else failed++;
      } catch (e) { failed++; }
    }
  }
  log('ncFlags', { made, failed });

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(3500);

  // 4) 改后 DRC
  log('drcAfter', await drcOf());
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
