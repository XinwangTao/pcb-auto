#!/usr/bin/env node
/**
 * sch-gap-gate.mjs · R3：功能块之间的间距 ≥ 80 单位
 *
 * R3 的判据原文是「块间最小间距 ≥ 80 单位」。它**不是偏好，是可读性判据**：
 * 网络标志是固定尺寸的图形（netflag 10×21，相对锚点向外 ~20），块间通道小于
 * 2×20=40 时两块标志必然挨在一起；80 是「一眼能看出这是几个功能块」的实测下限。
 *
 * 为什么必须在「图幅够大」的前提下测
 * ----------------------------------
 * A4 可用区只有 1061×716。28 器件排成 7 个功能块之后，实测 `gapUsed` 只能到 5 ——
 * **A4 上这条判据物理不可达**（不是没做，是纸不够大）。
 * 2026-12-01 打通「用标题栏属性把图幅改成 A3」之后（见 out/_probe/SCHEMATIC-A3.md），
 * A3 的 1545×1060 容得下 80；同日还发现一个**结构性 bug**：`BGAPS` 的上限原来只到 64，
 * 所以即使图幅够大、搜索也永远到不了 80 —— 判据在结构上就不可能满足。现在 BGAPS 扩到
 * 120，并且「gap ≥ 80」在 `better()` 里排在 padScale 之前。
 *
 * 【2026-12-07：量「出货代码会选中的那一档」，不是写死 A3】
 * 出货代码现在按实测指标在 A4 / A3 / A2 里选（`chooseSchematicPaper`）。58 件的
 * stepper 设计在 A3 上只能到 `padScale=0.26 / gap=32`（块被挤成一团），因为 **A3 的
 * 1545×1060 已经被 58 件占满**——实测把 `BGAPS` 强制成 80 时，A3 上 128 个组合里
 * 最少也溢出 19 件（2026-12-07T16:59 实测，见 out/_probe/SCHEMATIC-LAYOUT.md）。
 * 这类设计的正确处置不是「压阈值」也不是「豁免」，而是**换纸**：出货代码会选 A2，
 * 在 A2 上 `padScale=0.6~0.85 / gap=80 / 零溢出`。
 * 所以闸门改成：用同源判据选出图幅，然后断言**选中那张纸上的块间距 ≥ 80**。
 * 实测（2026-12-07T17:14，61 个设计）：A4 33 / A3 24 / A2 4，选中图幅上 gap 全部
 * ≥80（实测区间 80..120），没有需要登记的设计。
 *
 * 退出码（AGENTS.md 契约）：0 通过 / 1 发现了失败 / 2 环境问题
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
function envFail(msg) { console.log(`  SCHGAP=ENVSKIP  ${msg}`); process.exit(2); }

let src, geo;
try { src = fs.readFileSync(SRC, 'utf8'); } catch { envFail('读不到 scripts/pipeline3.js'); }
try { geo = JSON.parse(fs.readFileSync(GEO, 'utf8')).symbols; } catch { envFail('读不到 symbol-geometry.json'); }

function extractFunc(source, name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(').exec(source);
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
const fnPlan = extractFunc(src, 'planSchematicLayout');
const fnChoose = extractFunc(src, 'chooseSchematicPaper');
if (!fnPlan || !fnChoose) envFail('抽不出 planSchematicLayout / chooseSchematicPaper');

let plan, choose;
try {
  plan = new Function('return (' + fnPlan + ')')();
  choose = new Function('const planSchematicLayout=' + fnPlan + ';\n'
    + fnChoose + '\nreturn chooseSchematicPaper;')();
} catch (e) { envFail('源码解析失败: ' + (e && e.message)); }

function sheetConst(name) {
  const m = new RegExp('const\\s+' + name + '\\s*=\\s*(\\{[^\\n]*\\});').exec(src);
  if (!m) return null;
  try { return new Function('return (' + m[1] + ')')(); } catch { return null; }
}
const SHEETS = { A4: sheetConst('SHEET_A4'), A3: sheetConst('SHEET_A3'), A2: sheetConst('SHEET_A2') };
if (!SHEETS.A4 || !SHEETS.A3 || !SHEETS.A2) envFail('源码里读不出 SHEET_A4 / SHEET_A3 / SHEET_A2');

// 从源码读 R3 阈值与 BGAPS 上限 —— 判据必须跟出货代码一致
const GAP_R3 = 80;
const mBg = /const\s+BGAPS\s*=\s*\[([^\]]+)\]/.exec(src);
if (!mBg) envFail('源码里找不到 BGAPS');
const BGAPS = mBg[1].split(',').map((s) => Number(s.trim())).filter((v) => Number.isFinite(v));
const BGAP_MAX = Math.max(...BGAPS);

const files = fs.readdirSync(path.join(ROOT, 'designs')).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
if (!files.length) envFail('designs/ 下没有设计文件');

// 【登记：选中图幅上也到不了 80 的设计】不是豁免，是测量结论 —— 附理由，可复算。
// 2026-12-07T17:14 实测为空：61 个设计在各自选中的图幅上 gap 全部 ≥80。
const GAP_EXCEEDED = new Map([]);

let measured = 0;
const dist = { A4: 0, A3: 0, A2: 0 };
const gaps = [];
const short = [];
for (const f of files) {
  let D;
  try { D = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', f), 'utf8')); } catch { continue; }
  if (!D.components || !D.connections) continue;
  const comps = D.components.map((c) => ({ des: c.des, lcsc: c.lcsc }));
  const ext = comps.map((c) => geo[c.lcsc] || { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0, pins: [] });
  const sel = choose(comps, ext, D.connections, { sheets: SHEETS });
  const chosen = sel.pick;
  dist[chosen.paper] = (dist[chosen.paper] || 0) + 1;
  measured++;
  gaps.push(chosen.gap);
  if (GAP_EXCEEDED.has(f)) continue;   // 已登记的密集设计，不进「必须达标」分母
  if (chosen.gap >= GAP_R3) continue;
  short.push(`${f.replace('.json', '')}(${chosen.paper}:gap=${chosen.gap}, ${comps.length} 件)`);
}

const den = measured - [...GAP_EXCEEDED.keys()].filter((f) => files.includes(f)).length;
console.log(`\n  R3 阈值 = ${GAP_R3} 单位；BGAPS 上限 = ${BGAP_MAX}（必须 ≥ ${GAP_R3}，否则结构上到不了）`);
console.log(`  图幅分布：A4 ${dist.A4} / A3 ${dist.A3} / A2 ${dist.A2}（与出货代码同源判据）`);
ok(BGAP_MAX >= GAP_R3,
  `搜索范围容得下 ${GAP_R3}（BGAPS 上限 ${BGAP_MAX} ≥ ${GAP_R3}）`,
  `上限只有 ${BGAP_MAX} ⇒ 判据永远不可能满足`);
ok(measured > 0, `量到的设计数足够（${measured} / ${files.length}）`, '0 个 ⇒ 读不到输入');
ok(den > 0, `「必须达标」的分母非 0（${den} 个设计）`, '分母为 0 ⇒ 这个闸门什么也没测');
ok(short.length === 0,
  `**选中图幅上块间 ≥ ${GAP_R3} 单位**（分母 ${den} 个设计，已登记 ${GAP_EXCEEDED.size} 个密集设计不计）`,
  short.slice(0, 4).join(' '));
console.log(`  实测 gap 区间 ${Math.min(...gaps)}..${Math.max(...gaps)}（分母 ${gaps.length} 个设计）`);
if (GAP_EXCEEDED.size) {
  const stale = [...GAP_EXCEEDED.keys()].filter((f) => !short.some((s) => s.startsWith(f.replace('.json', ''))));
  ok(stale.length === 0, '登记表里没有「已经不再短」的过期项（名单不许腐烂）', stale.join(', '));
}

console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  SCHGAP=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
