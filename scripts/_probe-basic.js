// _probe-basic.js —— 批量查料号的 `JLCPCB Part Class`（Basic / Extended）。
//
// 为什么这个字段重要：
//   嘉立创贴片把器件分「基础库」与「扩展库」。基础库免上料费；
//   扩展库每个料号收一笔上料费（约 3 美元/种）。所以**一块板里有几种
//   扩展库料号，直接决定贴片成本**，这跟"能不能下单"是两件事但同样关键。
//   我自建的 designs/_catalog.json 只记了 `trusted`（有无厂商+datasheet），
//   **从来没记过 Basic/Extended** —— 这是目录的真实缺口，也是本探针要量的东西。
//
// 查询方式用 `getByLcscIds`（逐个查，本轮已验证 100% 命中；
// 批量查时返回对象没有 lcsc 字段，这个坑之前踩过）。
// 入参：{ lcsc: [...] }
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
const rows = [];
for (const id of ids) {
  try {
    const r = await eda.lib_Device.getByLcscIds([id]);
    const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
    const d = arr && arr[0];
    if (!d) { rows.push({ lcsc: id, missing: true }); continue; }
    const p = d.otherProperty || {};
    rows.push({
      lcsc: id,
      name: d.name || '',
      klass: p['JLCPCB Part Class'] || '(none)',
      fp: p['Supplier Footprint'] || d.footprintName || '',
      mfr: p['Manufacturer'] || '',
      hasDs: !!(p['Datasheet'] || '').trim(),
      has3d: !!(d.model3DUuid || p['3D Model']),
      desc: String(d.description || p['Description'] || '').slice(0, 60),
    });
  } catch (e) {
    rows.push({ lcsc: id, err: String((e && e.message) || e).slice(0, 80) });
  }
}
const tally = {};
for (const r of rows) tally[r.klass || 'ERR'] = (tally[r.klass || 'ERR'] || 0) + 1;
return { n: ids.length, tally, rows };
