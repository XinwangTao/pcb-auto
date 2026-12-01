// 决定性探针：从 FLAGTONET 违规里的 primitiveId 出发，查出这个 3V3 标志的坐标，
// 再看它周围有什么 —— 一次把 BOOT 被并进 3V3 的位置定下来。
// 上一轮拿到的证据形状（A3 工程实测）：
//   { type:'warn', rule:'FLAGTONET', primitives:[{ primitiveId:'f8ff310d22b1682c',
//     sheet:'cb2b9b30c7af209f', name:'3V3($1I80)' }] }
// 注意：违规项**没有坐标**字段，只有 primitiveId —— 所以要自己反查。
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

  // 1) 跑 DRC 拿到违规的 primitiveId
  let raw = null;
  for (let k = 1; k <= 4; k++) {
    try { raw = await eda.sch_Drc.check(true, false, true); break; }
    catch (e) { await sleep(2500); }
  }
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.value)) ? raw.value : [];
  const flagIds = [];
  for (const v of list) {
    if (!/FLAGTONET/i.test(String(v && v.rule))) continue;
    for (const pr of (v.primitives || [])) {
      if (pr.primitiveId) flagIds.push({ id: pr.primitiveId, name: pr.name });
    }
  }
  log('flagIds', flagIds);

  // 2) 反查这些标志的坐标
  const flagPos = [];
  for (const f of flagIds) {
    try {
      const g = await eda.sch_PrimitiveComponent.get(f.id);
      const vv = (g && g.ok && g.value) ? g.value : g;
      flagPos.push({ ...f, x: vv && vv.x, y: vv && vv.y, rotation: vv && vv.rotation,
        keys: vv ? Object.keys(vv) : [] });
    } catch (e) { flagPos.push({ ...f, err: String(e && e.message).slice(0, 120) }); }
  }
  log('flagPos', flagPos);

  // 3) 列出所有器件的引脚坐标（含 component 的 x/y），找 BOOT / 3V3 相关的
  const all = await eda.sch_PrimitiveComponent.getAll();
  const arr = (all && Array.isArray(all)) ? all : ((all && Array.isArray(all.value)) ? all.value : []);
  log('compTotal', arr.length);
  // 只看带引脚的真器件（网络标志也是 component，但 name 里带括号）
  const near = [];
  for (const fp of flagPos) {
    if (!Number.isFinite(fp.x) || !Number.isFinite(fp.y)) continue;
    for (const c of arr) {
      if (c.primitiveId === fp.id) continue;
      const nm = String(c.name || c.deviceName || '');
      if (!/\(/.test(nm)) {
        // 真器件：列出它的引脚（需要 get）
        try {
          const g = await eda.sch_PrimitiveComponent.get(c.primitiveId);
          const vv = (g && g.ok && g.value) ? g.value : null;
          const pins = (vv && vv.pins) || [];
          for (const p of pins) {
            const dx = Math.abs((p.x || 0) - fp.x), dy = Math.abs((p.y || 0) - fp.y);
            if (dx + dy <= 120) {
              near.push({ flag: fp.name, flagAt: [Math.round(fp.x), Math.round(fp.y)],
                des: c.designator || nm, pin: String(p.pinNumber),
                pinAt: [Math.round(p.x), Math.round(p.y)], dist: Math.round(dx + dy) });
            }
          }
        } catch (e) { /* 单个器件读不到不阻断 */ }
      }
    }
  }
  near.sort((u, v) => u.dist - v.dist);
  log('nearPins', near.slice(0, 20));
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
