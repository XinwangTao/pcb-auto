// 探测 track 对象的真实方法名 —— 不猜，列出来。
const A = __CLI__.args || {};
const uuid = A.projectUuid || null;
const id = A.objId || null;
if (!uuid || !id) return { error: 'need projectUuid + objId' };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

const out = { id, tried: {} };

// 先看 pcb_PrimitiveLine / pcb_PrimitiveTrack 存在吗
out.api = {
  hasLine: typeof eda.pcb_PrimitiveLine !== 'undefined',
  hasTrack: typeof eda.pcb_PrimitiveTrack !== 'undefined',
  lineMethods: [],
  trackMethods: [],
};
for (const k of ['pcb_PrimitiveLine', 'pcb_PrimitiveTrack']) {
  const o = eda[k];
  if (!o) continue;
  const names = [];
  for (const n in o) if (typeof o[n] === 'function') names.push(n);
  out.api[k === 'pcb_PrimitiveLine' ? 'lineMethods' : 'trackMethods'] = names.slice(0, 60);
}

// 拿到对象后列出它的所有 getState_* / get* 方法
for (const cand of ['pcb_PrimitiveLine', 'pcb_PrimitiveTrack', 'pcb_Primitive']) {
  if (!eda[cand]) continue;
  let obj = null;
  try { obj = await eda[cand].get(String(id)); } catch (e) {
    out.tried[cand] = 'get 失败: ' + String(e && e.message).slice(0, 60);
    continue;
  }
  if (!obj) { out.tried[cand] = 'get 返回 null'; continue; }
  const ms = [];
  for (const n in obj) if (typeof obj[n] === 'function' && /^get/.test(n)) ms.push(n);
  out.tried[cand] = { gotObj: true, getMethods: ms.slice(0, 40) };
  // 试几个常见的
  const sample = {};
  for (const n of ms.slice(0, 40)) {
    try { sample[n] = obj[n](); } catch (e) { sample[n] = 'ERR'; }
  }
  out.tried[cand].sample = sample;
  break;
}

return out;
