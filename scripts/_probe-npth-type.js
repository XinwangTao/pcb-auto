// 那两个 0.6mm NPTH 定位柱在 EDA 里是什么图元？
//
// 已知：Drill_NPTH_Through.DRL 有 2 个 T01 (0.6mm) 圆孔，位置 (531.2,-270.5)/(302.8,-270.5)
//       但 pipeline 的 NPTH 普查（只遍历 pcb_PrimitivePad）报 npthCount=0
//       ⇒ 它们不是 Pad 上的孔，是别的图元。
//
// 判据：在各类图元里按 bbox 中心找 (531,-270)/(303,-270)。
const out = [];
const log = (k, v) => { out.push({ k, v }); };

const TARGETS = [[531, -270], [303, -270]];
const TOL = 8;

// 列出所有可能承载「无铜孔」的 API
const APIS = [
  ['pad', 'pcb_PrimitivePad'],
  ['via', 'pcb_PrimitiveVia'],
  ['hole', 'pcb_PrimitiveHole'],
  ['drill', 'pcb_PrimitiveDrill'],
  ['region', 'pcb_PrimitiveRegion'],
  ['fill', 'pcb_PrimitiveFill'],
  ['pour', 'pcb_PrimitivePour'],
  ['polyline', 'pcb_PrimitivePolyline'],
  ['component', 'pcb_PrimitiveComponent'],
];

const R = { available: {}, hits: [], scan: {} };

for (const [tag, apiName] of APIS) {
  const api = eda[apiName];
  R.available[tag] = {
    exists: !!api,
    hasGetAll: !!(api && typeof api.getAllPrimitiveId === 'function'),
    hasGet: !!(api && typeof api.get === 'function'),
  };
}

// 逐个类型扫 bbox，找目标位置
for (const [tag, apiName] of APIS) {
  const api = eda[apiName];
  if (!api || typeof api.getAllPrimitiveId !== 'function') continue;
  let ids = [];
  try { ids = (await api.getAllPrimitiveId()) || []; } catch (e) {
    R.scan[tag] = 'getAllPrimitiveId 抛错: ' + String(e && e.message).slice(0, 60);
    continue;
  }
  R.scan[tag] = { count: ids.length };
  // pad/via/component 数量可能很大，全扫 bbox 也可以（几百个 × 一次调用）
  if (ids.length > 400) { R.scan[tag].skipped = 'tooMany'; continue; }

  for (const id of ids) {
    try {
      const bb = await eda.pcb_Primitive?.getPrimitivesBBox?.([String(id)]);
      if (!bb) continue;
      const cx = (Number(bb.minX) + Number(bb.maxX)) / 2;
      const cy = (Number(bb.minY) + Number(bb.maxY)) / 2;
      for (const [tx, ty] of TARGETS) {
        if (Math.hypot(cx - tx, cy - ty) <= TOL) {
          R.hits.push({
            type: tag, id: String(id),
            center: [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100],
            box: [bb.minX, bb.minY, bb.maxX, bb.maxY].map((v) => Math.round(Number(v) * 100) / 100),
            wh: [Math.round((bb.maxX - bb.minX) * 100) / 100, Math.round((bb.maxY - bb.minY) * 100) / 100],
            target: [tx, ty],
          });
          // 若是 pad，把 hole / metallization 读出来
          if (tag === 'pad') {
            try {
              const pd = await eda.pcb_PrimitivePad.get(id);
              R.hits[R.hits.length - 1].pad = {
                hole: pd.getState_Hole?.(),
                met: pd.getState_Metallization?.(),
                num: pd.getState_PadNumber?.(),
                net: pd.getState_Net?.(),
                layer: pd.getState_Layer?.(),
              };
            } catch (e) { /* ignore */ }
          }
        }
      }
    } catch (e) { /* 单个失败跳过 */ }
  }
}

log('available', R.available);
log('scan', R.scan);
log('hits', R.hits);

// 若 pad 里找不到，列出所有 metallization=false 的 pad（对比用）
try {
  const ids = (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || [];
  const np = [];
  for (const id of ids) {
    try {
      const pd = await eda.pcb_PrimitivePad.get(id);
      let met = null;
      try { met = pd.getState_Metallization?.(); } catch (e) { met = 'ERR'; }
      if (met === false) {
        np.push({
          id: String(id), num: pd.getState_PadNumber?.(),
          at: [Math.round(Number(pd.getState_X?.()) || 0), Math.round(Number(pd.getState_Y?.()) || 0)],
          hole: pd.getState_Hole?.(),
        });
      }
    } catch (e) { /* ignore */ }
  }
  log('metallizationFalsePads', np);
  log('padTotal', ids.length);
} catch (e) {
  log('metallizationFalsePadsErr', String(e && e.message).slice(0, 80));
}

return out;
