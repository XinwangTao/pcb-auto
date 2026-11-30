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
 * （`test/fixtures/symbol-geometry.json`，31 种料号），逐个跑排版，断言：
 *
 *   1. 每个设计的**每个器件都有位置**（不许静默丢件）；
 *   2. 没有任何器件超出图框（`outside` 全空）；
 *   3. 边距不需要压到 `SHEET_COMFORT` 以下（「装得下」≠「画得清」）；
 *   4. 分组没有塌成一个巨组（大板）；
 *   5. 语料覆盖面足够，且**复杂度上界**被真的覆盖到。
 *
 * 【物理不可行的设计要单独报，不能混进「通过」的分母】
 * 单个符号本身就高于可用区 60% 时（实测 v6a 的 C2040 符号体 290×460，占 A4 可用高 65%），
 * 一张 A4 放不下两个这样的符号 —— 这是**图纸物理约束**，不是排版 bug。
 * 这类设计单独列出并要求「仍不许丢件」，但不参与「零溢出」那条断言。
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
if (!fnPlan) { console.log('  SCHCORPUS=ENVSKIP  pipeline3.js 里找不到 planSchematicLayout'); process.exit(2); }

// 排版函数依赖的常量必须从源码里读出来，不能照抄 —— 否则改了源码闸门不知道。
function numConst(name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*([\\d.]+)').exec(fnPlan);
  return m ? Number(m[1]) : null;
}
const K = { GAP_MIN: numConst('GAP_MIN'), STUB_BASE: numConst('STUB_BASE'), FLAG_EXT: numConst('FLAG_EXT') };
ok(K.GAP_MIN !== null && K.STUB_BASE !== null && K.FLAG_EXT !== null,
  '能从源码里读出排版常量（GAP_MIN / STUB_BASE / FLAG_EXT）', JSON.stringify(K));
ok(K.FLAG_EXT > 0 && K.FLAG_EXT === Math.round(K.FLAG_EXT),
  'FLAG_EXT 是正的整数（实测 netflag 图元 10×21）', String(K.FLAG_EXT));

// A4 图框：实测 0..1170 × 0..825（`sch_Primitive.getPrimitivesBBox()`），
// 可用区 = 内收边距，右下角标题栏 440×170 不许压。见 out/_probe/SCHEMATIC-LAYOUT.md。
const SHEET = { x0: 40, y0: 40, x1: 1101, y1: 756, titleBlock: { x0: 661, y1: 210 } };
const SHEET_H = SHEET.y1 - SHEET.y0;

let plan;
try {
  // eslint-disable-next-line no-new-func
  plan = new Function(
    `const GAP_MIN=${K.GAP_MIN}, STUB_BASE=${K.STUB_BASE}, FLAG_EXT=${K.FLAG_EXT};\n`
    + fnPlan + '\nreturn planSchematicLayout;')();
} catch (e) {
  console.log('  SCHCORPUS=FAIL  抽取的排版代码解析失败: ' + e.message);
  process.exit(1);
}
ok(typeof plan === 'function', '抽出来的 planSchematicLayout 能解析成函数');

const fx = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const GEO = fx.symbols || {};
ok(Object.keys(GEO).length >= 25, `符号几何夹具覆盖面足够（${Object.keys(GEO).length} 种料号）`);

// ── 跑全部设计 ──────────────────────────────────────────────────────
const files = fs.readdirSync(DESIGNS).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort();
ok(files.length >= 30, `语料覆盖面足够（${files.length} 个设计 ≥ 30）`);

