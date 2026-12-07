// _probe-trust.js —— 查一批料号的「可信度」元数据：厂商 / datasheet / 分类 / 描述。
// 目录里 `trusted` 的定义是「有 Manufacturer 且有 Datasheet」——本探针把原始字段打出来，
// 让判断有据可依，而不是凭料号前缀猜。
// 入参：{ lcsc: [...] }
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
const rows = [];
for (const id of ids) {
  try {
    // 逐个查：批量查时返回对象没有 lcsc 字段（本轮已实测过这个坑）
    const r = await eda.lib_Device.getByLcscIds([id]);
    const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
    const d = arr && arr[0];
    if (!d) { rows.push({ lcsc: id, missing: true }); continue; }
    const p = d.otherProperty || {};
    rows.push({
      lcsc: id,
      name: d.name || '',
      manufacturer: p['Manufacturer'] || p['Manufacturer Part'] || '',
      mpn: p['Manufacturer Part'] || '',
      supplierPart: p['Supplier Part'] || '',
      datasheet: p['Datasheet'] || p['Datasheet Link'] || '',
      klass: p['JLCPCB Part Class'] || '',
      description: String(d.description || '').slice(0, 120),
      hasSym: !!d.symbolUuid,
      hasFp: !!d.footprintUuid,
      propKeys: Object.keys(p),
    });
  } catch (e) {
    rows.push({ lcsc: id, err: String(e && e.message).slice(0, 120) });
  }
}
return { rows };
