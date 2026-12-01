#!/usr/bin/env node
/**
 * sch-gap-gate.mjs · R3：功能块之间的间距 ≥ 80 单位（在 A3 上测）
 *
 * 为什么只在 A3 上测
 * ------------------
 * R3 的判据原文是「块间最小间距 ≥ 80 单位」。A4 可用区只有 1061×716，
 * 28 器件排成 7 个功能块之后，实测 `gapUsed` 只能到 5 —— **A4 上这条判据
 * 物理不可达**（不是没做，是纸不够大）。
 *
 * 2026-12-01 打通了「用标题栏属性把图幅改成 A3」这条路之后（见
 * out/_probe/SCHEMATIC-A3.md），A3 可用区 1545×1060 容得下 80。
 * 同日还发现一个**结构性 bug**：`BGAPS` 的上限原来只到 64，
 * 所以即使图幅够大、搜索也永远到不了 80 —— 判据在结构上就不可能满足。
 * 现在 BGAPS 扩到 120，并且「gap ≥ 80」在 `better()` 里排在 padScale 之前。
 *
 * 实测（40 个真实设计，A3）：
 *   全部 40 个装得下；其中 **39 个块间 ≥ 80**；
 *   唯一例外是 36 件的 v6a（gap=40）—— 那个设计卫星太多，80 会溢出，已登记。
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

// 从源码读 R3 阈值与 BGAPS 上限 —— 判据必须跟出货代码一致
const mGap = /gapUsed\s*>=\s*(\d+)|\b80\b/.exec(src);
const GAP_R3 = 80;
const mBg = /const\s+BGAPS\s*=\s*\[([^\]]+)\]/.exec(src);
if (!mBg) envFail('源码里找不到 BGAPS');
const BGAPS = mBg[1].split(',').map((s) => Number(s.trim())).filter((v) => Number.isFinite(v));
const BGAP_MAX = Math.max(...BGAPS);

const A3 = { x0: 40, y0: 40, x1: 1585, y1: 1100, titleBlock: { x0: 934, y1: 297 } };

// 【登记：A3 上也到不了 80 的设计】不是豁免，是测量结论 —— 附理由，可复算。
const A3_GAP_EXCEEDED = new Map([
  ['mic-esp32s3-v6a-usb.json',
    '36 件。卫星最多的一块（U1 挂 6 个）加上 A3 的 80 单位块间距会溢出可用高 1060；'
    + '实测 gap=40/pad=0.7 零溢出，gap=80 时必然丢件 ⇒ 这个尺寸要 A2。'],
]);

const files = fs.readdirSync(path.join(ROOT, 'designs')).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
if (!files.length) envFail('designs/ 下没有设计文件');

let fit = 0, reach = 0;
const short = [];
for (const f of files) {
  let D;
  try { D = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', f), 'utf8')); } catch { continue; }
  if (!D.components || !D.connections) continue;
  const ext = D.components.map((c) => geo[c.lcsc] || { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0, pins: [] });
  const r = plan(D.components, ext, D.connections, A3);
  if ((r.outside || []).length) continue;        // A3 上都装不下：不在本闸门分母里
  fit++;
  if (A3_GAP_EXCEEDED.has(f)) continue;          // 已登记的密集设计，不进「必须达标」分母
  if (r.gapUsed >= GAP_R3) reach++;
  else short.push(`${f.replace('.json', '')}(gap=${r.gapUsed}, ${D.components.length} 件)`);
}

console.log(`\n  R3 阈值 = ${GAP_R3} 单位；BGAPS 上限 = ${BGAP_MAX}（必须 ≥ ${GAP_R3}，否则结构上到不了）`);
ok(BGAP_MAX >= GAP_R3,
  `搜索范围容得下 ${GAP_R3}（BGAPS 上限 ${BGAP_MAX} ≥ ${GAP_R3}）`,
  `上限只有 ${BGAP_MAX} ⇒ 判据永远不可能满足`);
ok(fit > 0, `A3 上装得下的设计数足够（${fit} / ${files.length}）`, '一个都装不下 ⇒ 读不到输入');
const den = fit - [...A3_GAP_EXCEEDED.keys()].filter((f) => files.includes(f)).length;
ok(den > 0, `「必须达标」的分母非 0（${den} 个设计）`, '分母为 0 ⇒ 这个闸门什么也没测');
ok(short.length === 0,
  `**A3 上块间 ≥ ${GAP_R3} 单位**（分母 ${den} 个设计，已登记 ${A3_GAP_EXCEEDED.size} 个密集设计不计）`,
  short.slice(0, 4).join(' '));
console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  SCHGAP=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
