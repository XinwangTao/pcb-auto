// pnp-io.mjs —— 唯一一处读 PnP.csv 的地方。
//
// ── 为什么要有这个文件 ──────────────────────────────────────────────
// 2026-12-07 实测：同一个 PnP.csv 出现了**两种完全不同的格式**：
//
//   旧产物（如 out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639）
//     UTF-8 BOM、逗号分隔、字段不加引号、数值带单位写 `41.952`
//   新产物（如 out/AI_ESP32_C3_最小系统_13pc12u-20261207-194455）
//     UTF-16LE、**制表符**分隔、字段**加双引号**、数值带单位写 `"34.239mm"`
//
// 而此前 enclosure.mjs / _enclosure-verify.mjs / antenna-placement.mjs 各自
// 按「UTF-8 + 逗号」解析。格式一换，它们**都不报错**，只是读不到行，于是：
//   · 开口判定 → 「没有 PnP 坐标，无法判定开口位置（不猜）」⇒ 不开洞
//   · 天线判定 → 扫不到模组 ⇒ 「本板无带天线模组」⇒ 绿
// 两种情况都是「看起来正常的结论」，正是本仓库最反复踩的那类错。
//
// 所以这里做**宽容解析**：先判 BOM 定编码，再看表头出现 tab 还是逗号定分隔符，
// 去掉字段两侧引号，并把带单位（mm/mil）的数值解析成数字。
//
// 退出契约：读不到文件/解析不了 → 返回 { ok:false, why }，**不返回空数组冒充
// 「板上没有器件」**。调用方必须自己决定把「读不到」当红还是当 2。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 按 BOM / 零字节分布判断编码并解码成字符串。 */
export function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    return { text: buf.slice(2).toString('utf16le'), enc: 'utf-16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    // UTF-16BE：Node 没有内建解码器，手工交换字节序
    const sw = Buffer.alloc(buf.length - 2);
    for (let i = 0; i + 1 < buf.length - 2; i += 2) { sw[i] = buf[i + 3]; sw[i + 1] = buf[i + 2]; }
    return { text: sw.toString('utf16le'), enc: 'utf-16be' };
  }
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    return { text: buf.slice(3).toString('utf8'), enc: 'utf-8-bom' };
  }
  // 无 BOM 但疑似 UTF-16LE：第 2、4 个字节是 0
  if (buf.length >= 4 && buf[1] === 0 && buf[3] === 0 && buf[0] !== 0) {
    return { text: buf.toString('utf16le'), enc: 'utf-16le-noBom' };
  }
  return { text: buf.toString('utf8'), enc: 'utf-8' };
}

/** 拆一行：按分隔符切，去掉两侧引号与空白。 */
function splitLine(line, delim) {
  // 带引号时按引号规则走，避免字段内的分隔符被切开
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ;
      continue;
    }
    if (!inQ && ch === delim) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** 把 `34.239mm` / `-22.327mm` / `41.952` 解析成数字；解析不了返回 NaN。 */
export function parseNum(s) {
  if (s == null) return NaN;
  const t = String(s).trim().replace(/^"|"$/g, '');
  if (!t) return NaN;
  const m = t.match(/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
  if (!m) return NaN;
  const n = Number(m[0]);
  if (!Number.isFinite(n)) return NaN;
  // 单位换算：mm → 原值即 mm；mil → mm
  if (/mil\b/i.test(t)) return n * 0.0254;
  return n;
}

/**
 * 读 PnP.csv，返回 { ok, rows, enc, delim, why }。
 * 角度化行：{ des, device, footprint, x, y, rot, raw }
 * 数值统一为 **mm**（若源单位是 mil 已换算），rot 归一化到 0..359 或 null。
 */
export function readPnp(dirOrPath) {
  const p = dirOrPath.endsWith('.csv') ? dirOrPath : join(dirOrPath, 'PnP.csv');
  if (!existsSync(p)) return { ok: false, why: `没有 ${p}`, rows: [] };
  let buf;
  try { buf = readFileSync(p); } catch (e) { return { ok: false, why: '读文件失败: ' + (e && e.message), rows: [] }; }
  const { text, enc } = decodeText(buf);
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { ok: false, why: 'PnP.csv 是空的', rows: [], enc };

  // 分隔符：表头里 tab 多就用 tab，否则逗号
  const headLine = lines[0];
  const nTab = (headLine.match(/\t/g) || []).length;
  const nComma = (headLine.match(/,/g) || []).length;
  const delim = nTab > nComma ? '\t' : ',';
  const head = splitLine(headLine, delim).map((h) => h.toLowerCase().replace(/^"|"$/g, ''));
  const idx = (...names) => {
    for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; }
    return -1;
  };
  const iDes = idx('designator'), iDev = idx('device'), iFp = idx('footprint');
  const iX = idx('mid x', 'midx'), iY = idx('mid y', 'midy'), iRot = idx('rotation');
  if (iDes < 0 || iX < 0 || iY < 0) {
    return { ok: false, why: `表头缺 Designator/Mid X/Mid Y（表头=${head.slice(0, 6).join('|')}）`, rows: [], enc, delim };
  }

  const rows = [];
  for (const l of lines.slice(1)) {
    const c = splitLine(l, delim);
    const x = parseNum(c[iX]), y = parseNum(c[iY]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const rotRaw = iRot >= 0 ? parseNum(c[iRot]) : NaN;
    rows.push({
      des: (c[iDes] || '').replace(/^"|"$/g, '').trim(),
      device: iDev >= 0 ? (c[iDev] || '').replace(/^"|"$/g, '').trim() : '',
      footprint: iFp >= 0 ? (c[iFp] || '').replace(/^"|"$/g, '').trim() : '',
      x, y,
      rot: Number.isFinite(rotRaw) ? ((rotRaw % 360) + 360) % 360 : null,
    });
  }
  if (!rows.length) return { ok: false, why: 'PnP.csv 有表头但一条有效行都没有', rows: [], enc, delim };
  return { ok: true, rows, enc, delim, why: '' };
}
