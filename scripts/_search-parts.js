// _search-parts.js —— 批量按关键词搜 LCEDA 器件库，返回每条的料号/封装/描述。
// 只读；用于给闭环步进驱动板选型。args: { kws: string[], limit?: number }
const A = __CLI__.args || {};
const kws = A.kws || [];
const limit = A.limit || 8;
const out = [];
for (const kw of kws) {
  try {
    const res = await eda.lib_Device.search(kw, undefined, undefined, undefined, limit, 1);
    out.push({
      kw,
      n: (res || []).length,
      hits: (res || []).map((d) => {
        const p = d.otherProperty || {};
        return {
          lcsc: p['Supplier Part'],
          name: d.name,
          klass: p['JLCPCB Part Class'],
          fp: p['Supplier Footprint'],
          desc: String(d.description || '').slice(0, 60),
          sym: !!d.symbolUuid,
          fpu: !!d.footprintUuid,
        };
      }),
    });
  } catch (e) {
    out.push({ kw, err: String((e && e.message) || e).slice(0, 160) });
  }
}
return out;
