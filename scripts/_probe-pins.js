// _probe-pins.js —— 用 EDA 实测一批料号的真实符号引脚与封装焊盘，落盘成 pinmap。
//
// 为什么必须实测：配方里写错一个引脚号，做出来的板子网表自洽、DRC 可能也过，
// 但焊出来就是错的（引脚对不上 datasheet 的电气功能）。本仓库的规矩是
// 「引脚号必须 lib_Symbol.getGeometry 实测，不许按 datasheet 顺序猜」。
//
// 只读：lib_Device.getByLcscIds / lib_Symbol.getGeometry / lib_Footprint.getGeometry。
// 不碰设计、不碰板子、不写 EDA 工程。
//
// 入参（--args JSON）：{ lcsc: ["C2912107", ...] }
// 返回：{ ok, n, rows: [{lcsc, name, package, pins:[{n,name,x,y,side}], padCount}] }
const A = __CLI__.args || {};
const ids = Array.isArray(A.lcsc) ? A.lcsc.map(String) : [];
if (!ids.length) return { ok: false, why: 'no lcsc ids' };

// 【必须逐个查，不能批量】实测 2026-12-06：`getByLcscIds([多个])` 返回的对象里
// **没有 `lcsc` 字段**，于是按 lcsc 建索引全部落空（asked=9 found=0）。
// 单个查询时该字段是有的。这是 EDA 4.1.111 的行为，不是我们取字段的方式错。
const byId = new Map();
for (const id of ids) {
  try {
    const r = await eda.lib_Device.getByLcscIds([id]);
    const arr = Array.isArray(r) ? r : (r?.lists || r?.value || []);
    const d = arr && arr[0];
    if (d) { d.__askedLcsc = id; byId.set(id, d); }
  } catch (e) { /* 单个失败不阻断其余 */ }
}

const rows = [];
for (const id of ids) {
  const d = byId.get(id);
  if (!d) { rows.push({ lcsc: id, missing: true }); continue; }
  const o = d.otherProperty || {};
  const rec = {
    lcsc: id,
    name: d.name || '',
    package: d.footprintName || o['Supplier Footprint'] || '',
    designator: o['Designator'] || '',
    pins: [],
    padCount: null,
  };
  try {
    const geo = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
    rec.pins = (geo?.pins || []).map((p) => ({
      n: String(p.pinNumber ?? ''),
      name: String(p.pinName ?? ''),
      x: p.x, y: p.y,
      side: p.side || '',
    }));
    // 按 side 分组，给出「每边有哪些脚」—— 配方排版时要靠它判断引脚能不能对齐
    const by = {};
    for (const p of rec.pins) { (by[p.side] = by[p.side] || []).push(p.name || p.n); }
    rec.bySide = by;
  } catch (e) { rec.symErr = String(e && e.message).slice(0, 120); }
  try {
    const fp = await eda.lib_Footprint.getGeometry(d.footprintUuid, d.libraryUuid);
    const pads = fp?.pads || [];
    rec.padCount = pads.length;
    rec.padNumbers = [...new Set(pads.map((q) => String(q.padNumber ?? q.number ?? '')))];
  } catch (e) { rec.fpErr = String(e && e.message).slice(0, 120); }
  rows.push(rec);
}
return { ok: true, asked: ids.length, found: rows.filter((x) => !x.missing).length, rows };
