// 查清那个 24x25 mil 的「Slot Region」到底是什么。
//
// 已知（003234 日志）：
//   o2 = "8fa8b567842e0372e55"/"8fa8b567842e0372e56"（DRC 报的 Slot Region 对象）
//   obBBox = [519,-283,543,-258] / [291,-283,315,-258]  => 24 x 25 mil
//   geoUnparsedSrc: owner=region, got=true, hasCplx/hasPoly/hasDisc 全 undefined, pts=0
//
// 要回答：
//   ① 这个 id 在 pcb_PrimitiveRegion 里存在吗？读回什么？
//   ② 它是不是 ANT_KEEPOUT（box [994,-1375,1702,-1151]）？不是同一处。
//   ③ 板上所有 Region 的 bbox 清单 —— 谁在 (531,-270) / (303,-270)？
//   ④ 这个 id 在别的图元类型里存在吗（pad/line/via/fill/pour）？
const out = [];
const log = (k, v) => { out.push({ k, v }); };

const R = { targets: ['8fa8b567842e0372e55', '8fa8b567842e0372e56'], found: {} };

// ── ① 所有 Region 的 bbox ──────────────────────────────
try {
  const ids = (await eda.pcb_PrimitiveRegion.getAllPrimitiveId()) || [];
  R.regionCount = ids.length;
  R.regions = [];
  for (const id of ids) {
    const rec = { id: String(id) };
    try {
      const r = await eda.pcb_PrimitiveRegion.get(id);
      if (r) {
        rec.hasGet = true;
        try { rec.ruleType = r.getState_RuleType?.(); } catch (e) { rec.ruleTypeErr = String(e).slice(0, 40); }
        try { rec.layer = r.getState_Layer?.(); } catch (e) { rec.layerErr = String(e).slice(0, 40); }
        try { rec.name = r.getState_Name?.(); } catch (e) { /* 可能没有 */ }
      } else { rec.getNull = true; }
    } catch (e) { rec.getErr = String(e && e.message).slice(0, 80); }
    try {
      const bb = await eda.pcb_Primitive?.getPrimitivesBBox?.([String(id)]);
      if (bb) {
        rec.box = [bb.minX, bb.minY, bb.maxX, bb.maxY].map((v) => Math.round(Number(v) * 100) / 100);
        rec.wh = [Math.round((bb.maxX - bb.minX) * 100) / 100, Math.round((bb.maxY - bb.minY) * 100) / 100];
      }
    } catch (e) { rec.bboxErr = String(e && e.message).slice(0, 60); }
    R.regions.push(rec);
  }
} catch (e) { R.regionErr = String(e && e.message).slice(0, 120); }
log('regions', R.regions);

// ── ② 目标 id 在各类型里是否存在 ─────────────────────────
const TYPES = [
  ['region', () => eda.pcb_PrimitiveRegion],
  ['pad', () => eda.pcb_PrimitivePad],
  ['line', () => eda.pcb_PrimitiveLine],
  ['via', () => eda.pcb_PrimitiveVia],
  ['fill', () => eda.pcb_PrimitiveFill],
  ['pour', () => eda.pcb_PrimitivePour],
  ['component', () => eda.pcb_PrimitiveComponent],
  ['polyline', () => eda.pcb_PrimitivePolyline],
];
for (const tid of R.targets) {
  R.found[tid] = {};
  for (const [name, getter] of TYPES) {
    try {
      const api = getter();
      if (!api || typeof api.get !== 'function') { R.found[tid][name] = 'noApi'; continue; }
      const obj = await api.get(tid);
      R.found[tid][name] = obj ? 'FOUND' : 'null';
      if (obj && name === 'region') {
        try {
          const bb = await eda.pcb_Primitive?.getPrimitivesBBox?.([tid]);
          R.found[tid].regionBox = bb ? [bb.minX, bb.minY, bb.maxX, bb.maxY].map((v) => Math.round(Number(v) * 100) / 100) : null;
        } catch (e) { R.found[tid].regionBoxErr = String(e).slice(0, 50); }
      }
    } catch (e) {
      R.found[tid][name] = 'ERR:' + String(e && e.message).slice(0, 40);
    }
  }
}
log('targetLookup', R.found);

// ── ③ 板上所有图元的 bbox，找谁的 bbox 是 24x25 且中心在 (531,-270)/(303,-270) ──
const TARGET_CENTERS = [[531, -270.5], [303, -270.5]];
R.nearby = [];
for (const [name, getter] of TYPES) {
  try {
    const api = getter();
    if (!api || typeof api.getAllPrimitiveId !== 'function') continue;
    const ids = (await api.getAllPrimitiveId()) || [];
    if (!ids.length) continue;
    // 逐个取 bbox 太慢；抽样：只对 region/fill/pour 全查
    if (!['region', 'fill', 'pour', 'polyline'].includes(name)) continue;
    for (const id of ids) {
      try {
        const bb = await eda.pcb_Primitive?.getPrimitivesBBox?.([String(id)]);
        if (!bb) continue;
        const cx = (Number(bb.minX) + Number(bb.maxX)) / 2;
        const cy = (Number(bb.minY) + Number(bb.maxY)) / 2;
        for (const [tx, ty] of TARGET_CENTERS) {
          if (Math.hypot(cx - tx, cy - ty) < 6) {
            R.nearby.push({
              type: name, id: String(id),
              box: [bb.minX, bb.minY, bb.maxX, bb.maxY].map((v) => Math.round(Number(v) * 100) / 100),
              center: [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100],
              wh: [Math.round((bb.maxX - bb.minX) * 100) / 100, Math.round(bb.maxY - bb.minY) * 100 / 100],
            });
          }
        }
      } catch (e) { /* 单个对象读不到就跳过 */ }
    }
  } catch (e) { /* 类型不可用 */ }
}
log('nearby', R.nearby);

return out;