const padOf = (n) => ((Number(n) || 0) > 0 ? K.STUB_BASE + K.FLAG_EXT : K.GAP_MIN);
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
  // 单个符号的最高单元占可用高度的比例 —— 判定「物理可行」。
  // 【必须用旋转后的 ext】2026-11-30：排版会把「一端接电源/地」的无源件竖放
  // （rotation=90），此时符号宽高互换；按未旋转的 ext 算高度会把竖放件算矮，
  // 「物理可行」的判定随之偏松。
  const r = plan(comps, ext, d.connections || [], SHEET);
  const rots = Array.isArray(r.rotations) ? r.rotations : [];
  const extR = ext.map((e, i) => (rots[i] === 90
    ? { hw: e.hh, hh: e.hw, nL: e.nL, nR: e.nR, nT: e.nT, nB: e.nB }
    : e));
  let tallest = 0;
  for (const e of extR) tallest = Math.max(tallest, e.hh * 2 + padOf(e.nT) + padOf(e.nB));
  rows.push({
    f, n: comps.length,
    padScale: r.padScale, gap: r.gapUsed, colGap: r.colGap,
    outside: r.outside,
    positions: r.positions,
    noPos: r.positions.filter((p) => !p).length,
    groups: r.groups.length,
    maxGroup: Math.max(...r.groups.map((g) => g.length)),
    tallestRatio: tallest / SHEET_H,
    design: d,
    rotations: rots,
  });
}

ok(rows.length >= 30, `实际跑到的设计数足够（${rows.length} ≥ 30）`);

// ── 1. 不许静默丢件（对**所有**设计都成立，含物理不可行的）──────────
const dropped = rows.filter((r) => r.noPos > 0);
ok(dropped.length === 0, '**每个设计的每个器件都排上了位置**（不许静默丢件）',
  dropped.map((r) => `${r.f}(${r.noPos})`).join(', '));

