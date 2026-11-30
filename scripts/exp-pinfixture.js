// 把「符号引脚几何」补进 test/fixtures/symbol-geometry.json
// 为什么：块内引脚对齐要读 ext[].pins，而 fixture 只有 hw/hh/四边引脚数 ——
// 于是四个闸门对新代码**全是瞎的**（走了 null 回退分支，永远不会红）。
const L = [];
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

try {
  const lcscs = A.lcscs || [];
  log('count', lcscs.length);
  const out = {};
  // 批量查（lib_Device.getByLcscIds 支持数组）
  const devs = await eda.lib_Device.getByLcscIds(lcscs);
  log('resolved', devs.length);
  for (const d of devs) {
    const key = String((d.otherProperty && d.otherProperty['Supplier Part']) || d.lcsc || '');
    if (!key) continue;
    try {
      const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
      const pins = (geo && geo.pins) || [];
      out[key] = {
        hw: 0, hh: 0,
        pins: pins.map((p) => ({
          n: String(p.pinNumber ?? p.pinName ?? ''),
          x: Number(p.x ?? 0) || 0,
          y: Number(p.y ?? 0) || 0,
          side: String(p.side || ''),
        })),
      };
    } catch (e) { log('geoErr', { key, m: String(e && e.message).slice(0, 120) }); }
  }
  log('out', out);
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };

