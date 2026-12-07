// query-lcsc-batch.js —— 一次 EDA 进程内查多个料号（被 scripts/eda-parts.mjs 调用）。
//
// ── 为什么要批量 ───────────────────────────────────────────────────
// 单料号版（query-lcsc.js）实测约 60 秒/个（每次都要起一个 lceda-pro 进程），
// 61 个料号 = 1 小时。进程启动是主要开销，不是查询本身。
// 所以：**一次进程内循环查完**，把进程开销摊到 1 次。
//
// ── 为什么循环内仍然逐个 id 查 ────────────────────────────────────
// `getByLcscIds([a,b,c])` 批量传多个 id 时返回对象里**没有 lcsc 字段**
// （实测 asked=9 found=0），无法对应回请求的料号。
// 所以在**同一个进程内**逐个调 —— 既避免进程开销，又保证字段完整。
//
// 入参：{ lcscs: ["C1523", ...] }
// 出参：{ results: [{lcsc, found, device, err}], }
const A = __CLI__.args || {};
const lcscs = Array.isArray(A.lcscs) ? A.lcscs.map(String) : [];
const results = [];

for (const lcsc of lcscs) {
  let arr = [];
  let err = null;

  try {
    const r = await eda.lib_Device.getByLcscIds([lcsc]);
    arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
  } catch (e) {
    err = String((e && e.message) || e).slice(0, 140);
  }

  // 兜底通路：属性精确检索（实测能精准命中）
  if (!arr.length) {
    try {
      const r2 = await eda.lib_Device.searchByProperties({ supplierId: lcsc });
      const a2 = Array.isArray(r2) ? r2 : (r2?.lists || r2?.value || []);
      if (a2.length) arr = a2;
    } catch (e) {
      if (!err) err = String((e && e.message) || e).slice(0, 140);
    }
  }

  results.push(arr.length
    ? { lcsc, found: true, extra: arr.length - 1, device: arr[0] }
    : { lcsc, found: false, device: null, err: err || ('未找到 ' + lcsc) });
}

return { results, asked: lcscs.length };
