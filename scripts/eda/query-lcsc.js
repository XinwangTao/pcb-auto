// query-lcsc.js —— 在嘉立创 EDA 里按料号取器件事实（被 scripts/eda-parts.mjs 调用）。
//
// 这是 invoke 代码文件：**函数体**，允许顶层 await，必须 return。
// 不能 node --check（同 scripts/pipeline3.js 的理由：它不是模块是函数体）。
//
// 为什么只查一个料号：
//   `getByLcscIds([a,b,c])` 批量传多个 id 时，返回的对象里**没有 lcsc 字段**
//   （本轮实测 asked=9 found=0），无法把结果对应回请求的料号。
//   逐个查则 100% 命中且字段齐全 —— 用调用次数换正确性，值得。
//
// 为什么不用 search(keyword)：
//   `search('10k 0402')` 返回芯片/排阻/电位器，没一个是 10k 电阻；
//   `search('C1523')` 也命不中 C1523 本身。模糊搜索在本机 EDA 上不可用。
//
// 入参：{ lcsc: "C1523" }
// 出参：{ found: bool, device: <原始对象> | null, err }
const A = __CLI__.args || {};
const lcsc = String(A.lcsc || '').trim();

if (!lcsc) {
  return { found: false, device: null, err: '缺少 lcsc 参数' };
}

// 主路径：按料号精确查
let arr = [];
let firstErr = null;
try {
  const r = await eda.lib_Device.getByLcscIds([lcsc]);
  arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
} catch (e) {
  firstErr = String((e && e.message) || e).slice(0, 160);
}

// 兜底：getByLcscIds 偶尔返回空时，用属性检索再试一次。
// 这条路径实测能精准命中（searchByProperties({supplierId}) → 1 条），
// 所以它不是"安慰剂"，而是第二条独立通路。
if (!arr.length) {
  try {
    const r2 = await eda.lib_Device.searchByProperties({ supplierId: lcsc });
    const a2 = Array.isArray(r2) ? r2 : (r2?.lists || r2?.value || []);
    if (a2.length) arr = a2;
  } catch (e) {
    if (!firstErr) firstErr = String((e && e.message) || e).slice(0, 160);
  }
}

if (!arr.length) {
  return { found: false, device: null, err: firstErr || ('未找到 ' + lcsc) };
}

// 只回传一个设备；多余条目说明检索不精确，记下来让人能看见
return {
  found: true,
  extra: arr.length - 1,
  device: arr[0],
};
