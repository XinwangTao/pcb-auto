#!/usr/bin/env node
/**
 * sch-corpus-gate.mjs · 原理图排版必须在**全部真实设计**上都画得清
 *
 * 为什么需要它
 * ------------
 * `sch-layout-gate.mjs` 用几个构造样本钉住判据，但「构造样本能过」不等于
 * 「真实语料能过」。实测 2026-11-29：修好之前，`designs/mic-esp32s3-v6a-usb.json`
 * （36 件）有 **14 个器件排不上**，而当时的手写样本是绿的 —— 因为样本比真实板子稀疏。
 *
 * 这道闸门拿仓库里**全部 designs/*.json** 当语料，配上从 EDA 实量的真实符号几何
 * （`test/fixtures/symbol-geometry.json`，31 种料号），逐个跑「选图幅 + 排版」，断言：
 *
 *   1. **没有任何设计溢出图框**（`outside` 全空）—— 这是「不论简单复杂」的硬约束；
 *   2. **每个设计的边距都不需要压到 SHEET_COMFORT 以下**（不需要缩边距就装得下）
 *      —— 「装得下」不等于「画得清」，标志是固定尺寸的，边距压下去就会互相干扰；
 *   3. 每个器件都有位置；分组没有塌成一个巨组（大板）；
 *   4. 语料覆盖面足够（≥ 30 个设计），且**复杂度上界**被真的覆盖到
 *      （至少有一个 ≥ 30 件的设计，否则「复杂板也能画」没有证据）。
 *
 * 这条闸门自己也被证明过会红：把 STUB 边距改回「按排序位逐级加长」的旧模型，
 * v6a 立刻报 14 个器件溢出。
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题（缺夹具或设计目录）
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'symbol-geometry.json');
const DESIGNS = path.join(ROOT, 'designs');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}

for (const p of [SRC, FIXTURE, DESIGNS]) {
  if (!fs.existsSync(p)) { console.log('  SCHCORPUS=ENVSKIP  缺 ' + path.relative(ROOT, p)); process.exit(2); }
}

const src = fs.readFileSync(SRC, 'utf8');

/** 按花括号配对抽出一个函数（与 route-order-gate / sch-layout-gate 同一手法）。 */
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

const fnPlan = extractFunc(src, 'planSchematicLayout');
const fnPick = extractFunc(src, 'pickSheetSize');
if (!fnPlan || !fnPick) {
  console.log('  SCHCORPUS=ENVSKIP  pipeline3.js 里找不到 planSchematicLayout / pickSheetSize');
  process.exit(2);
}

// 排版函数依赖的常量必须从源码里读出来，不能照抄 —— 否则改了源码闸门不知道。
function numConst(name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*([\\d.]+)').exec(fnPlan);
  return m ? Number(m[1]) : null;
}
const K = { GAP_MIN: numConst('GAP_MIN'), STUB_BASE: numConst('STUB_BASE'), FLAG_LEN: numConst('FLAG_LEN') };
ok(K.GAP_MIN !== null && K.STUB_BASE !== null && K.FLAG_LEN !== null,
  '能从源码里读出排版常量（GAP_MIN / STUB_BASE / FLAG_LEN）', JSON.stringify(K));

// 图幅表也要从源码里读（SHEET_SIZES 是 IIFE 赋给 const 的）
const sheetBlock = /const SHEET_SIZES = \(\(\) => \{[\s\S]*?\n\}\)\(\);/.exec(src);
if (!sheetBlock) { console.log('  SCHCORPUS=ENVSKIP  找不到 SHEET_SIZES'); process.exit(2); }
const comfortM = /const SHEET_COMFORT = ([\d.]+)/.exec(src);
const COMFORT = comfortM ? Number(comfortM[1]) : 0.85;

let plan, pick;
try {
  const body = `const GAP_MIN=${K.GAP_MIN}, STUB_BASE=${K.STUB_BASE}, FLAG_LEN=${K.FLAG_LEN};\n`
    + fnPlan + '\n' + sheetBlock[0] + '\n'
    + `const SHEET_COMFORT = ${COMFORT};\n` + fnPick + '\n'
    + 'return { planSchematicLayout, pickSheetSize, SHEET_SIZES, SHEET_COMFORT };';
  // eslint-disable-next-line no-new-func
  const api = new Function(body)();
  plan = api.planSchematicLayout;
  pick = api.pickSheetSize;
  ok(typeof plan === 'function' && typeof pick === 'function', '抽出来的两个排版函数都能解析');
  ok(Object.keys(api.SHEET_SIZES).length >= 4, `图幅表覆盖 A4..A1（${Object.keys(api.SHEET_SIZES).join('/')}）`);
  // 图幅必须真的更大，否则「自动放大」是假的
  const s4 = api.SHEET_SIZES.A4, s3 = api.SHEET_SIZES.A3;
  ok(s3.x1 > s4.x1 && s3.y1 > s4.y1, 'A3 的可用区确实比 A4 大（自动放大不是空转）',
    `A4=${s4.x1 - s4.x0}x${s4.y1 - s4.y0} A3=${s3.x1 - s3.x0}x${s3.y1 - s3.y0}`);
} catch (e) {
  console.log('  SCHCORPUS=FAIL  抽取的排版代码解析失败: ' + e.message);
  process.exit(1);
}

const fx = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const GEO = fx.symbols || {};
ok(Object.keys(GEO).length >= 25, `符号几何夹具覆盖面足够（${Object.keys(GEO).length} 种料号）`);

// ── 跑全部设计 ──────────────────────────────────────────────────────
const files = fs.readdirSync(DESIGNS).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort();
ok(files.length >= 30, `语料覆盖面足够（${files.length} 个设计 ≥ 30）`);

