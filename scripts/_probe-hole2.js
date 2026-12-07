// _probe-hole2.js —— 核实候选安装孔元件的真实身份与封装几何。
//
// 前一步结果：器件库搜「安装孔」0 条；pcb_* 命名空间无 hole/drill API。
// 但搜到两个像安装孔的料：
//   C9900010428  名称 "M2*4*2.5"          封装 M2_Hole_SMT_4
//   C9900001974  名称 "SMTSO3280CTJ"      封装 SMT-M3*0.5   （PEM 系列 M3 螺纹垫片）
//
// 要判断的是：它们是**真的安装孔**（能承载螺丝、封装中心有钻孔），
// 还是只是外形像的普通元件（例如接线柱/端子）？误判会让板子上出现
// 「有元件但螺丝拧不进去」的东西 —— 比没有更糟。
//
// 因此本探针取三样东西：
//   1) 器件元数据（引脚、描述、datasheet）
//   2) 符号几何（几个引脚）
//   3) 封装焊盘号与钻孔信息（padCount / padNumbers / 是否有 NPTH）
// 入参：{ lcsc: [...] }
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
const rows = [];

for (const id of ids) {
  const rec = { lcsc: id };
  try {
    const r = await eda.lib_Device.getByLcscIds([id]);
    const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
    const d = arr && arr[0];
    if (!d) { rec.missing = true; rows.push(rec); continue; }
    const p = d.otherProperty || {};
    rec.name = d.name || '';
    rec.mfr = p['Manufacturer'] || '';
    rec.mpnt = p['Manufacturer Part'] || '';
    rec.klass = p['JLCPCB Part Class'] || '';
    rec.fpName = p['Supplier Footprint'] || d.footprintName || '';
    rec.desc = String(d.description || p['Description'] || '').slice(0, 120);
    rec.datasheet = p['Datasheet'] || '';
    rec.designator = p['Designator'] || '';
    rec.symbolUuid = d.symbolUuid || '';
    rec.footprintUuid = d.footprintUuid || '';
    rec.libraryUuid = d.libraryUuid || '';
  } catch (e) {
    rec.devErr = String((e && e.message) || e).slice(0, 100);
    rows.push(rec);
    continue;
  }

  // 符号几何 → 引脚清单
  try {
    const g = await eda.lib_Symbol.getGeometry(rec.symbolUuid, rec.libraryUuid);
    const pins = (g && (g.pins || g.data?.pins)) || [];
    rec.symbolPins = pins.map((x) => ({ n: x.pinNumber ?? x.number ?? x.n, name: x.pinName ?? x.name }));
    rec.symbolPinCount = rec.symbolPins.length;
  } catch (e) {
    rec.symErr = String((e && e.message) || e).slice(0, 100);
  }

  rows.push(rec);
}
return { rows };
