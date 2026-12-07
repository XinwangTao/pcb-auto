#!/usr/bin/env node
/**
 * sch-paper-gate.mjs · 图幅自动选择必须「按实测指标选对」
 *
 * 背景（2026-12-01，2026-12-07 增补 A2）
 * ------------------
 * 之前图幅是人工决定的：A3 要显式传 `args.enableA3=true` 才开，默认走 A4。
 * 但这个决定**是可测的** —— `planSchematicLayout` 是纯函数，同一份设计在三档图框上
 * 各跑一遍，比几个指标就能定：
 *
 *   1. `outside` 少者优（不能丢件）
 *   2. 块间距 ≥ 80（R3 达标）者优
 *   3. `padScale` 大者优（边距松、位号和值更清楚）
 *   4. 全平手 ⇒ 留 A4（不必无谓放大纸张）
 *   5. A3 已经「挤」时把 A2 纳入候选；A2 必须明显更松（padScale 大 0.1 或块间距大 32）才用
 *
 * 【2026-12-07：为什么这道闸门必须认识 A2】
 * 出货代码 2026-12-06 起给 58 件设计自动升 A2（A4 19 件溢出 / A3 padScale=0.26 都装不清，
 * A2 是 padScale=0.85、blockGap=80、零溢出）。闸门原来只算 A4/A3 两档，于是它对
 * 「选 A2」这件事**永远看不见** —— 一套自认为在检查图幅选择的量具，把第三档漏掉了。
 * 现在判据从源码里抽同一个 `chooseSchematicPaper()` 复算（与提取 `planSchematicLayout`
 * 同一手法），并且：
 *   · 三档图框常量也从源码读，不在这里硬编码第二份；
 *   · 选中的那档必须**零溢出**、`padScale ≥ 0.25`（否则「选中」了却画不清）；
 *   · A2 只在 A3 真的挤、且 A2 明显更松时才允许出现（阈值也从源码读）；
 *   · `args.enableA3` 的强制通道要真的生效（true→A3 / false→A4）。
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

// ── 阈值/图框：全部从源码读，不在这里写第二份判据 ────────────────────────
function numFromSrc(re, dflt) {
  const m = re.exec(src);
  return m ? Number(m[1]) : dflt;
}
const GAP_R3 = numFromSrc(/gap\s*>=\s*(\d+)\)/, 80);
// A2 的两个门槛（源码原文：c3.pad < 0.4 || c3.gap < 48；c2.pad >= pick.pad + 0.1 || c2.gap >= pick.gap + 32）
const A2_CRAMP_PAD = numFromSrc(/c3\.pad\s*<\s*([\d.]+)/, 0.4);
const A2_CRAMP_GAP = numFromSrc(/c3\.gap\s*<\s*(\d+)/, 48);
const A2_GAIN_PAD = numFromSrc(/c2\.pad\s*>=\s*pick\.pad\s*\+\s*([\d.]+)/, 0.1);
const A2_GAIN_GAP = numFromSrc(/c2\.gap\s*>=\s*pick\.gap\s*\+\s*(\d+)/, 32);
// padScale 可读性下限：标志固定尺寸 → 引脚短引出 STUB_BASE × padScale 至少 5 单位
const mBase = /const\s+STUB_BASE\s*=\s*(\d+)\s*;/.exec(fnPlan);
const STUB_BASE = mBase ? Number(mBase[1]) : 20;
const COMFORT = Math.max(0.25, 5 / STUB_BASE);

function sheetConst(name) {
  const m = new RegExp('const\\s+' + name + '\\s*=\\s*(\\{[^\\n]*\\});').exec(src);
  if (!m) return null;
  try { return new Function('return (' + m[1] + ')')(); } catch { return null; }
}
const SHEETS = { A4: sheetConst('SHEET_A4'), A3: sheetConst('SHEET_A3'), A2: sheetConst('SHEET_A2') };
if (!SHEETS.A4 || !SHEETS.A3 || !SHEETS.A2) envFail('源码里读不出 SHEET_A4 / SHEET_A3 / SHEET_A2');

const hasForce = /force\s*===\s*true/.test(src) && /force\s*===\s*false/.test(src);

console.log(`\n  R3 阈值 = ${GAP_R3}；padScale 下限 = ${COMFORT}；`
  + `A2 门槛：A3 挤 = pad<${A2_CRAMP_PAD} 或 gap<${A2_CRAMP_GAP}，`
  + `A2 更松 = pad+${A2_GAIN_PAD} 或 gap+${A2_GAIN_GAP}（全部从源码读）`);
ok(hasForce, '源码保留 args.enableA3 的 true / false 两条强制通道',
  '缺强制通道 ⇒ 出问题没法临时压回 A4');

// ── 独立复算：不调用 chooseSchematicPaper，用它该得的结果反过来核对 ──────
function pickOf(c4, c3, c2) {
  let pick = 'A4';
  if (c3.outside !== c4.outside) pick = c3.outside < c4.outside ? 'A3' : 'A4';
  else if ((c3.gap >= GAP_R3) !== (c4.gap >= GAP_R3)) pick = c3.gap >= GAP_R3 ? 'A3' : 'A4';
  else if (Math.abs(c3.pad - c4.pad) > 0.05) pick = c3.pad > c4.pad ? 'A3' : 'A4';
  const cand = pick === 'A3' ? c3 : c4;
  if (c2 && c2.outside <= cand.outside
    && (c2.pad >= cand.pad + A2_GAIN_PAD || c2.gap >= cand.gap + A2_GAIN_GAP)) pick = 'A2';
  return pick;
}

const files = fs.readdirSync(path.join(ROOT, 'designs')).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
if (!files.length) envFail('designs/ 下没有设计文件');

let n = 0;
const dist = { A4: 0, A3: 0, A2: 0 };
const bad = [];
const forceBad = [];
const forceSamples = [];
for (const f of files) {
  let D;
  try { D = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', f), 'utf8')); } catch { continue; }
  if (!D.components || !D.connections) continue;
  const comps = D.components.map((c) => ({ des: c.des, lcsc: c.lcsc }));
  const ext = comps.map((c) => geo[c.lcsc] || { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0, pins: [] });
  const sel = choose(comps, ext, D.connections, { sheets: SHEETS });
  const c4 = sel.c4, c3 = sel.c3, c2 = sel.c2;
  const fold = (c) => ({ outside: c.outside, gap: c.gap, pad: c.pad });
  n++;
  const pick = sel.pick.paper;
  dist[pick] = (dist[pick] || 0) + 1;

  // 1) 独立复算结果必须与源码同源判据一致（两套实现互相对账）
  const ref = pickOf(fold(c4), fold(c3), c2 ? fold(c2) : null);
  if (ref !== pick) bad.push(`${f.replace('.json', '')}: 期望 ${ref} 实际 ${pick}`);
  // 2) 选中的那档必须零溢出
  if (sel.pick.outside !== 0) bad.push(`${f.replace('.json', '')}:${pick} 丢 ${sel.pick.outside} 件`);
  // 3) 选中那档的边距不许压到「标志压符号」
  if (sel.pick.pad < COMFORT) bad.push(`${f.replace('.json', '')}:${pick} padScale=${sel.pick.pad}<${COMFORT}`);
  // 4) 无谓放大纸张：A4 已经达标（零溢出 + gap≥R3 + pad≥下限）却选 A3，且 A3 没有换来
  //    「padScale 明显更大」——那正是判据第 4 条「全平手留 A4」要防的。
  if (pick === 'A3' && c4.outside === 0 && c4.gap >= GAP_R3 && c4.pad >= COMFORT
    && Math.abs(c3.pad - c4.pad) <= 0.05) {
    bad.push(`${f.replace('.json', '')}:无谓放大纸张(A3)`);
  }
  // 5) A2 纪律：A3 必须真的挤，A2 必须真的更松
  if (pick === 'A2') {
    const cramped = c3.pad < A2_CRAMP_PAD || c3.gap < A2_CRAMP_GAP;
    const looser = c2 && (c2.pad >= c3.pad + A2_GAIN_PAD || c2.gap >= c3.gap + A2_GAIN_GAP);
    if (!cramped) bad.push(`${f.replace('.json', '')}:A3 不挤却选了 A2`);
    if (!looser) bad.push(`${f.replace('.json', '')}:A2 没比 A3 更松`);
  }
  // 6) 强制通道：抽 3 个设计验 true→A3 / false→A4（只验一小撮，免得 61 个设计各多跑两遍排版）
  if (forceSamples.length < 3) {
    forceSamples.push(f);
    const fA3 = choose(comps, ext, D.connections, { args: { enableA3: true }, sheets: SHEETS }).pick.paper;
    const fA4 = choose(comps, ext, D.connections, { args: { enableA3: false }, sheets: SHEETS }).pick.paper;
    if (fA3 !== 'A3' || fA4 !== 'A4') forceBad.push(`${f.replace('.json', '')}: true→${fA3} / false→${fA4}`);
  }
}

console.log('');
ok(n > 0, `复算的设计数足够（${n} 个）`, '0 个 ⇒ 读不到输入');
ok(bad.length === 0,
  `**自动选择对每个设计都选对了**（分母 ${n} 个设计；判据与出货代码同源，含 A2 纪律与零溢出）`,
  bad.slice(0, 5).join(' | '));
ok(forceBad.length === 0,
  `强制通道真的生效（分母 ${forceSamples.length} 个抽样设计：enableA3=true→A3 / false→A4）`,
  forceBad.join(' | '));
console.log(`  选择分布：A4 ${dist.A4} / A3 ${dist.A3} / A2 ${dist.A2}`);

console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  SCHPAPER=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
