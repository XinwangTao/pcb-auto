// _probe-hole3.js —— 取候选安装孔元件的**封装几何**，看有没有钻孔（pad + hole）。
//
// 为什么必须看封装而不是看名字：
//   C9900010428 封装叫 `M2_Hole_SMT_4` —— 名字里有 SMT，而 SMT 通常意味着**没有钻孔**
//   （纯表贴焊盘/垫片）。如果真没钻孔，它就不是"螺丝穿过的孔"，只是"贴片垫片"。
//   C9900001974 是 PEM SMTSO 系列，确实是表贴螺纹垫片，同样可能无通孔。
//
// 判断依据：封装里若存在 pad 且该 pad 带 drill/hole 尺寸，才是真孔；
// 若 pad 只有尺寸没有 drill，就是纯表贴。
//
// 入参：{ lcsc: [...] }
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
const rows = [];

// 递归找对象里所有形如 {width,height,holeR/holeDia/drill} 的垫盘
function findPads(node, depth, acc) {
  if (!node || depth > 6 || acc.length > 60) return acc;
  if (Array.isArray(node)) {
    for (const x of node) findPads(x, depth + 1, acc);
    return acc;
  }
  if (typeof node !== 'object') return acc;
  const keys = Object.keys(node);
  const looksPad = keys.some((k) => /pad|padShape|padNumber/i.test(k))
    && keys.some((k) => /hole|drill|width|height|radius/i.test(k));
  if (looksPad) {
    acc.push({
      keys: keys.sort(),
      holeLike: keys.filter((k) => /hole|drill/i.test(k)).map((k) => [k, node[k]]),
      dimLike: keys.filter((k) => /^(width|height|radius|w|h|r)$/i.test(k)).map((k) => [k, node[k]]),
      padNumber: node.padNumber ?? node.number ?? node.pad ?? null,
      layer: node.layer ?? node.layerId ?? null,
    });
  }
  for (const k of keys) findPads(node[k], depth + 1, acc);
  return acc;
}

for (const id of ids) {
  const rec = { lcsc: id };
  try {
    const r = await eda.lib_Device.getByLcscIds([id]);
    const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
    const d = arr && arr[0];
    if (!d) { rec.missing = true; rows.push(rec); continue; }
    rec.footprintUuid = d.footprintUuid;
    rec.libraryUuid = d.libraryUuid;
    rec.fpName = (d.otherProperty || {})['Supplier Footprint'] || d.footprintName || '';

    // 尝试多种几何接口名，记下哪个能用（不猜，逐个试）
    const tries = [];
    let geo = null;
    const cands = [
      ['lib_Footprint.getGeometry', () => eda.lib_Footprint?.getGeometry?.(d.footprintUuid, d.libraryUuid)],
      ['lib_Symbol.getFootprintGeometry', () => eda.lib_Symbol?.getFootprintGeometry?.(d.footprintUuid, d.libraryUuid)],
      ['lib_Device.getFootprintGeometry', () => eda.lib_Device?.getFootprintGeometry?.(d.footprintUuid, d.libraryUuid)],
      ['lib_SymbolLib.getGeometry', () => eda.lib_SymbolLib?.getGeometry?.(d.footprintUuid, d.libraryUuid)],
    ];
    for (const [name, fn] of cands) {
      try {
        const g = await fn();
        if (g) { geo = g; tries.push({ name, ok: true }); break; }
        tries.push({ name, ok: false, why: 'null' });
      } catch (e) {
        tries.push({ name, ok: false, why: String((e && e.message) || e).slice(0, 60) });
      }
    }
    rec.geoTries = tries;
    if (geo) {
      rec.geoTopKeys = Object.keys(geo).sort().slice(0, 40);
      const pads = findPads(geo, 0, []);
      rec.padSamples = pads.slice(0, 8);
      rec.padCount = pads.length;
      rec.hasHoleField = pads.some((p) => p.holeLike.length > 0);
    }
  } catch (e) {
    rec.err = String((e && e.message) || e).slice(0, 120);
  }
  rows.push(rec);
}
return { rows };
