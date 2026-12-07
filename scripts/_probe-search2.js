// _probe-search2.js —— 把 lib_Device.search 返回的**完整对象**打出来。
//
// 动机：用户问「那个查器件的不能用嘉立创 EDA 的 CLI 去查吗」。
// 对 —— 嘉立创 EDA 是 LCSC 官方 EDA，它的器件库就是 LCSC 库。如果它已经能给出
// 库存/价格/基础库标记，那就不需要引入第三方 MCP 服务来查器件。
//
// 本探针只做一件事：**不猜字段名，把返回对象的真实 key 全打出来**。
// 之前踩过的坑：按记忆里的字段名去取（p['Supplier Part'] 之类），
// 取不到就以为"没有这个信息"，其实是字段名不同。
// 入参：{ kw, limit }
const A = __CLI__.args || {};
const kw = String(A.kw || '10k 0402');
const limit = Number(A.limit || 3);

let arr = [];
let err = null;
try {
  const r = await eda.lib_Device.search(kw, undefined, undefined, undefined, limit, 1);
  arr = r || [];
} catch (e) {
  err = String((e && e.message) || e).slice(0, 200);
}

const shallow = [];
for (const d of arr.slice(0, limit)) {
  const row = { TOP_KEYS: Object.keys(d).sort() };
  const p = d.otherProperty || {};
  row.otherProperty_KEYS = Object.keys(p).sort();
  // 把可能跟"库存/价格/基础库"相关的值都捞出来，键名不做假设
  row.interesting = {};
  for (const k of Object.keys(p)) {
    if (/stock|price|库|价|tier|qty|quantity|class|basic|extend|prefer|assembly|jlc/i.test(k)) {
      row.interesting[k] = p[k];
    }
  }
  row.name = d.name;
  row.description = String(d.description || '').slice(0, 80);
  row.uuid = { symbol: !!d.symbolUuid, footprint: !!d.footprintUuid };
  shallow.push(row);
}

return { kw, n: arr.length, err, rows: shallow };