// ── 1a. 元件值可见 + 标题栏：源码级回归锁 ──────────────────────────────
// 实测 2026-11-29：原理图只显示位号、不显示值（10uF/1k）。
// `sch_PrimitiveAttribute.modify(primitiveId, {valueVisible:true})` 在**已建好的工程**
// 上确实能打开（渲染验证过），但在刚 `add()` 完的流水线里
// `getAll()` 连续 5 次返回 0 条 —— 属性什么时候落盘还没测出来。
// 所以「值真的显示出来了吗」这条**离线测不了**（离线没有画布），不能在这里断言；
// 真实构建的 `valueVisible` / `titleBlock` 日志才是证据。
//
// 但「这段代码还在不在」可以钉住 —— 否则一次重构就会把它静默删掉，
// 而所有离线闸门都是绿的（2026-11-30 就发生过：标题栏代码根本不存在，
// 没有任何闸门发现）。这里只断言**调用形状**，不断言运行结果。
{
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'pipeline3.js'), 'utf8');
  ok(/log\('valueVisible'/.test(src),
    '源码里有 valueVisible 的实现（元件值可见）—— 这条防的是静默删除，不是运行时行为');
  // 标题栏：必须用**两参** modify 写属性图元（页面 API `modifySchematicPageTitleBlock` 是死的）
  ok(/log\('titleBlock'/.test(src) && /sch_PrimitiveAttribute\.modify\(a\.primitiveId, patch\)/.test(src),
    '源码里有标题栏写入（Title/Version/Drawed/Reviewed/Part Number/Company）—— 同一把锁');
  ok(!/modifySchematicPageTitleBlock\s*\(/.test(src),
    '没有回退到死接口 modifySchematicPageTitleBlock（它返回 true 但什么都不改）');
}

// ── 1b. 栅格对齐（离线可查的硬约束）────────────────────────────────
// 为什么钉这一条：EDA 的 sch_Drc 会报 `NETOBJECTONGRID`。实测 2026-11-29
// 有 130 条 —— 引脚坐标都是 10 的倍数，而排版算出来的元件坐标是任意值。
// 原理图必须栅格对齐（既好看也能可靠连线），所以这里直接断言「所有坐标是 GRID 的倍数」，
// 不用等跑完一轮 EDA 才知道。
{
  const GRID = 10;
  const off = [];
  for (const r of rows) {
    for (const c of (r.positions || [])) {
      if (!c) continue;
      if (c.x % GRID !== 0 || c.y % GRID !== 0) { off.push(`${r.f}:${c.x},${c.y}`); break; }
    }
  }
  ok(off.length === 0, `所有排出来的元件坐标都是 ${GRID} 单位的倍数（栅格对齐）`,
    off.slice(0, 6).join(' '));
}

// ── 1b2. 器件朝向：shunt 竖放 / series 横放 ──────────────────────────
// 【为什么钉这一条】2026-11-30 实测：`sch_SourcePrimitiveComponent.add` 的
// `rotation` 是**角度**，而 2 脚无源件**默认是横的**（rotation=0 引脚在 x±20）。
// 于是本仓库之前把 20 个旁路电容/下拉电阻全画成横的 —— 图上读不出
// 「哪根是电源、哪根是信号」。专业图里「一端接电源/地」的件必须**竖着挂下去**。
//
// 这一步的代价是列变高（0402 从 60 涨到 80），所以朝向是**搜索参数**：
// 装不下时允许退化为全部横放。因此断言写成「竖放的件**必须**真的有引脚接电源/地」
// （不许凭空竖放），而不是「必须全部竖放」。
{
  const POWER = /^(GND|VSS|AGND|DGND|PGND|VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|VOUT|VREG)$/i;
  const bad = [];
  let upright = 0, total = 0;
  for (const r of rows) {
    const D = r.design;
    const rot = r.rotations || [];
    if (!rot.length) continue;
    const railPin = new Set();
    for (const c of (D.connections || [])) {
      if (Array.isArray(c) && c.length >= 3 && POWER.test(String(c[2] ?? ''))) railPin.add(String(c[0]));
    }
    const idx = new Map((D.components || []).map((c, i) => [String(c.des), i]));
    for (const des of railPin) {
      const i = idx.get(des);
      if (i == null) continue;
      total++;
      if (rot[i] === 90) upright++;
    }
    // 反向：竖放的件必须真的接电源/地
    for (let i = 0; i < rot.length; i++) {
      if (rot[i] !== 90) continue;
      const des = String((D.components || [])[i]?.des ?? '');
      if (!railPin.has(des)) bad.push(`${r.f}:${des}`);
    }
  }
  ok(bad.length === 0,
    `竖放（rotation=90）的器件**都**有引脚接电源/地（分母 ${upright} 个竖放件 / ${total} 个接地件）`,
    bad.slice(0, 6).join(' '));
  // 【不许 0/0 静默通过】读不到 rotations / design 时必须报出来，
  // 否则这条闸门对「朝向根本没生效」是瞎的（AGENTS.md 明令）。
  ok(total > 0 && upright > 0,
    `朝向规则真的跑到了（分母 ${total} 个接地件里 ${upright} 个竖放；0/0 不算通过）`,
    total === 0 ? '所有设计都没有接地件 —— 读不到输入' : '一个竖放件都没有');
}


const HUGE_RATIO = 0.60;
const feasible = rows.filter((r) => r.tallestRatio <= HUGE_RATIO);
const impossible = rows.filter((r) => r.tallestRatio > HUGE_RATIO);
ok(feasible.length >= 30, `A4 上物理可行的设计数足够（${feasible.length} / ${rows.length}）`);

// 【超出 A4 容量的设计：显式登记，不许静默】
// 这不是「白名单豁免」，是**已测量的事实**：这些设计在 A4 上排不下，原因写在这里，
// 任何人可以自己跑 `node test/sch-corpus-gate.mjs` 复算。
// 登记项必须**同时**满足：确实溢出、且原因可复算；否则下面两条断言会红。
// 【登记表现在是空的 —— 这是测量结论，不是豁免】实测 2026-11-30（这次改版之后）：
//   v6a（36 件）在 padScale=0.45 上**零溢出**，上一版登记的理由（行式装箱面积利用率
//   66.3% 仍排不下）已经不成立。根因是布局换了模型：
//   ① 边距按「会变成网络标志的引脚比例」算，而不是按符号的全部引脚 ——
//      36 件里有 20 个引脚根本没有网，给它们留标志位是白占面积；
//   ② 块是原子的（IC + 它的旁路件一起搬），块内短连线走导线，
//      而「走导线」的引脚不需要标志位。
// 于是同一个 A4 从「装不下」变成「装得下」。把条目删掉而不是放宽阈值 ——
// 名单腐烂比没有名单更糟（下一个真正超容量的设计会被这条过期豁免吞掉）。
const A4_CAPACITY_EXCEEDED = new Map([]);

const overflow = feasible.filter((r) => r.outside.length > 0);
const unexpected = overflow.filter((r) => !A4_CAPACITY_EXCEEDED.has(r.f));
ok(unexpected.length === 0,
  `**物理可行的设计里，除了已登记的超容量项，没有器件溢出**（分母 ${feasible.length} 个 / A4）`,
  unexpected.map((r) => `${r.f}(${r.outside.length})`).join(', '));
// 登记表里「语料中真的存在」的那些，必须**恰好**等于当前溢出项 —— 多一个就是没登记的回归。
// 语料里不存在的条目（比如 v6a 设计还没入库）不算腐烂，只是这份语料覆盖不到；
// 但它们必须被报出来，不能静默消失。
const registeredPresent = [...A4_CAPACITY_EXCEEDED.keys()].filter((f) => rows.some((r) => r.f === f));
ok(overflow.length === registeredPresent.length,
  `溢出项与「语料中存在的登记项」条数一致（${registeredPresent.length} 个）—— 多一个就是没登记的回归`,
  `实际溢出 ${overflow.length} 个，登记且存在 ${registeredPresent.length} 个`);
if (overflow.length) {
  console.log('');
  console.log('  ── 已登记的 A4 超容量（不是静默豁免，是测量结论）──');
  for (const r of overflow) {
    console.log(`    ${r.f}  ${r.n} 件  溢出 ${r.outside.length} 件：${r.outside.map((o) => o.des).join(',')}`);
    console.log(`      原因：${A4_CAPACITY_EXCEEDED.get(r.f) || '（未登记！）'}`);
  }
  // 登记表里的每一项都必须真的还在溢出 —— 否则就是一张会腐烂的名单
  const stale = [...A4_CAPACITY_EXCEEDED.keys()].filter((f) => !overflow.some((r) => r.f === f));
  ok(stale.length === 0, '登记表里没有「已经不再溢出」的过期项（名单不许腐烂）', stale.join(', '));
}

// 物理不可行的必须**明确列出**，不许安静地混过去
if (impossible.length) {
  console.log('');
  console.log(`  [info] ${impossible.length} 个设计的单个符号已超过 A4 可用高度的 `
    + `${Math.round(HUGE_RATIO * 100)}%（图纸物理约束，不是排版 bug）：`);
  for (const r of impossible) {
    console.log(`    ${r.f.slice(0, 44).padEnd(46)} 最高单元占 ${Math.round(r.tallestRatio * 100)}%`
      + `  padScale=${r.padScale}  溢出=${r.outside.length}`);
  }
  console.log('    这些设计需要 A3 或更大图纸；但 EDA 未暴露纸张尺寸 API（见 out/_probe/SCHEMATIC-LAYOUT.md）。');
}

// ── 3. 边距不需要被压缩到「标志压符号」──────────────────────────────
// 【阈值从几何推，不是拍脑袋】网络标志相对锚点向外延伸 FLAG_EXT 单位（实测 20），
// 而锚点离符号边只有 STUB_BASE * padScale。要让标志**不压到符号本体**，
// 需要 STUB_BASE * padScale ≥ 5 单位（引脚端点 + 一点余量）⇒ padScale ≥ 5/20 = 0.25。
// 低于这个值，标志会画在符号上 —— 那是真的看不清，不是「有点挤」。
const COMFORT = Math.max(0.25, 5 / K.STUB_BASE);
const cramped = feasible.filter((r) => r.padScale < COMFORT);
ok(cramped.length === 0,
  `**物理可行的设计都没把边距压到 ${COMFORT.toFixed(2)} 以下**（分母 ${feasible.length}；`
    + `低于它标志会压到符号本体）`,
  cramped.map((r) => `${r.f}(${r.padScale})`).join(', '));
const tightOnes = feasible.filter((r) => r.padScale < 0.85);
if (tightOnes.length) {
  console.log(`  [info] ${tightOnes.length} 个可行设计边距偏紧（padScale 0.25–0.85，可读但密）：`
    + tightOnes.map((r) => `${r.f}(${r.padScale})`).join(', '));
}

// ── 4. 分组没有塌成巨组 ────────────────────────────────────────────
// 【只对足够大的板子要求「结构可见」】实测 2026-11-29：一张 3 件的分压电路本来就
// 只有一个功能组，拿「最大组占比」去卡它是**错的断言**（会把正确的排版报成红）。
const LARGE = 20;
const large = rows.filter((r) => r.n >= LARGE);
const flat = large.filter((r) => r.maxGroup / r.n > 0.6);
ok(large.length >= 3, `足够大的板子数量足以检验分组（${large.length} 个 ≥${LARGE} 件）`);
ok(flat.length === 0,
  `大板没有塌成「一个巨组」（分母 ${large.length} 个 ≥${LARGE} 件，最大组 ≤ 60%）`,
  flat.map((r) => `${r.f}(${r.maxGroup}/${r.n})`).join(', '));
const small = rows.filter((r) => r.n < LARGE);
if (small.length) console.log(`  [info] ${small.length} 个 <${LARGE} 件的小板不参与分组断言（单一功能块本就只有一组）`);

// ── 5. 复杂度上界被真的覆盖 ────────────────────────────────────────
// 【阈值 25 的来历】语料组成（2026-11-29，39 个设计）：
//   28 件×1、26 件×5、20 件×1、19 件×1，其余更小。
// 门槛写 25 而不是 30，是因为**在干净克隆里** 36 件的 v6a 设计还没入库；
// 拿一个仓库里没有的文件当分母，会让这道闸门在别人机器上必红。
const maxN = Math.max(...rows.map((r) => r.n));
const COMPLEX_MIN = 25;
ok(maxN >= COMPLEX_MIN,
  `语料覆盖到了复杂板（最大 ${maxN} 件 ≥ ${COMPLEX_MIN}）—— 否则「复杂板也能画」没有证据`);
const bigCount = rows.filter((r) => r.n >= 20).length;
ok(bigCount >= 3, `20 件以上的板子有 ${bigCount} 个（≥3）—— 不是靠单个样本撑起结论`);

// ── 报表 ────────────────────────────────────────────────────────────
console.log('');
console.log('  ── 最大的 8 个设计 ──');
for (const r of rows.slice().sort((a, b) => b.n - a.n).slice(0, 8)) {
  console.log(`    ${r.f.slice(0, 40).padEnd(42)} ${String(r.n).padStart(3)} 件  `
    + `padScale=${String(r.padScale).padEnd(4)}  最高单元 ${Math.round(r.tallestRatio * 100)}%`
    + `  溢出=${r.outside.length}`);
}
console.log('');
if (missingGeo.size) {
  console.log(`  [warn] ${missingGeo.size} 个料号缺符号几何，用了退化默认值：${[...missingGeo].join(', ')}`);
}

console.log('');
const total = pass + fail;
if (!total) { console.log('  SCHCORPUS=FAIL  一条断言都没跑'); process.exit(1); }
if (fail) { console.log(`  SCHCORPUS=FAIL  ${fail} / ${total} 条断言未过`); process.exit(1); }
console.log(`  SCHCORPUS=PASS  ${total} 条断言全过（${rows.length} 个真实设计 · 最大 ${maxN} 件`
  + ` · ${feasible.length} 个 A4 可行全部零溢出零压缩 · ${impossible.length} 个物理不可行已列明）`);
process.exit(0);
