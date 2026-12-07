// _probe-fpsize.js —— 取每个料号的封装包围盒（用于生成摆放表）。
// 单位：mil（实测：DS-04 相邻焊盘间距 100 = 2.54mm；ESP32-S3 模组 719×1015 mil = 18×25.8mm）。
// 只读。args: { ids: string[] }
const A = __CLI__.args || {};
const ids = A.ids || [];
const devs = await eda.lib_Device.getByLcscIds(ids);
const out = [];
for (const d of (devs || [])) {
  const lcsc = (d.otherProperty || {})['Supplier Part'];
  const rec = { lcsc, name: d.name };
  try {
    const fg = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    const b = fg && (fg.bodyBBox || fg.fullBBox);
    if (b) {
      rec.w = Math.round((b.maxX - b.minX) * 10) / 10;
      rec.h = Math.round((b.maxY - b.minY) * 10) / 10;
      rec.bbox = [Math.round(b.minX), Math.round(b.minY), Math.round(b.maxX), Math.round(b.maxY)];
    }
    rec.pads = ((fg && fg.pads) || []).length;
    rec.tht = ((fg && fg.pads) || []).some((p) => /multi|through|所有层/i.test(String(p.layer || '')));
  } catch (e) { rec.err = String((e && e.message) || e).slice(0, 120); }
  out.push(rec);
}
return out;
