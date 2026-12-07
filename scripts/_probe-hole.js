// _probe-hole.js —— 探测嘉立创 EDA 里「安装孔」到底怎么表示。
//
// 这一步决定安装孔能力的实现路径，必须先问清再动手：
//   A. 有没有可下单的「安装孔器件」料号（放进 BOM 的元件）？
//      → 好处：走现有 addPart/placeParts 通路，无需碰钻孔文件；
//      → 坏处：会变成 Extended Part 计入上料费，且钻孔来自元件封装。
//   B. 还是只能用板级孔（NPTH，非元件，直接进 Excellon 钻孔文件）？
//      → 好处：不进 BOM、不产生上料费，工程上更正确；
//      → 坏处：要在 pipeline3 之外自己改钻孔产物（而 pipeline3 禁改）。
//
// 本探针只做只读查询，不改盘。
// 入参：{ kw: [...] }
const A = __CLI__.args || {};
const kws = Array.isArray(A.kws) ? A.kws.map(String) : ['安装孔', 'mounting hole', 'M3 螺丝孔'];

const out = { searches: [], boardApi: [], drcApi: [] };

// 1) 器件库里搜安装孔类料
const take = (r) => (Array.isArray(r) ? r : (r?.lists || r?.value || r?.list || []));
for (const kw of kws) {
  try {
    const arr = take(await eda.lib_Device.search(kw, undefined, undefined, undefined, 8, 1));
    out.searches.push({
      kw,
      n: arr.length,
      rows: arr.map((d) => {
        const p = d.otherProperty || {};
        return {
          lcsc: p['Supplier Part'] || d.supplierId || '',
          name: d.name || '',
          designator: p['Designator'] || '',
          fp: p['Supplier Footprint'] || d.footprintName || '',
          klass: p['JLCPCB Part Class'] || '',
          desc: String(d.description || '').slice(0, 60),
          hasSym: !!d.symbolUuid,
        };
      }),
    });
  } catch (e) {
    out.searches.push({ kw, err: String((e && e.message) || e).slice(0, 120) });
  }
}

// 2) EDA 暴露了哪些与孔相关的 API（板级孔 / 钻孔）
try {
  out.boardApi = Object.keys(eda)
    .filter((k) => /^pcb_/i.test(k))
    .sort();
} catch (e) {
  out.boardApiErr = String(e && e.message).slice(0, 120);
}

// 3) pcb_* 命名空间下所有与 hole/drill/mount 有关的方法名
try {
  const hits = [];
  for (const ns of Object.keys(eda)) {
    if (!/^pcb_/i.test(ns)) continue;
    const obj = eda[ns];
    if (!obj || typeof obj !== 'object') continue;
    for (const k of Object.keys(obj)) {
      if (/hole|drill|mount|npth|screw/i.test(k)) hits.push(ns + '.' + k);
    }
  }
  out.drcApi = hits.sort();
} catch (e) {
  out.drcApiErr = String(e && e.message).slice(0, 120);
}

return out;
