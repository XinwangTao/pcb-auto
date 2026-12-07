// _probe-pads.js —— 取封装焊盘坐标，用于判定「哪个脚和哪个脚是开关的一对」。
// 只读。args: { ids: string[] }
const A = __CLI__.args || {};
const ids = A.ids || [];
const devs = await eda.lib_Device.getByLcscIds(ids);
const out = [];
for (const d of (devs || [])) {
  const rec = { lcsc: (d.otherProperty || {})['Supplier Part'], name: d.name, pads: [] };
  try {
    const fg = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    rec.pads = ((fg && fg.pads) || []).map((p) => ({
      n: p.padNumber, x: Math.round((p.x ?? 0) * 100) / 100, y: Math.round((p.y ?? 0) * 100) / 100,
      w: p.width, h: p.height, shape: p.shape, layer: p.layer,
    })).sort((a, b) => (Number(a.n) || 0) - (Number(b.n) || 0));
  } catch (e) { rec.err = String((e && e.message) || e).slice(0, 160); }
  out.push(rec);
}
return out;
