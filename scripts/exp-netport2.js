// 探针 v3：画布层 createNetPort 的正确调用方式（**位置参数**，不是对象）
// 签名（doc api 查到）：
//   createNetPort(direction: 'IN'|'OUT'|'BI', net, x, y, rotation?, mirror?)
//   createNetFlag(identification: 'Power'|'Ground'|..., net, x, y, rotation?, mirror?)
// 前一轮三个都报「数据不符合规范」，就是因为传了对象。
// 这一轮先验证「调用成功且有图元」，再看对 CHECKFLOATPIN 的影响。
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

  // 取第一个未连接脚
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
      if (emptyPins.find((e) => e.des === des && e.pin === String(p.pinNumber))) {
        target = { des, pin: String(p.pinNumber), x: p.x, y: p.y, side: String(p.side || 'left') };
        break;
      }
    }
  }
  log('target', target);
  if (!target) { log('NO_TARGET'); return { ok: true, L }; }

  // 位置参数调用
  const tries = [];
  try {
    // 【必须先拉短引出】v3 把端口直接放在引脚坐标上：网表里 `pin.net` 变成
    // `NC_U1_10` 了，但 CHECKFLOATPIN 仍在（2）、还多 1 条 SHOWDANDLING ——
    // 说明端口建成了却没**连上**引脚。这一版先拉 20 单位引出，端口放末端。
    const STUB = 20;
    let ex = target.x, ey = target.y;
    if (target.side === 'left') ex = target.x - STUB;
    else if (target.side === 'right') ex = target.x + STUB;
    else if (target.side === 'top') ey = target.y + STUB;
    else ey = target.y - STUB;
    const ncNet = 'NC_' + target.des + '_' + target.pin;
    await eda.sch_SourcePrimitiveWire.add({
      projectId: projUuid, schematicName, pageName,
      line: [target.x, target.y, ex, ey], net: ncNet,
    });
    const port = await eda.sch_PrimitiveComponent.createNetPort('BI', ncNet, ex, ey, 0, false);
    tries.push({ api: 'wire+createNetPort', ok: !!port,
      id: port && port.getState_PrimitiveId ? port.getState_PrimitiveId() : null,
      net: port && port.getState_Net ? port.getState_Net() : null });
  } catch (e) { tries.push({ api: 'wire+createNetPort', thrown: String(e && e.message).slice(0, 160) }); }
  log('tries', tries);

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(3500);
  log('drcAfter', await drcOf());

  // 复测：这个脚现在的网表是什么
  let nl2 = null;
  for (let k = 1; k <= 5; k++) {
    try { nl2 = JSON.parse(await eda.sch_Netlist.getNetlist()); break; } catch (e) { await sleep(2500); }
  }
  if (nl2) {
    for (const c of Object.values(nl2.components || {})) {
      if (String(c.props?.Designator || '') !== target.des) continue;
      const pi = (c.pinInfoMap || {})[target.pin];
      log('pinNow', { des: target.des, pin: target.pin, net: pi && pi.net });
    }
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
