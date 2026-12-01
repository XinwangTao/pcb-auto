// 决定性实验：两个**不同网**的网络标志，锚点相距多远才会并网？
// 三种可能，各自对应完全不同的修法：
//   1) 看锚点距离         → 精确算锚点最小间距即可
//   2) 看图形 bbox 重叠   → 要解释「全语料 512 对重叠但 A4 不并网」
//   3) 看 flag 自己的引脚 → 按器件 pin 位置算
// 做法：4 对电阻，每对的两个 pin1 各挂不同名的网络标志，锚点间距 10/25/40/60，
// 读网表看哪几对的两个网被合并。
//
// 【两个必须踩对的地方（第一版都踩了）】
//   a) 光放 flag 不接线 ⇒ 网表里该脚是空的。必须先 wire(pin → 锚点) 再放 flag。
//   b) 工程名不能重复 ⇒ 同名 createProject 返回空，projUuid=null，之后全部 PARAM_REQUIRED。
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

let projUuid = null;
try {
  const pname = 'FLAG_GAP_' + Date.now().toString(36);
  projUuid = await eda.dmt_Project.createProject(pname, null, null, null, '网络标志并网距离实验');
  log('create', { pname, projUuid });
  if (!projUuid || typeof projUuid !== 'string') { log('NO_PROJECT'); return { ok: false, L }; }
  await sleep(2000);
  await eda.dmt_Project.openProject(projUuid);
  await sleep(2000);
  await eda.dmt_Project.waitForReady(projUuid, 120000);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const b = boards[0];
  if (!b) { log('NO_BOARD'); return { ok: false, L }; }
  const schematicName = b.schematic.name, pageName = b.schematic.page[0].name;
  const pageUuid = b.schematic.page[0].uuid;
  log('board', { schematicName, pageName, pageUuid });

  const dev = (await eda.lib_Device.getByLcscIds(['C25804']))[0];
  // 锚点间距 = x2 - x1（电阻横放：pin1 在 x-20，flag 锚点在 pin1 左侧 20 = x-40）
  //
  // 【几何硬限制，第一版没算】两个电阻相距 d 时，R_a.pin2 = x1+20、R_b.pin1 = x2-20，
  // 两者间距 = d - 40。所以 d ≤ 40 时**相邻引脚就已经重合**，测的根本不是标志距离。
  // 第一次跑的 gap10/gap25（d=10/25）恰好是碰巧不重合的，那两档是有效数据；
  // gap40/gap60 无效（R6/R8 的 pin1 直接被 R5/R7 的 pin2 短接到 GND）。
  // 所以这里把档位全部放到 d ≥ 50，覆盖「引脚明显分离」的区间。
  const PAIRS = [
    { tag: 'gap50', x1: 200, x2: 250 },
    { tag: 'gap70', x1: 450, x2: 520 },
    { tag: 'gap100', x1: 700, x2: 800 },
  ];
  const comps = [];
  for (const pr of PAIRS) {
    for (const kk of [1, 2]) {
      const xx = kk === 1 ? pr.x1 : pr.x2;
      const r = await eda.sch_SourcePrimitiveComponent.add({
        projectId: projUuid, schematicName, pageName,
        libraryUuid: dev.libraryUuid, name: dev.name, x: xx, y: 400,
      });
      if (!r || !r.ok) { log('addFail', { tag: pr.tag, kk, err: r && r.error }); continue; }
      const g = await eda.sch_SourcePrimitiveComponent.get({
        projectId: projUuid, schematicName, pageName, primitiveId: r.value.primitiveId });
      const pins = (g && g.ok && g.value && g.value.pins) || [];
      comps.push({ tag: pr.tag, kk, des: r.value.designator,
        pins: pins.map(p => ({ n: String(p.pinNumber), x: p.x, y: p.y })) });
    }
  }
  log('placed', comps.length);

  for (const c of comps) {
    const p1 = c.pins.find(p => p.n === '1');
    const p2 = c.pins.find(p => p.n === '2');
    if (p1) {
      const net = 'NET_' + c.tag + '_' + c.kk;
      try {
        await eda.sch_SourcePrimitiveWire.add({
          projectId: projUuid, schematicName, pageName,
          line: [p1.x, p1.y, p1.x - 20, p1.y], net });
      } catch (e) { log('wire1Err', { net, m: String(e && e.message).slice(0, 80) }); }
      try {
        const r = await eda.sch_SourcePrimitiveComponent.addNetFlag({
          projectId: projUuid, schematicName, pageName,
          type: 'Power', net, x: p1.x - 20, y: p1.y, rotation: 90,
        });
        if (!r || !r.ok) log('flag1Fail', { net, err: r && r.error });
      } catch (e) { log('flag1Err', { net, m: String(e && e.message).slice(0, 80) }); }
    }
    if (p2) {
      try {
        await eda.sch_SourcePrimitiveWire.add({
          projectId: projUuid, schematicName, pageName,
          line: [p2.x, p2.y, p2.x + 20, p2.y], net: 'GND' });
        await eda.sch_SourcePrimitiveComponent.addNetFlag({
          projectId: projUuid, schematicName, pageName,
          type: 'Ground', net: 'GND', x: p2.x + 20, y: p2.y, rotation: 270,
        });
      } catch (e) { log('pin2Err', { m: String(e && e.message).slice(0, 80) }); }
    }
  }

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(3000);
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(3000);

  let nl = null;
  for (let k = 1; k <= 6; k++) {
    try { nl = JSON.parse(await eda.sch_Netlist.getNetlist()); break; }
    catch (e) { await sleep(2500); }
  }
  if (!nl) { log('NO_NETLIST'); return { ok: false, L }; }
  const rows = [];
  for (const c of Object.values(nl.components || {})) {
    const pins = {};
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) pins[pn] = pi.net || '';
    rows.push({ des: c.props?.Designator, pins });
  }
  log('netlist', rows);

  const VERDICT = [];
  for (const pr of PAIRS) {
    const a = 'NET_' + pr.tag + '_1', bb = 'NET_' + pr.tag + '_2';
    const owners = (net) => rows.filter(r => Object.values(r.pins).includes(net)).map(r => r.des);
    const oa = owners(a), ob = owners(bb);
    const merged = oa.length > 0 && ob.length > 0 && oa.some(d => ob.includes(d));
    VERDICT.push({ tag: pr.tag, gap: Math.abs(pr.x2 - pr.x1), a: oa, b: ob, MERGED: merged });
  }
  log('VERDICT', VERDICT);
  log('结论', VERDICT.map(v => v.gap + ':' + (v.MERGED ? '并网' : '独立')).join(' '));
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
} finally {
  try { if (projUuid) await eda.dmt_Project.closeProject(projUuid); } catch (e) { /* 关不掉不阻断 */ }
}
return { ok: true, L };
