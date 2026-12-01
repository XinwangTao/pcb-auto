// 探针：把 sch_Drc 的违规项**完整字段**打出来（含坐标）
// 前几轮我只看了 rule 名（FLAGTONET），一直在猜成因。
// DRC 违规项通常带位置/涉及对象，那才是直接证据。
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
  if (!b) { log('NO_BOARD'); return { ok: false, L }; }
  const pageUuid = b.schematic.page[0].uuid;
  await eda.dmt_EditorControl.openDocument(pageUuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 120000);
  await sleep(3000);

  let raw = null;
  for (let k = 1; k <= 4; k++) {
    try { raw = await eda.sch_Drc.check(true, false, true); break; }
    catch (e) { log('drcRetry', { k, m: String(e && e.message).slice(0, 120) }); await sleep(2500); }
  }
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.value)) ? raw.value : [];
  log('total', list.length);
  // 先看一条的完整形状
  if (list.length) log('shape', Object.keys(list[0]));
  // FLAGTONET / GLOBALNETSHORTED 的完整内容
  const hit = list.filter(v => /FLAGTONET|SHORT|NETSHORT/i.test(String(v && (v.rule || v.type))));
  log('hits', hit.length);
  for (const v of hit.slice(0, 12)) {
    log('violation', v);
  }
  // 顺带把所有规则的计数打出来，便于看整体
  const byRule = {};
  for (const v of list) {
    const k2 = String((v && (v.rule || v.type)) || '?');
    byRule[k2] = (byRule[k2] || 0) + 1;
  }
  log('byRule', byRule);
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
