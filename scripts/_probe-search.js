// _probe-search.js —— 在 EDA 器件库里按关键词搜索。
// 【正确签名】`lib_Device.search(kw, undefined, undefined, undefined, limit, 1)`
// —— 6 个参数，照抄仓库既有 scripts/_search-parts.js（它已被验证可用）。
// 我先前试 `search(kw, 1, limit)` 与 `search({keyword,limit})` 都返回 undefined，
// 因为那些参数位不是我想的语义。
//
// REVERSE-NOTES.md L63：模糊搜索质量差，会命中 C99000xxxx 社区伪编号 ——
// 所以本探针只用于判断「某类别到底有没有料」，取到的料号仍必须
// getByLcscIds + getGeometry 逐个实测确认，不能直接写进目录。
// 入参：{ kws: string[], limit }
const A = __CLI__.args || {};
const kws = Array.isArray(A.kws) ? A.kws.map(String) : (A.kw ? [String(A.kw)] : []);
const limit = Number(A.limit || 8);

const out = [];
for (const kw of kws) {
  try {
    const res = await eda.lib_Device.search(kw, undefined, undefined, undefined, limit, 1);
    const arr = res || [];
    out.push({
      kw,
      n: arr.length,
      hits: arr.map((d) => {
        const p = d.otherProperty || {};
        return {
          lcsc: p['Supplier Part'] || d.lcsc || '',
          name: d.name || '',
          klass: p['JLCPCB Part Class'] || '',
          fp: p['Supplier Footprint'] || d.footprintName || '',
          mpn: p['Manufacturer Part'] || '',
          desc: String(d.description || '').slice(0, 60),
          hasSym: !!d.symbolUuid,
          hasFp: !!d.footprintUuid,
        };
      }),
    });
  } catch (e) {
    out.push({ kw, err: String((e && e.message) || e).slice(0, 160) });
  }
}
return { rows: out };
