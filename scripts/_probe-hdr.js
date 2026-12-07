// 探针（一次性）：连接器料的符号引脚号 + 封装尺寸。只读。
const A = __CLI__.args || {};
const ids = A.ids || ['C5156617', 'C5116481'];
const devs = await eda.lib_Device.getByLcscIds(ids);
const out = [];
for (const d of (devs || [])) {
  const rec = { lcsc: (d.otherProperty || {})['Supplier Part'], name: d.name };
  try {
    const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
    rec.symBBox = (geo && (geo.bodyBBox || geo.fullBBox)) || null;
    rec.pins = ((geo && geo.pins) || []).map((p) => ({ n: p.number, name: p.name }));
  } catch (e) { rec.symErr = String(e && e.message).slice(0, 160); }
  try {
    const fg = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    rec.fpBBox = (fg && (fg.bodyBBox || fg.fullBBox)) || null;
    rec.padCount = ((fg && fg.pads) || []).length;
  } catch (e) { rec.fpErr = String(e && e.message).slice(0, 160); }
  out.push(rec);
}
return out;
