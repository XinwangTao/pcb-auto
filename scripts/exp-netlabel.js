// 探针：addNetLabel（网络标签）能不能用、参数什么形状
// 与 addNetFlag（电源符号）是两个不同 API：
//   电源符号 = 大箭头 + 网名，适合 GND/3V3 这类全局电源
//   网络标签 = 小字 + 细引线，适合信号网 —— 专业图里信号网全都用它
// 现在 85 个标志全是电源箭头，这是「看起来不像专业图」的一大来源。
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
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
  await sleep(2000);

  const base = { projectId: projUuid, schematicName, pageName };
  const shapes = [
    { ...base, net: 'PROBE_NL1', x: 300, y: 300 },
    { ...base, net: 'PROBE_NL2', x: 340, y: 300, rotation: 0 },
    { ...base, name: 'PROBE_NL3', x: 380, y: 300 },
    { ...base, text: 'PROBE_NL4', x: 420, y: 300 },
    { ...base, netName: 'PROBE_NL5', x: 460, y: 300 },
  ];
  for (let i = 0; i < shapes.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveAttribute.addNetLabel(shapes[i]);
      log('addNetLabel', { i, ok: r && r.ok, value: r && r.value, error: r && r.error });
    } catch (e) { log('addNetLabelErr', { i, m: String(e && e.message).slice(0, 200) }); }
  }

  await eda.sch_SourceDocument.waitForPersistReady(projUuid, 60000);
  await sleep(2500);

  // 读回：网表里有没有出现这些网名（说明标签真的建了网络）
  let netlist = null;
  for (let k = 1; k <= 4; k++) {
    try { netlist = JSON.parse(await eda.sch_Netlist.getNetlist()); break; }
    catch (e) { await sleep(1500); }
  }
  if (netlist) {
    const names = new Set();
    for (const c of Object.values(netlist.components || {})) {
      for (const pi of Object.values(c.pinInfoMap || {})) if (pi.net) names.add(pi.net);
    }
    log('netsWithProbe', [...names].filter(n => /PROBE_NL/.test(n)));
  } else {
    log('netlistNone', '读不到网表');
  }

  // 画布层：这些标签长什么样
  try {
    const attrs = await eda.sch_PrimitiveAttribute.getAll();
    log('netLabelAttrs', (attrs || []).filter(a => /PROBE_NL/.test(String(a.value || a.key || '')))
      .map(a => ({ key: a.key, val: a.value, x: a.x, y: a.y, vis: a.valueVisible, parent: a.parentPrimitiveId })).slice(0, 8));
  } catch (e) { log('attrErr', String(e && e.message).slice(0, 160)); }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
