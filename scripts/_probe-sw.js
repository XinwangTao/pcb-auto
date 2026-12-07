// _probe-sw.js —— 查轻触开关 / ESP32-C3 / TYPE-C 的真实符号引脚，供配方使用。
// 只读 lib_Symbol.getGeometry，不碰设计或板子。
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
const r = await eda.lib_Device.getByLcscIds(ids);
const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
const out = [];
for (const d of (arr || [])) {
  const rec = { lcsc: d.lcsc || d.deviceId, name: d.name, pins: [] };
  try {
    const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
    rec.pins = (geo?.pins || []).map((p) => ({
      n: String(p.pinNumber ?? ''), name: String(p.pinName ?? ''),
      x: p.x, y: p.y, side: p.side,
    }));
    // 封装焊盘（判断 4 脚开关哪两脚内部相通要靠符号，但焊盘数也有用）
    const fp = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    rec.padCount = (fp?.pads || []).length;
    rec.pads = (fp?.pads || []).map((q) => ({ n: String(q.padNumber ?? q.number ?? ''), x: q.x, y: q.y }));
  } catch (e) { rec.err = String(e && e.message).slice(0, 120); }
  out.push(rec);
}
return { ok: true, n: out.length, rows: out };
