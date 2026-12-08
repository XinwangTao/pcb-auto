// 关键问题：布线器用了几层？
//
// 若全板走线都在 layer 1，那「绕不开」就不是几何问题，是**布线器没有换层能力**。
// 换层（via + 底边走线）能绕开任何单层障碍 —— 这是 PCB 布线的基本手段。
//
// 判据：
//   · 全板走线按 layer 分组计数
//   · 过孔（Via）数量与位置：有过孔才可能换层
//   · 冲突区域附近有没有过孔可用
const A = __CLI__.args || {};
const uuid = A.projectUuid || null;
if (!uuid) return { error: 'no projectUuid' };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

// ── 走线按层统计 ──
const lineIds = await eda.pcb_PrimitiveLine.getAllPrimitiveId();
const lineList = Array.isArray(lineIds) ? lineIds : (lineIds && lineIds.data) || [];
const byLayer = new Map();
const byLayerNet = new Map();
let total = 0;
const conflictZone = [];   // x in [90,170], y in [-2480,-2420]

for (const id of lineList) {
  let l = null;
  try { l = await eda.pcb_PrimitiveLine.get(id); } catch (e) { continue; }
  if (!l) continue;
  let layer = null; let net = null;
  try { layer = l.getState_Layer?.() ?? null; } catch (e) { continue; }
  try { net = l.getState_Net?.() ?? null; } catch (e) { /* */ }
  total++;
  const k = String(layer);
  byLayer.set(k, (byLayer.get(k) || 0) + 1);
  const nk = `${k}|${String(net)}`;
  byLayerNet.set(nk, (byLayerNet.get(nk) || 0) + 1);

  // 冲突区内的走线
  let x1 = null, y1 = null, x2 = null, y2 = null;
  try {
    x1 = l.getState_StartX?.(); y1 = l.getState_StartY?.();
    x2 = l.getState_EndX?.(); y2 = l.getState_EndY?.();
  } catch (e) { /* */ }
  if ([x1, y1, x2, y2].every(Number.isFinite)) {
    const inZone = (x) => x >= 90 && x <= 170;
    const inZoneY = (y) => y >= -2480 && y <= -2420;
    if ((inZone(x1) && inZoneY(y1)) || (inZone(x2) && inZoneY(y2))) {
      conflictZone.push({ id: String(id), layer, net: String(net), x1, y1, x2, y2 });
    }
  }
}

// ── 过孔统计 ──
let viaTotal = 0;
const viasByLayerPair = new Map();
const viasInZone = [];
try {
  const viaIds = await eda.pcb_PrimitiveVia.getAllPrimitiveId();
  const viaList = Array.isArray(viaIds) ? viaIds : (viaIds && viaIds.data) || [];
  for (const id of viaList) {
    let v = null;
    try { v = await eda.pcb_PrimitiveVia.get(id); } catch (e) { continue; }
    if (!v) continue;
    viaTotal++;
    let x = null, y = null;
    try { x = v.getState_X?.(); y = v.getState_Y?.(); } catch (e) { /* */ }
    let net = null;
    try { net = v.getState_Net?.() ?? null; } catch (e) { /* */ }
    if (Number.isFinite(x) && Number.isFinite(y)
      && x >= 90 && x <= 170 && y >= -2480 && y <= -2420) {
      viasInZone.push({ id: String(id), x, y, net: String(net) });
    }
  }
} catch (e) {
  // PrimitiveVia 可能不存在
}

return {
  summary: {
    lines: total,
    layers: [...byLayer.keys()],
    layerCount: byLayer.size,
    vias: viaTotal,
    viasInConflictZone: viasInZone.length,
    linesInConflictZone: conflictZone.length,
  },
  byLayer: [...byLayer.entries()].sort((a, b) => b[1] - a[1]),
  byLayerNet: [...byLayerNet.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20),
  conflictZone: conflictZone.slice(0, 30),
  viasInZone: viasInZone.slice(0, 20),
};
