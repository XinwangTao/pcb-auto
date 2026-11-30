// 探针：lib_Symbol.getGeometry 的 pins 里到底有哪些字段
// 目的：把「引脚相对符号原点的偏移」喂进排版，做块内引脚对齐。
const L = [];
const A = __CLI__.args;
const log = (s, v) => L.push(v === undefined ? { s } : { s, v });

try {
  const lcscs = A.lcscs || ['C25804', 'C14663', 'C2913199'];
  const devs = await eda.lib_Device.getByLcscIds(lcscs);
  for (const d of devs) {
    try {
      const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
      const pins = (geo && geo.pins) || [];
      log('dev', {
        lcsc: d.lcsc || d.jlcpcbPartNumber,
        name: d.name,
        topKeys: Object.keys(geo || {}),
        bbox: geo && (geo.bodyBBox || geo.fullBBox),
        pinCount: pins.length,
        pinKeys: pins.length ? Object.keys(pins[0]) : [],
        sample: pins.slice(0, 4),
      });
    } catch (e) { log('geoErr', { lcsc: d.lcsc, m: String(e && e.message).slice(0, 160) }); }
  }
} catch (e) {
  log('FATAL', String(e && e.message).slice(0, 300));
}
return { ok: true, L };
