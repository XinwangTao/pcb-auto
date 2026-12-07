// _probe-labels.js —— 数一数原理图上到底有多少个「网络标签」图元，以及它们的 (net,x,y,rotation)。
// 为什么需要：PDF 里同一个网名在**同一位置**出现两次（一次横排一次竖排，见 DIAG/EXP35），
// 说明同一个引脚被画了两个标签。代码里只有一个建标签的循环，所以要么 flags 列表里有重复
// 引脚，要么 addNetLabel 之外还有别的路径在画。只能问 EDA 要真数据。
//
// 只读，不改任何东西。

const A = __CLI__.args || {};
const PROJECT = A.projectUuid;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  if (!PROJECT) return { ok: false, why: '缺 projectUuid' };
  await eda.dmt_Project.openProject(PROJECT);
  await sleep(2500);
  try { await eda.dmt_Project.waitForReady(PROJECT, 90000); } catch (e) { /* 尽力 */ }

  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const board = boards.find((b) => b.schematic && b.schematic.page && b.schematic.page.length);
  if (!board) return { ok: false, why: '找不到带原理图页的板' };
  const pageUuid = board.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(2000);

  // 属性图元里含网络标签；先把全部属性读出来，按 key 分组看有哪些类别
  let attrs = [];
  for (let k = 1; k <= 5; k++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs = []; }
    if ((attrs || []).length) break;
    await sleep(1500);
  }
  const keys = {};
  for (const a of (attrs || [])) {
    const k = String(a.key);
    keys[k] = (keys[k] || 0) + 1;
  }

  // 网络标签在源数据层是 sch_SourcePrimitiveAttribute.addNetLabel 建的，
  // 试着用 getNetLabel / getAllNetLabel 之类读回；接口名不确定，逐个试。
  const api = {};
  for (const name of ['getNetLabel', 'getAllNetLabel', 'getAllNetLabels', 'getNetLabels', 'getAll']) {
    api[name] = typeof eda.sch_SourcePrimitiveAttribute[name] === 'function';
  }

  // 更可靠的路：读网表 + 读所有「网标」属性图元的位置，按 (net) 分组数个数
  let netlist = null;
  try { netlist = await eda.sch_Netlist.getNetlist(); } catch (e) { /* 可能没有这个类 */ }

  let wireCount = null;
  try {
    const ws = await eda.sch_SourcePrimitiveWire.getAll({ projectId: PROJECT });
    wireCount = Array.isArray(ws) ? ws.length : (ws && ws.value ? ws.value.length : null);
  } catch (e) { wireCount = 'err:' + String((e && e.message) || e).slice(0, 60); }

  return {
    ok: true,
    attrKeys: keys,
    attrTotal: (attrs || []).length,
    labelApiAvailable: api,
    wireCount,
    netlistShape: netlist ? Object.keys(netlist).slice(0, 12) : null,
    attrSample: (attrs || []).slice(0, 6).map((a) => ({ k: a.key, v: String(a.value).slice(0, 20), vis: a.valueVisible })),
  };
} catch (e) {
  return { ok: false, fatal: String((e && e.message) || e).slice(0, 400) };
}
