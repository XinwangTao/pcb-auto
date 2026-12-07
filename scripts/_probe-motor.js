// 探针（一次性）：电机驱动候选料的符号引脚 + 封装焊盘，为 _catalog.json 填真实引脚号。
// 只读，不建工程、不落盘。
const A = __CLI__.args || {};
const ids = A.ids || ['C88224', 'C141517'];
const devs = await eda.lib_Device.getByLcscIds(ids);
const out = [];
for (const d of (devs || [])) {
  const rec = { lcsc: (d.otherProperty || {})['Supplier Part'], name: d.name, desc: d.description };
  try {
    const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
    const pins = (geo && geo.pins) || [];
    rec.symBBox = (geo && (geo.bodyBBox || geo.fullBBox)) || null;
    rec.pins = pins.map((p) => ({
      n: p.number ?? p.pinNumber ?? p.no,
      name: p.name ?? p.pinName,
      x: p.x, y: p.y,
    }));
  } catch (e) { rec.symErr = String(e && e.message).slice(0, 200); }
  try {
    const fg = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    const pads = (fg && (fg.pads || fg.pins)) || [];
    rec.fpKeys = Object.keys(fg || {});
    rec.padCount = pads.length;
    rec.pads = pads.slice(0, 4);
    rec.fpBBox = (fg && (fg.bodyBBox || fg.fullBBox)) || null;
  } catch (e) { rec.fpErr = String(e && e.message).slice(0, 200); }
  out.push(rec);
}
return out;
