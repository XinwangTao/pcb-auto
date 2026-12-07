// _probe-search3.js —— 验证 lib_Device 有哪些查询方式、哪种可靠。
//
// 背景：用户问「查器件能不能用嘉立创 EDA 的 CLI」。
// 实测 `search('10k 0402')` 返回 PX9210K / 排阻 / 电位器 —— 三个都不是 10k 电阻。
// 这与仓库 docs/REVERSE-NOTES.md L63 的记录一致：「模糊搜索质量差」。
//
// 所以本探针对比四种查法，找出**可靠**的那一种：
//   A. search(kw)                    模糊，已知差
//   B. search(kw, 页码/库/limit/排序) 换参数位
//   C. searchByProperties({supplierId}) 按料号精确（REVERSE-NOTES 说这条能用）
//   D. getByLcscIds([...])           批量按料号（本轮已验证逐个查 100% 命中）
// 另外把 EDA 暴露的 lib_Device 方法名全列出来，避免再猜。
const out = { methods: [], cases: [] };

// 1. lib_Device 上有哪些函数
try {
  const names = [];
  for (const k of Object.keys(eda.lib_Device)) {
    if (typeof eda.lib_Device[k] === 'function') names.push(k);
  }
  out.methods = names.sort();
} catch (e) {
  out.methodsErr = String(e && e.message).slice(0, 120);
}

const brief = (d) => {
  const p = d.otherProperty || {};
  return {
    lcsc: p['Supplier Part'] || d.supplierId || '',
    name: d.name || '',
    mfr: p['Manufacturer'] || d.manufacturer || '',
    fp: p['Supplier Footprint'] || d.footprintName || '',
    klass: p['JLCPCB Part Class'] || '',
    desc: String(d.description || p['Description'] || '').slice(0, 50),
  };
};

const take = (r) => (Array.isArray(r) ? r : (r?.lists || r?.value || r?.list || []));

// A. 模糊
try {
  const a = take(await eda.lib_Device.search('10k 0402', undefined, undefined, undefined, 5, 1));
  out.cases.push({ way: 'A.search("10k 0402")', n: a.length, rows: a.map(brief) });
} catch (e) { out.cases.push({ way: 'A', err: String(e && e.message).slice(0, 100) }); }

// A2. 只搜料号形态
try {
  const a = take(await eda.lib_Device.search('C1523', undefined, undefined, undefined, 5, 1));
  out.cases.push({ way: 'A2.search("C1523")', n: a.length, rows: a.map(brief) });
} catch (e) { out.cases.push({ way: 'A2', err: String(e && e.message).slice(0, 100) }); }

// C. 按属性精确
try {
  const c = take(await eda.lib_Device.searchByProperties({ supplierId: 'C1523' }));
  out.cases.push({ way: 'C.searchByProperties({supplierId})', n: c.length, rows: c.map(brief) });
} catch (e) { out.cases.push({ way: 'C', err: String(e && e.message).slice(0, 140) }); }

// C2. 按名称+封装组合猜属性
try {
  const c = take(await eda.lib_Device.searchByProperties({ keyword: '10k 0402' }));
  out.cases.push({ way: 'C2.searchByProperties({keyword})', n: c.length, rows: c.map(brief) });
} catch (e) { out.cases.push({ way: 'C2', err: String(e && e.message).slice(0, 140) }); }

// D. 逐个料号
try {
  const d = take(await eda.lib_Device.getByLcscIds(['C1523']));
  out.cases.push({ way: 'D.getByLcscIds([C1523])', n: d.length, rows: d.map(brief) });
} catch (e) { out.cases.push({ way: 'D', err: String(e && e.message).slice(0, 100) }); }

return out;
