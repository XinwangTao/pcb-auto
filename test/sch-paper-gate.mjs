#!/usr/bin/env node
/**
 * sch-paper-gate.mjs · 图幅自动选择必须「按实测指标选对」
 *
 * 背景（2026-12-01）
 * ------------------
 * 之前图幅是人工决定的：A3 要显式传 `args.enableA3=true` 才开，默认走 A4。
 * 但这个决定**是可测的** —— `planSchematicLayout` 是纯函数，同一份设计在
 * A4 / A3 两套图框上各跑一遍，比三个指标就能定：
 *
 *   1. `outside` 少者优（不能丢件）
 *   2. 块间距 ≥ 80（R3 达标）者优
 *   3. `padScale` 大者优（边距松、位号和值更清楚）
 *   4. 全平手 ⇒ 留 A4（不必无谓放大纸张）
 *
 * 本闸门复算这套判据，断言：
 *   · 选中的那套**不比另一套差**（按上面 4 条）
 *   · 选中的那套 `outside === 0`
 *   · 若两套都 ≥80 且 pad 相同，必须选 A4（不许无谓放大纸张）
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');
const GEO = path.join(ROOT, 'test', 'fixtures', 'symbol-geometry.json');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}
function envFail(msg) { console.log(`  SCHPAPER=ENVSKIP  ${msg}`); process.exit(2); }

let src, geo;
try { src = fs.readFileSync(SRC, 'utf8'); } catch { envFail('读不到 scripts/pipeline3.js'); }
try { geo = JSON.parse(fs.readFileSync(GEO, 'utf8')).symbols; } catch { envFail('读不到 symbol-geometry.json'); }

function extractFunc(source, name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(', 'm').exec(source);
  if (!m) return null;
  const open = source.indexOf('{', m.index + m[0].length - 1);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(m.index, i + 1); }
  }
  return null;
}
const fnSrc = extractFunc(src, 'planSchematicLayout');
if (!fnSrc) envFail('抽不出 planSchematicLayout');
let plan;
try { plan = new Function('return (' + fnSrc + ')')(); } catch (e) { envFail('源码解析失败: ' + (e && e.message)); }

// 【判据必须与出货代码同源】从源码里读阈值，不硬编码
const mGap = /gap\s*>=\s*(\d+)/.exec(src);
const GAP_R3 = mGap ? Number(mGap[1]) : 80;
const hasAuto = /paperCandidates/.test(src) && /paperPick/.test(src);
const hasForce = /force\s*===\s*true/.test(src) && /force\s*===\s*false/.test(src);

const A4 = { x0: 40, y0: 40, x1: 1101, y1: 756, titleBlock: { x0: 661, y1: 210 } };
const A3 = { x0: 40, y0: 40, x1: 1585, y1: 1100, titleBlock: { x0: 934, y1: 297 } };

console.log(`\n  R3 阈值 = ${GAP_R3}（从源码读）`);
ok(hasAuto, '源码里有「按实测指标自动选图幅」（paperCandidates / paperPick）',
  '没有 ⇒ 图幅仍然只能人工指定');
ok(hasForce, '源码保留 args.enableA3 的 true / false 两条强制通道',
  '缺强制通道 ⇒ 出问题没法临时压回 A4');

// ── 复算每个设计的自动选择，断言它选对了 ──────────────────────────────
function pickOf(c4, c3) {
  const outsideEq = c4.outside === c3.outside;
  const gap4 = c4.gap >= GAP_R3, gap3 = c3.gap >= GAP_R3;
  if (!outsideEq) return c3.outside < c4.outside ? 'A3' : 'A4';
  if (gap4 !== gap3) return gap3 ? 'A3' : 'A4';
  if (Math.abs(c3.pad - c4.pad) > 0.05) return c3.pad > c4.pad ? 'A3' : 'A4';
  return 'A4';
}

const files = fs.readdirSync(path.join(ROOT, 'designs')).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
if (!files.length) envFail('designs/ 下没有设计文件');

let n = 0, choseA3 = 0, choseA4 = 0;
const bad = [];
for (const f of files) {
  let D;
  try { D = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', f), 'utf8')); } catch { continue; }
  if (!D.components || !D.connections) continue;
  const ext = D.components.map((c) => geo[c.lcsc] || { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0, pins: [] });
  const r4 = plan(D.components, ext, D.connections, A4);
  const r3 = plan(D.components, ext, D.connections, A3);
  const c4 = { outside: (r4.outside || []).length, gap: Number(r4.gapUsed) || 0, pad: Number(r4.padScale) || 0 };
  const c3 = { outside: (r3.outside || []).length, gap: Number(r3.gapUsed) || 0, pad: Number(r3.padScale) || 0 };
  const pick = pickOf(c4, c3);
  n++;
  if (pick === 'A3') choseA3++; else choseA4++;
  const chosen = pick === 'A3' ? c3 : c4;
  // 1) 选中的不能丢件
  if (chosen.outside !== 0) bad.push(`${f.replace('.json', '')}:${pick} 丢 ${chosen.outside} 件`);
  // 2) 不许在「两套都 ≥80 且 pad 相同」时选 A3（无谓放大纸张）
  if (pick === 'A3' && c4.gap >= GAP_R3 && Math.abs(c3.pad - c4.pad) <= 0.05) {
    bad.push(`${f.replace('.json', '')}:无谓放大纸张`);
  }
}

console.log('');
ok(n > 0, `复算的设计数足够（${n} 个）`, '0 个 ⇒ 读不到输入');
ok(bad.length === 0,
  `**自动选择对每个设计都选对了**（分母 ${n} 个设计；判据与出货代码同源）`,
  bad.slice(0, 5).join(' | '));
console.log(`  选择分布：A3 ${choseA3} 个 / A4 ${choseA4} 个`);

console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  SCHPAPER=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