const rows = [];
const missingGeo = new Set();
for (const f of files) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(DESIGNS, f), 'utf8')); } catch { continue; }
  const comps = (d.components || []).map((c) => ({ des: c.des, lcsc: c.lcsc }));
  if (!comps.length) continue;
  const ext = comps.map((c) => {
    const g = GEO[c.lcsc];
    if (!g) { missingGeo.add(c.lcsc); return { hw: 40, hh: 30, nL: 1, nR: 1, nT: 0, nB: 0 }; }
    return g;
  });
  const r = pick(comps, ext, d.connections || []);
  rows.push({
    f, n: comps.length, size: r.size,
    padScale: r.padScale, outside: r.outside.length,
    noPos: r.outside.filter((o) => o.why === '未排上').length,
    groups: r.groups ? r.groups.length : 0,
    maxGroup: r.groups ? Math.max(...r.groups.map((g) => g.length)) : 0,
  });
}

ok(rows.length >= 30, `实际跑到的设计数足够（${rows.length} ≥ 30）`);

// ── 1. 零溢出 ──────────────────────────────────────────────────────
const overflow = rows.filter((r) => r.outside > 0);
ok(overflow.length === 0,
  `**没有任何设计溢出图框**（分母 ${rows.length} 个设计）`,
  overflow.map((r) => `${r.f}(${r.outside})`).join(', '));

// ── 2. 边距不需要被压缩（「装得下」≠「画得清」）──────────────────────
const cramped = rows.filter((r) => r.padScale < COMFORT);
ok(cramped.length === 0,
  `**没有设计需要压缩边距**才装得下（分母 ${rows.length}，阈值 padScale ≥ ${COMFORT}）`,
  cramped.map((r) => `${r.f}(${r.size},${r.padScale})`).join(', '));

// 反向：如果只会挑 A1，说明判据太松（永远选最大的 = 没有在选）
const chosenSizes = new Set(rows.map((r) => r.size));
ok(chosenSizes.size >= 2, `确实在按需选图幅（用到 ${[...chosenSizes].sort().join('/')} 至少两种）`);

// ── 3. 每个器件都有位置 + 分组没有塌 ──────────────────────────────
ok(rows.every((r) => r.noPos === 0), '每个设计的每个器件都排上了位置',
  rows.filter((r) => r.noPos > 0).map((r) => `${r.f}(${r.noPos})`).join(', '));

// 【只对足够大的板子要求「结构可见」】实测 2026-11-29：一张 3 件的分压电路本来就
// 只有一个功能组，拿「最大组占比」去卡它是**错的断言**（会把正确的排版报成红）。
const LARGE = 20;
const large = rows.filter((r) => r.n >= LARGE);
const flat = large.filter((r) => r.maxGroup / r.n > 0.6);
ok(large.length >= 3, `足够大的板子数量足以检验分组（${large.length} 个 ≥${LARGE} 件）`);
ok(flat.length === 0,
  `大板没有塌成「一个巨组」（分母 ${large.length} 个 ≥${LARGE} 件的设计，最大组 ≤ 60%）`,
  flat.map((r) => `${r.f}(${r.maxGroup}/${r.n})`).join(', '));

// ── 4. 复杂度上界被真的覆盖 ────────────────────────────────────────
// 【阈值 25 的来历】语料组成（2026-11-29，39 个设计）：
//   28 件×1、26 件×5、20 件×1、19 件×1，其余更小。
// 28 件的那几个（mic-esp32s3-v5/v2/v3/v4）已经要上 A3 —— 是「复杂板」的实证。
// 门槛写 25 而不是 30，是因为**在干净克隆里** 36 件的 v6a 设计还没入库；
// 拿一个仓库里没有的文件当分母，会让这道闸门在别人机器上必红。等 v6a 入库后
// 应当把门槛提到 30（到那时它会自动通过，不需要改代码）。
const maxN = Math.max(...rows.map((r) => r.n));
const COMPLEX_MIN = 25;
ok(maxN >= COMPLEX_MIN,
  `语料覆盖到了复杂板（最大 ${maxN} 件 ≥ ${COMPLEX_MIN}）—— 否则「复杂板也能画」没有证据`);
const bigCount = rows.filter((r) => r.n >= 20).length;
ok(bigCount >= 3, `20 件以上的板子有 ${bigCount} 个（≥3）—— 不是靠单个样本撑起结论`);

// ── 报表 ────────────────────────────────────────────────────────────
console.log('');
console.log('  ── 最大的 8 个设计（图幅按需放大）──');
for (const r of rows.slice().sort((a, b) => b.n - a.n).slice(0, 8)) {
  console.log(`    ${r.f.slice(0, 40).padEnd(42)} ${String(r.n).padStart(3)} 件 → ${r.size}  padScale=${r.padScale}`);
}
const dist = {};
for (const r of rows) dist[r.size] = (dist[r.size] || 0) + 1;
console.log(`    图幅分布：${Object.entries(dist).map(([k, v]) => `${k}×${v}`).join('  ')}`);
console.log('');
if (missingGeo.size) {
  console.log(`  [warn] ${missingGeo.size} 个料号缺符号几何，用了退化默认值：${[...missingGeo].join(', ')}`);
}

console.log('');
const total = pass + fail;
if (!total) { console.log('  SCHCORPUS=FAIL  一条断言都没跑'); process.exit(1); }
if (fail) { console.log(`  SCHCORPUS=FAIL  ${fail} / ${total} 条断言未过`); process.exit(1); }
console.log(`  SCHCORPUS=PASS  ${total} 条断言全过（${rows.length} 个真实设计 · 最大 ${maxN} 件 · 零溢出 · 零压缩）`);
process.exit(0);
