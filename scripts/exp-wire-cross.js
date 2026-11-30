// 关键实验：立创EDA 里「两条导线十字交叉（无结点）」到底连不连？
// 这决定布线器能不能允许交叉 —— 允许的话导线覆盖率能从 35% 提到 90%+。
// 做法：4 个电阻摆成十字，两条导线交叉，读网表看是否被并成一个网。
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

let projUuid = null;
try {
  projUuid = await eda.dmt_Project.createProject(
    'XING_CROSS_PROBE', null, null, null, '交叉导线连通性实验');
  log('project', { projUuid });
  await sleep(2000);
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2000);
  await eda.dmt_Project.waitForReady(projUuid, 90000);

  const boards = await eda.dmt_Board.getAllBoardsInfo();
  const b = boards[0];
  const schematicName = b.schematic.name;
  const pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;
  log('board', { schematicName, pageName });

  const dev = (await eda.lib_Device.getByLcscIds(['C25804']))[0];   // 10k 0402 电阻
  const comps = [];
  // 摆成十字：R1/R2 在水平线上，R3/R4 在竖直线上
  const spots = [[100, 400], [600, 400], [350, 600], [350, 200]];
  for (let i = 0; i < 4; i++) {
    const r = await eda.sch_SourcePrimitiveComponent.add({
      projectId: projUuid, schematicName, pageName,
      libraryUuid: dev.libraryUuid, name: dev.name,
      x: spots[i][0], y: spots[i][1],
    });
    if (!r?.ok) { log('addFail', r); continue; }
    const g = await eda.sch_SourcePrimitiveComponent.get({
      projectId: projUuid, schematicName, pageName, primitiveId: r.value.primitiveId });
    comps.push({ des: r.value.designator, primitiveId: r.value.primitiveId,
      pins: (g.value.pins || []).map(p => ({ n: String(p.pinNumber), x: p.x, y: p.y })) });
  }
  log('comps', comps.map(c => ({ des: c.des, pins: c.pins.map(p => `${p.n}@(${p.x},${p.y})`) })));
  if (comps.length < 4) { log('NOT_ENOUGH', comps.length); throw new Error('place fail'); }

  const wire = async (net, p1, p2) => {
    const r = await eda.sch_SourcePrimitiveWire.add({
      projectId: projUuid, schematicName, pageName,
      line: [p1.x, p1.y, p2.x, p2.y], net });
    return !!(r && r.ok);
  };

  // 网 NET_H：R1.pin1 —— R2.pin1（一条水平直线，横跨整个宽度）
  const a1 = comps[0].pins[0], a2 = comps[1].pins[0];
  // 网 NET_V：R3.pin1 —— R4.pin1（一条竖直直线，x 落在水平线的中间）
  const b1 = comps[2].pins[0], b2 = comps[3].pins[0];
  const okH = await wire('NET_H', a1, a2);
  const okV = await wire('NET_V', b1, b2);
  log('wires', {
    okH, okV, a1, a2, b1, b2,
    // 交叉点：竖线的 x 必须在水平线的 x 区间内、水平线的 y 必须在竖线的 y 区间内
    crossX: b1.x, crossY: a1.y,
    reallyCross: b1.x > Math.min(a1.x, a2.x) && b1.x < Math.max(a1.x, a2.x)
      && a1.y > Math.min(b1.y, b2.y) && a1.y < Math.max(b1.y, b2.y),
  });

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(2500);
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(2500);

  let netlist = null;
  for (let k = 1; k <= 5; k++) {
    try { netlist = JSON.parse(await eda.sch_Netlist.getNetlist()); break; }
    catch (e) { log('netlistRetry', { k, m: String(e && e.message).slice(0, 100) }); await sleep(2500); }
  }
  if (!netlist) throw new Error('no netlist');
  const rows = [];
  for (const c of Object.values(netlist.components || {})) {
    const pins = {};
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) pins[pn] = pi.net || '';
    rows.push({ des: c.props?.Designator, pins });
  }
  log('netlist', rows);
  // 判定：NET_H 的成员里有没有混进 R3/R4
  const h = rows.filter(r => Object.values(r.pins).includes('NET_H')).map(r => r.des);
  const v = rows.filter(r => Object.values(r.pins).includes('NET_V')).map(r => r.des);
  log('VERDICT', {
    NET_H: h, NET_V: v,
    crossed: h.some(d => v.includes(d)),
    note: h.some(d => v.includes(d))
      ? '交叉**会**连通 —— 布线器必须禁止交叉'
      : '交叉**不**连通 —— 可以放开交叉，覆盖率能大幅提高',
  });
  return { ok: true, verdict: h.some(d => v.includes(d)), L };
} catch (e) {
  log('FATAL', { m: String(e && e.message).slice(0, 300) });
  return { ok: false, L };
} finally {
  try { if (projUuid) await eda.dmt_Project.closeProject(projUuid); } catch (e) { /* 关不掉不阻断 */ }
}
