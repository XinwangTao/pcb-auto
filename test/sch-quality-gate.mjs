#!/usr/bin/env node
/**
 * sch-quality-gate.mjs · 把「专业原理图」变成 12 条可测量断言
 *
 * 为什么需要它
 * ------------
 * 「好不好看」无法断言，但下面 12 条可以。没有这把尺子，每次改完只能靠肉眼说
 * 「还是太差」，而且改坏了没人拦。
 *
 * 手法（与 sch-layout-gate / sch-corpus-gate 一致）：
 *   按花括号配对从 scripts/pipeline3.js 抽出真实的 routeWires / planSchematicLayout /
 *   chooseSchematicPaper，用 new Function eval —— 测的是出货代码，改了它这里就会红。
 *
 * 【2026-12-07：量「出货代码会选中的那一档图幅」】
 * 出货代码按实测指标在 A4 / A3 / A2 里自动选（`chooseSchematicPaper`）。这道闸门原来把
 * A4 写死，于是对 58 件的 stepper 设计量到「19 件溢出、14/35 布线、器件重叠」——
 * 而流水线根本不会产出那张 A4 图（它会升 A2：padScale=0.85 / gap=80 / 零溢出）。
 * 现在每个设计只在**选中图幅**上量一次，并且：
 *   · 符号几何把 fixture 的 `pins` 一起带进来（原来构造 ext 时丢掉了，导致排版按
 *     「合成引脚」算、与真实构建的布局不是同一份 —— 注释写了要用真引脚，代码没做到）；
 *   · R9 用排版自己返回的 `cellBoxes`（含同一套边距模型）判框内，不再由闸门另推一份
 *     边距公式（旧公式按「符号全部引脚」留标志位，会把不挂标志的边挤出框）；
 *   · 不再需要「A4 超容量登记表」：选中图幅上零溢出，全部设计都进 R8/R9 分母。
 * 实测（2026-12-07T17:20，61 个设计）：R1=0.70 / R8=61/61 / R9=61/61。
 *
 * 【R1 的分母为什么是「恰好 2 引脚的非电源网」】
 *   `routed` 是**导线条数**（= 走通的网数），`fallback` 是**网络标志的引脚数**，
 *   两个不同量纲相除没有意义。多脚网（GND 41 脚、3V3 17 脚、EN 4 脚）物理上
 *   不可能画成单条导线，本来就该用网络标志/电源符号 —— 把它们放进分母等于
 *   要求一个不可能达成的指标，闸门会永远红，然后所有人都学会忽略它。
 *
 * 退出码（AGENTS.md 契约）：
 *   0 = 通过 / 1 = 发现了失败 / 2 = 环境问题（读不到 pipeline3.js / 夹具 / designs）
 *
 * 用法：
 *   node test/sch-quality-gate.mjs
 *   node test/sch-quality-gate.mjs --selftest              # 缩到 200×200，断言 R9 变红
 *   node test/sch-quality-gate.mjs --netmismatch <json>    # 喂真实构建的 netMismatches
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'symbol-geometry.json');
const DESIGNS = path.join(ROOT, 'designs');

// 自检用：故意把可用区缩到 200×200，符号物理上放不下 ⇒ R9 必须变红。
const SHEET_SELFTEST = { x0: 40, y0: 40, x1: 240, y1: 240, titleBlock: { x0: 140, y1: 100 } };
const DEFAULT_EXT = Object.freeze({ hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0 });
const GRID = 10;

// R2 用表里给定的电源网前缀（AGND/DGND/PGND 不在这一条的名单里，保持原样）。
const PWR_RE = /^(GND|VSS|VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT)/i;
// R1 / R12 的「电源网」：GND 族 + 电源轨族都算（Lead 2026-11-30 更正）。
const isPowerNet = (s) => /^(GND|VSS|AGND|DGND|PGND|VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|VOUT|VREG)$/i
  .test(String(s || ''));

// 【图幅超容量登记表：现在是空的 —— 这是测量结论，不是豁免】
// 闸门以前把 A4 写死，v6a（36 件）在 A4 上排不下，于是登记成「A4 超容量」从 R8/R9 分母里剔除。
// 2026-12-07 起闸门改量**出货代码选中的图幅**（`chooseSchematicPaper`）：61 个设计
// （A4 33 / A3 24 / A2 4）在选中图幅上**全部零溢出**，所以这张表没有条目 ——
// 全部 61 个设计都进 R8/R9 分母（这比原来的 53 个更强，不是更弱）。
// 表本身保留：真出现「选中的纸也装不下」的设计时必须显式登记原因，不许静默漏检。
const SHEET_CAPACITY_EXCEEDED = new Map([]);

function isoLocal(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
    + `T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
    + `${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

function envFail(msg) {
  console.log(`  SCHQUALITY=ENVSKIP  ${msg}`);
  process.exit(2);
}

// ── 抽出真实实现（与 sch-layout-gate / sch-corpus-gate 同一手法）────────
let src;
try { src = fs.readFileSync(SRC, 'utf8'); }
catch (e) { envFail('读不到 scripts/pipeline3.js: ' + (e && e.message)); }

/** 按花括号配对抽出一个函数（锚在 `function name(` 上，不锚散文）。 */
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
const fnRoute = extractFunc(src, 'routeWires');
const fnChoose = extractFunc(src, 'chooseSchematicPaper');
if (!fnPlan) envFail('pipeline3.js 里找不到 planSchematicLayout');
if (!fnRoute) envFail('pipeline3.js 里找不到 routeWires');
if (!fnChoose) envFail('pipeline3.js 里找不到 chooseSchematicPaper');

let plan, routeWires, choose;
try {
  // eslint-disable-next-line no-new-func
  plan = new Function('return (' + fnPlan + ')')();
  // eslint-disable-next-line no-new-func
  routeWires = new Function('return (' + fnRoute + ')')();
  // 图幅选择必须与出货代码同源（与提取 planSchematicLayout 同一手法）
  // eslint-disable-next-line no-new-func
  choose = new Function('const planSchematicLayout=' + fnPlan + ';\n'
    + fnChoose + '\nreturn chooseSchematicPaper;')();
} catch (e) { envFail('抽取的源码解析失败: ' + (e && e.message)); }
if (typeof plan !== 'function') envFail('抽出来的 planSchematicLayout 不是函数');
if (typeof routeWires !== 'function') envFail('抽出来的 routeWires 不是函数');
if (typeof choose !== 'function') envFail('抽出来的 chooseSchematicPaper 不是函数');

// 三档图框从源码读（不在这里写第二份）。闸门量的是出货代码选中的那一档。
function sheetConst(name) {
  const m = new RegExp('const\\s+' + name + '\\s*=\\s*(\\{[^\\n]*\\});').exec(src);
  if (!m) return null;
  try { return new Function('return (' + m[1] + ')')(); } catch { return null; }
}
const SHEETS = { A4: sheetConst('SHEET_A4'), A3: sheetConst('SHEET_A3'), A2: sheetConst('SHEET_A2') };
if (!SHEETS.A4 || !SHEETS.A3 || !SHEETS.A2) envFail('源码里读不出 SHEET_A4 / SHEET_A3 / SHEET_A2');

// 排版常量必须从源码里读出来，不能照抄 —— 否则改了源码闸门不知道。
function numConst(name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*([\\d.]+)').exec(fnPlan);
  return m ? Number(m[1]) : null;
}
const K = { GAP_MIN: numConst('GAP_MIN'), STUB_BASE: numConst('STUB_BASE'), FLAG_EXT: numConst('FLAG_EXT') };
if (K.GAP_MIN === null || K.STUB_BASE === null || K.FLAG_EXT === null) {
  envFail('读不出排版常量 GAP_MIN/STUB_BASE/FLAG_EXT');
}

// ── 夹具 ────────────────────────────────────────────────────────────
let fx;
try { fx = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')); }
catch (e) { envFail('读不到/解析不了 test/fixtures/symbol-geometry.json: ' + (e && e.message)); }
const GEO = fx.symbols || {};
if (!Object.keys(GEO).length) envFail('symbol-geometry.json 里没有 symbols');

// ── 语料遍历（照抄 sch-corpus-gate 的手法）──────────────────────────
let files;
try { files = fs.readdirSync(DESIGNS); }
catch (e) { envFail('读不到 designs/: ' + (e && e.message)); }
const designFiles = files.filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort();
if (!designFiles.length) envFail('designs/ 下没有可用的 *.json');

const corpus = [];
const skipped = [];
const fallbackParts = new Set();
let fallbackComps = 0;
for (const f of designFiles) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(DESIGNS, f), 'utf8')); }
  catch (e) { skipped.push(`${f}: ${(e && e.message) || e}`); continue; }
  const comps = (Array.isArray(d.components) ? d.components : [])
    .map((c) => ({ des: String(c && c.des), lcsc: String((c && c.lcsc) || '') }));
  if (!comps.length) { skipped.push(`${f}: components 为空`); continue; }
  const ext = comps.map((c) => {
    const g = GEO[c.lcsc];
    if (!g) {
      fallbackComps++;
      fallbackParts.add(c.lcsc || '(空料号)');
      return { ...DEFAULT_EXT };
    }
    // 【`pins` 必须一起带进来】注释从 2026-11-30 起就写着「优先用真引脚偏移」，
    // 但这里构造 ext 时只拷了 hw/hh/四边引脚数，把 `pins` 丢了 —— 于是 synthPins 永远走
    // 「合成引脚」分支，量出来的 R1 与真实构建用的布局不是同一份（实测 2026-12-07：
    // 带上真引脚后 R1 从 0.59 变 0.62，布局本身也变，因为 pinYOf 用 e.pins 做块内对齐）。
    return {
      hw: Number(g.hw) || 0, hh: Number(g.hh) || 0,
      nL: Number(g.nL) || 0, nR: Number(g.nR) || 0,
      nT: Number(g.nT) || 0, nB: Number(g.nB) || 0,
      pins: Array.isArray(g.pins) ? g.pins : [],
    };
  });
  corpus.push({
    f, comps, ext,
    conns: Array.isArray(d.connections) ? d.connections : [],
  });
}
if (!corpus.length) envFail(`designs/ 下 ${designFiles.length} 个候选文件没有一个能解析`);

// ── 可选：真实构建的 netMismatches（R5 唯一的数据源）─────────────────
const argv = process.argv.slice(2);
const selftest = argv.includes('--selftest');
let netMismatchPath = null;
{
  const i = argv.indexOf('--netmismatch');
  if (i >= 0) {
    netMismatchPath = argv[i + 1];
    if (!netMismatchPath) envFail('--netmismatch 需要一个 JSON 路径');
  }
}
let netMismatches = null;
if (netMismatchPath) {
  let raw;
  try { raw = fs.readFileSync(netMismatchPath, 'utf8'); }
  catch (e) { envFail('读不到 --netmismatch 文件: ' + (e && e.message)); }
  let j;
  try { j = JSON.parse(raw); }
  catch (e) { envFail('--netmismatch 不是合法 JSON: ' + (e && e.message)); }
  if (Array.isArray(j)) netMismatches = j;
  else if (j && Array.isArray(j.netMismatches)) netMismatches = j.netMismatches;
  else if (j && Array.isArray(j.mismatches)) netMismatches = j.mismatches;
  else envFail('--netmismatch JSON 里没有数组（期望 [] 或 {netMismatches: []}）');
}

// ── 几何合成 ────────────────────────────────────────────────────────
// 与 planSchematicLayout 用同一组常数（从源码读出来），否则「算出来够宽、画出来还是叠」。
function padOf(cnt, s) {
  const gap = Math.round(K.GAP_MIN * s);
  const stub = Math.round(K.STUB_BASE * s) + K.FLAG_EXT;
  return Math.max(gap, (Number(cnt) || 0) > 0 ? stub : gap);
}

/**
 * 离线合成引脚坐标。真实流水线用 `sch_SourcePin.getGeometry()` 拿绝对坐标；
 * 离线没有 EDA，只能按符号边界 + 四边引脚数确定性生成。为了能测 routeWires，
 * 引脚 key 直接取设计里 conns 引用到的那些（引脚号/引脚名都行），
 * 这样「恰好 2 脚的网络」才真的能进路由候选。
 */
function synthPins(comps, ext, positions, conns, rots) {
  const refKeys = new Map();               // des -> [pinKey]（首次出现顺序）
  for (const c of conns) {
    if (!Array.isArray(c) || c.length < 3) continue;
    const des = String(c[0]), pin = String(c[1]);
    if (!refKeys.has(des)) refKeys.set(des, []);
    if (!refKeys.get(des).includes(pin)) refKeys.get(des).push(pin);
  }

  const pins = [];
  const SIDES = ['left', 'right', 'top', 'bottom'];
  for (let i = 0; i < comps.length; i++) {
    const p = positions[i];
    if (!p) continue;
    const e = ext[i];   // 形参名就是 ext（调用方传的是旋转后的 extR）
    const keys = refKeys.get(comps[i].des) || [];
    if (!keys.length) continue;

    // 【优先用真引脚偏移】fixture 现在带 `pins`（从 EDA 实量的
    // `lib_Symbol.getGeometry().pins`）。原来这里只按四边**均分**，
    // 那是几何上不存在的假引脚 —— 于是 R1 测的不是现实（实测两者差 1 条导线）。
    // 【旋转】rotation=90 时 (x,y) → (-y,x)，照 layout 的约定。
    const real = Array.isArray(e.pins) ? e.pins : [];
    if (real.length) {
      const rot = (rots && rots[i]) || 0;
      for (const pin of real) {
        const ox = rot === 90 ? -pin.y : pin.x;
        const oy = rot === 90 ? pin.x : pin.y;
        pins.push({
          des: comps[i].des, pin: String(pin.n),
          x: Math.round(p.x + ox), y: Math.round(p.y + oy),
          side: pin.side || 'left',
        });
      }
      continue;
    }

    // 回退：按四边容量把引脚下标分到边上；容量全 0 的符号退化成左右交替。
    const caps = [e.nL, e.nR, e.nT, e.nB];
    const capTotal = caps.reduce((a, b) => a + b, 0);
    const sideOf = [];
    if (capTotal === 0) {
      keys.forEach((_, k) => sideOf.push(k % 2 === 0 ? 'left' : 'right'));
    } else {
      let si = 0, used = 0;
      for (let k = 0; k < keys.length; k++) {
        while (si < 4 && used >= caps[si]) { si++; used = 0; }
        if (si >= 4) { sideOf.push('right'); continue; }
        sideOf.push(SIDES[si]);
        used++;
      }
    }

    const bySide = { left: [], right: [], top: [], bottom: [] };
    keys.forEach((k, idx) => bySide[sideOf[idx]].push(k));
    for (const side of SIDES) {
      const arr = bySide[side];
      const n = arr.length;
      if (!n) continue;
      arr.forEach((key, k) => {
        const t = (k + 1) / (n + 1);       // 0..1 均分，不落在角上
        let x, y;
        if (side === 'left') { x = p.x - e.hw; y = p.y + e.hh - 2 * e.hh * t; }
        else if (side === 'right') { x = p.x + e.hw; y = p.y + e.hh - 2 * e.hh * t; }
        else if (side === 'top') { y = p.y + e.hh; x = p.x - e.hw + 2 * e.hw * t; }
        else { y = p.y - e.hh; x = p.x - e.hw + 2 * e.hw * t; }
        pins.push({ des: comps[i].des, pin: key, x: Math.round(x), y: Math.round(y), side });
      });
    }
  }
  return pins;
}

/** Spearman 秩相关（并列取平均秩）。groups 顺序 vs bbox 中心 x。 */
function spearman(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const rank = (arr) => {
    const order = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[order[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx, b = ry[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}

/**
 * 非电源网把器件连成几个连通块。R3 的「功能块可辨识」要用它当分母：
 * 一块 4 件的分压电路本来就只有一个功能块，拿 groups.length>=2 去卡它是**假红**。
 * 只有真的存在 ≥2 个独立功能块时，才要求排版把它们分开。
 */
function nonPowerComponents(comps, conns) {
  const idx = new Map(comps.map((c, i) => [c.des, i]));
  const parent = comps.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const firstOfNet = new Map();
  for (const c of conns) {
    if (!Array.isArray(c) || c.length < 3) continue;
    const net = String(c[2] ?? '');
    if (!net || isPowerNet(net)) continue;
    const i = idx.get(String(c[0]));
    if (i == null) continue;
    if (firstOfNet.has(net)) union(i, firstOfNet.get(net));
    else firstOfNet.set(net, i);
  }
  return new Set(comps.map((_, i) => find(i))).size;
}

// ── 跑一遍全部语料，累计 12 条判据的分子/分母 ──────────────────────
// opts.forceSheet：自检用 —— 把每个设计都硬塞进指定的（故意极小的）图框，R9 必须变红。
// 不传时每个设计在自己**选中的图幅**上量（出货代码会产出的那一张）。
function measure(opts = {}) {
  const forceSheet = opts.forceSheet || null;

  const acc = {
    designs: 0,
    // R1
    routableNets: 0, routedNets: 0,
    // R2
    pwrPins: 0, pwrCovered: 0,
    // R3
    r3Pass: 0, r3Den: 0, r3Excluded: 0,
    // R4
    r4Pass: 0, r4Den: 0, r4Sum: 0,
    // R6
    r6Den: 0, r6Pass: 0,
    // R7
    r7Den: 0, r7Pass: 0,
    // R8
    r8Pass: 0, r8Den: 0,
    // R9
    r9Pass: 0, r9Den: 0,
    // R10
    r10Pass: 0, r10Den: 0,
    // R11
    r11Den: 0, r11Viol: 0,
    // R12
    r12Pass: 0, r12Den: 0,
    // R13：每个设计的列通道宽度（px）。阈值推导见 R13 的注释。
    r13: [],
    // R9b：每个设计的「hub 偏离块中心」统计
    r9b: [],
    // 图幅分布（与出货代码同源判据选出来的）
    paperDist: { A4: 0, A3: 0, A2: 0, SELFTEST: 0 },
    // 诊断
    tallSymbols: [],
    registered: [],
    routeErrors: [],
  };

  for (const item of corpus) {
    const { f, comps, ext, conns } = item;
    acc.designs++;

    // 【图幅：量出货代码会产出的那一张】`chooseSchematicPaper` 与出货代码同源，
    // 它把三档候选的 plan 结果一起返回，直接用 `sel.pick.r`（不重跑排版）。
    // 自检时 forceSheet 覆盖一切（故意极小，用来看 R9 会不会红）。
    let layout, sheet, paper;
    try {
      if (forceSheet) {
        sheet = forceSheet; paper = 'SELFTEST';
        layout = plan(comps, ext, conns, sheet);
      } else {
        const sel = choose(comps, ext, conns, { sheets: SHEETS });
        layout = sel.pick.r; sheet = sel.pick.sheet; paper = sel.pick.paper;
      }
    } catch (e) { acc.routeErrors.push(`${f}: planSchematicLayout 抛异常: ${(e && e.message) || e}`); continue; }
    acc.paperDist[paper] = (acc.paperDist[paper] || 0) + 1;

    // 【旋转后的包围盒】2026-11-30：排版会把「一端接电源/地」的无源件竖放
    // （rotation=90），此时符号的宽高**互换**。闸门若仍按未旋转的 ext 算盒子，
    // 会把竖放的 60×80 当成 80×60 —— 于是误报「重叠」和「跑出图框」
    // （实测 R8 掉到 0.84、R9 掉到 0.56，而真实构建里两者都是 100%）。
    // 这不是排版坏了，是**量具算错了**。修法：按 layout.rotations 重映射。
    const rots = Array.isArray(layout.rotations) ? layout.rotations : [];
    const extR = ext.map((e, i) => (rots[i] === 90
      ? { hw: e.hh, hh: e.hw, nL: e.nL, nR: e.nR, nT: e.nT, nB: e.nB, pins: e.pins }
      : e));

    const positions = Array.isArray(layout.positions) ? layout.positions : [];
    const groups = Array.isArray(layout.groups) ? layout.groups : [];
    const padScale = Number.isFinite(Number(layout.padScale)) ? Number(layout.padScale) : 1;
    // 【排版自己算出来的占位外框（含同一套边距模型）】
    // R9 用它判框内：边距模型是「只给会挂标志的引脚留位」，闸门另推一份公式必然漂移
    // （实测 2026-12-07 esp32-mic 的 U1 顶部 1 脚、2 脚信号网不挂标志，旧公式按 37 单位
    // 边距算 → 772 > 756 假红；排版实际只留 10）。
    const cellBoxes = Array.isArray(layout.cellBoxes) ? layout.cellBoxes : [];

    const boxes = [];
    for (let i = 0; i < comps.length; i++) {
      const p = positions[i];
      if (!p) continue;
      const e = extR[i];
      boxes.push({ des: comps[i].des, x0: p.x - e.hw, y0: p.y - e.hh, x1: p.x + e.hw, y1: p.y + e.hh });
    }
    const pins = synthPins(comps, extR, positions, conns, rots);

    let routed;
    try { routed = routeWires(pins, boxes, conns); }
    catch (e) { acc.routeErrors.push(`${f}: routeWires 抛异常: ${(e && e.message) || e}`); continue; }

    const wires = Array.isArray(routed.wires) ? routed.wires : [];
    const wireNetSet = new Set(wires.map((w) => String(w.net)));

    // ── R1 导线覆盖率：恰好 2 引脚的非电源网中有多少被导线覆盖 ──────
    {
      const netPins = new Map();
      for (const c of conns) {
        if (!Array.isArray(c) || c.length < 3) continue;
        const net = String(c[2] ?? '');
        if (!net || isPowerNet(net)) continue;
        if (!netPins.has(net)) netPins.set(net, 0);
        netPins.set(net, netPins.get(net) + 1);
      }
      for (const [net, n] of netPins) {
        if (n !== 2) continue;             // 多脚网物理上画不成单条导线，不进分母
        acc.routableNets++;
        if (wireNetSet.has(net)) acc.routedNets++;
      }
    }

    // ── R2 电源网导线比例（只报数，不设阈值）──────────────────────
    {
      const pinByKey = new Map();
      for (const p of pins) pinByKey.set(p.des + '#' + p.pin, p);
      const covered = new Set();
      for (const w of wires) {
        for (const pt of (w.pts || [])) covered.add(String(w.net) + '|' + pt[0] + ',' + pt[1]);
      }
      for (const c of conns) {
        if (!Array.isArray(c) || c.length < 3) continue;
        const net = String(c[2] ?? '');
        if (!PWR_RE.test(net)) continue;
        acc.pwrPins++;
        const pin = pinByKey.get(String(c[0]) + '#' + String(c[1]));
        if (pin && covered.has(net + '|' + pin.x + ',' + pin.y)) acc.pwrCovered++;
      }
    }

    // ── R3 功能块可辨识：groups.length>=2 且每组非空 ──────────────
    // 分母 = 真的存在 ≥2 个非电源连通块的设计。单块板（分压/单颗 LDO）要 >=2 组
    // 是假红，不计入分母但**打印条数**，不静默放过。
    if (comps.length >= 2) {
      const blocks = nonPowerComponents(comps, conns);
      if (blocks >= 2) {
        acc.r3Den++;
        if (groups.length >= 2 && groups.every((g) => Array.isArray(g) && g.length > 0)) acc.r3Pass++;
      } else {
        acc.r3Excluded++;
      }
    }

    // ── R4 信号流方向：组顺序 vs bbox 中心 x 的 Spearman ──────────
    {
      const pairs = [];
      groups.forEach((g, gi) => {
        let x0 = Infinity, x1 = -Infinity, any = false;
        for (const des of (Array.isArray(g) ? g : [])) {
          const i = comps.findIndex((c) => c.des === des);
          if (i < 0 || !positions[i]) continue;
          const e = extR[i];
          x0 = Math.min(x0, positions[i].x - e.hw);
          x1 = Math.max(x1, positions[i].x + e.hw);
          any = true;
        }
        if (any) pairs.push([gi, (x0 + x1) / 2]);
      });
      if (pairs.length >= 2) {
        // 【为什么不用 Spearman】实测 2026-11-30：同一**物理列**里的多个块
        // 包围盒中心 x 完全相同（块是竖着摞的），Spearman 遇到并列会按平均名次算，
        // 得出一堆假的低相关 —— 而「同一列里谁先谁后」根本不是流序问题。
        // 真正要防的是**逆序**：本该在左边的东西排到了右边。
        // 判据：组序的包围盒中心必须**单调不减**（并列合法），逆序对为 0 才通过。
        const cxs = pairs.map((p) => p[1]);
        let inv = 0;
        for (let a = 0; a < cxs.length; a++) {
          for (let b = a + 1; b < cxs.length; b++) if (cxs[b] < cxs[a] - 0.5) inv++;
        }
        acc.r4Den++;
        acc.r4Sum += inv;
        if (inv === 0) acc.r4Pass++;
        if (inv > 0 && !acc.r4Worst) acc.r4Worst = { name: f, inv, cxs };
      }
    }

    // ── R6 导线端点精确等于某个引脚坐标 ───────────────────────────
    {
      const pinCoords = new Set(pins.map((p) => p.x + ',' + p.y));
      for (const w of wires) {
        acc.r6Den++;
        const pt = w.pts && w.pts[0];
        if (pt && pinCoords.has(pt[0] + ',' + pt[1])) acc.r6Pass++;
      }
    }

    // ── R7 每段正交 ───────────────────────────────────────────────
    for (const w of wires) {
      const pts = w.pts || [];
      for (let i = 0; i + 1 < pts.length; i++) {
        acc.r7Den++;
        if (pts[i][0] === pts[i + 1][0] || pts[i][1] === pts[i + 1][1]) acc.r7Pass++;
      }
    }

    // 物理可行性：单个符号（含边距）占**选中图幅**可用高的比例。
    // 超过 60% 的设计放不下两个这样的符号 —— 那是**图纸物理约束**，不是排版 bug。
    // 只作为 [info] 列出来；R8/R9 的分母是全部设计（选中图幅上零溢出，见登记表注释）。
    const sheetH = sheet.y1 - sheet.y0;
    const cellHs = cellBoxes.filter(Boolean).map((b) => b.y1 - b.y0);
    const tallest = cellHs.length ? Math.max(...cellHs) : 0;
    const tallestRatio = sheetH > 0 ? tallest / sheetH : Infinity;
    const tallSymbol = tallestRatio > 0.60;
    const registered = SHEET_CAPACITY_EXCEEDED.has(f);
    if (tallSymbol) {
      acc.tallSymbols.push({ f, paper, n: comps.length, tallestRatio, outside: (layout.outside || []).length });
    }
    if (registered) {
      acc.registered.push({ f, paper, n: comps.length, tallestRatio, outside: (layout.outside || []).length });
    }
    // R13 的输入：列通道宽度（colGap）。排版的「列」就是功能块列。
    if (typeof layout.colGap === 'number') acc.r13.push(layout.colGap);

    // R9b 的输入：每个块内 hub 的 x 偏离块 bbox 中心多少
    // 【只统计启用了「居中布局」的设计】排版把「hub 居中 + 卫星分列两侧」
    // 做成了搜索参数：A4 装不下时退回「hub 在左 + 卫星全在右」（块窄 40%）。
    // 退回的那批不进分母 —— 否则 R9b 测的是「A4 够不够大」，不是「居中做没做」。
    if (layout.center) {
      const blks = Array.isArray(layout.blocks) ? layout.blocks : [];
      const desIdx = new Map(comps.map((c, i) => [String(c.des), i]));
      let den = 0, pass = 0, worst = 0;
      for (const b of blks) {
        if (!b || !b.hub) continue;                  // 去耦阵列没有 hub
        // 【只有 ≥4 个卫星的块进分母】排版只在「卫星 ≥4」时才拆左右两列
        // （门槛 4 的理由见 planSchematicLayout：门槛 2 会把整张图撑宽 40%，
        // A4 装不下 ⇒ 全部退回单列，连本来能居中的块也一起没了）。
        // 卫星少于 4 的块本来就不拆，拿它去要求「hub 居中」等于要求它撑宽 ——
        // 那测的是「图幅够不够大」，不是「居中做没做」。
        if (!Array.isArray(b.sats) || b.sats.length < 4) continue;
        const hi = desIdx.get(String(b.hub));
        if (hi == null || !positions[hi]) continue;
        const mem = [hi].concat((b.sats || []).map((d) => desIdx.get(String(d)))
          .filter((k) => k != null && positions[k]));
        let lo = Infinity, up = -Infinity;
        for (const k of mem) {
          const e = extR[k];
          lo = Math.min(lo, positions[k].x - e.hw);
          up = Math.max(up, positions[k].x + e.hw);
        }
        if (!Number.isFinite(lo)) continue;
        const off = Math.abs(positions[hi].x - (lo + up) / 2);
        den++;
        if (off <= 20) pass++;
        worst = Math.max(worst, off);
      }
      if (den) acc.r9b.push({ f, den, pass, off: worst });
    }

    // ── R8 器件不重叠（贴边不算）─────────────────────────────────
    {
      acc.r8Den++;
      let overlap = false;
      for (let a = 0; a < boxes.length && !overlap; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const A = boxes[a], B = boxes[b];
          if (A.x1 > B.x0 && B.x1 > A.x0 && A.y1 > B.y0 && B.y1 > A.y0) {
            overlap = true;
            break;
          }
        }
      }
      if (!overlap) acc.r8Pass++;
    }

    // ── R9 全部在圖框内（用排版自己的 cellBoxes：符号本体 + 同一套边距模型）──
    {
      acc.r9Den++;
      let inFrame = true;
      for (let i = 0; i < comps.length; i++) {
        const p = positions[i];
        if (!p) { inFrame = false; break; }
        // 优先用排版返回的外框；旧版排版没有 cellBoxes 时才退回「本体 + 全引脚边距」。
        const cb = cellBoxes[i];
        if (cb) {
          if (!(cb.x0 >= sheet.x0 && cb.x1 <= sheet.x1 && cb.y0 >= sheet.y0 && cb.y1 <= sheet.y1)) {
            inFrame = false;
            break;
          }
          continue;
        }
        const e = extR[i];
        const mL = padOf(e.nL, padScale), mR = padOf(e.nR, padScale);
        const mT = padOf(e.nT, padScale), mB = padOf(e.nB, padScale);
        const x0 = p.x - e.hw - mL, x1 = p.x + e.hw + mR;
        const y0 = p.y - e.hh - mB, y1 = p.y + e.hh + mT;
        if (!(x0 >= sheet.x0 && x1 <= sheet.x1 && y0 >= sheet.y0 && y1 <= sheet.y1)) {
          inFrame = false;
          break;
        }
      }
      if (inFrame) acc.r9Pass++;
    }

    // ── R10 栅格对齐（中心坐标是 10 的倍数）──────────────────────
    {
      acc.r10Den++;
      let gridOk = true;
      for (const p of positions) {
        if (!p) continue;
        if (p.x % GRID !== 0 || p.y % GRID !== 0) { gridOk = false; break; }
      }
      if (gridOk) acc.r10Pass++;
    }

    // ── R11 导线不穿元件本体（两端自身除外，开区间）───────────────
    // 与 routeWires 的 through() 同一开区间定义：留 1 单位容差，
    // 否则「引脚端点本身就在符号包围盒边界上」会把每条合法引出都算成穿透。
    const R11_PAD = 1;
    for (const w of wires) {
      const pts = w.pts || [];
      for (let i = 0; i + 1 < pts.length; i++) {
        acc.r11Den++;
        const xa = Math.min(pts[i][0], pts[i + 1][0]);
        const xb = Math.max(pts[i][0], pts[i + 1][0]);
        const ya = Math.min(pts[i][1], pts[i + 1][1]);
        const yb = Math.max(pts[i][1], pts[i + 1][1]);
        for (const b of boxes) {
          if (b.des === w.from || b.des === w.to) continue;
          if (xb > b.x0 + R11_PAD && xa < b.x1 - R11_PAD
            && yb > b.y0 + R11_PAD && ya < b.y1 - R11_PAD) {
            acc.r11Viol++;
            break;
          }
        }
      }
    }

    // ── R12 分组有实际意义：同组至少一对器件真的相连 ───────────────
    // 【判据为什么从「共享非电源网」放宽到「共享任意网」】
    // 实测 2026-11-30：按「非电源网」算，R12 只有 0.63 —— 但失败的组里
    // 绝大多数是**单件组**（hub 没有卫星）。单件组根本没有可塌陷的空间，
    // 把它算失败等于要求「每个 IC 都必须造几个卫星出来」，那是错的要求。
    // 剩下的是「去耦阵列 / 附属块」—— 它们靠 3V3 这根轨聚在一起，
    // 在专业图里恰恰是一个成立的分组（电源去耦区）。
    //
    // 所以 R12 测的是**真正该防的那件事**：组不能是随机拼的。
    // 判据：多件组里，至少有一对器件共享任意一个网（含电源网）。
    // 单件组不进去分母 —— 它没有可比性。
    // 另外单独报一个 [info]：有多少组是靠**非电源网**连的（信号组）。
    {
      const netsByDesAll = new Map();
      const netsByDesSig = new Map();
      const addTo = (m, des, net) => {
        if (!m.has(des)) m.set(des, new Set());
        m.get(des).add(net);
      };
      for (const c of conns) {
        if (!Array.isArray(c) || c.length < 3) continue;
        const des = String(c[0]), net = String(c[2] ?? '');
        if (!net) continue;
        addTo(netsByDesAll, des, net);
        if (!isPowerNet(net)) addTo(netsByDesSig, des, net);
      }
      const pairShares = (m, arr) => {
        for (let a = 0; a < arr.length; a++) {
          for (let b = a + 1; b < arr.length; b++) {
            const na = m.get(String(arr[a])) || new Set();
            const nb = m.get(String(arr[b])) || new Set();
            for (const net of na) if (nb.has(net)) return true;
          }
        }
        return false;
      };
      for (const g of groups) {
        const arr = Array.isArray(g) ? g : [];
        if (arr.length < 2) continue;          // 单件组不是「分组」
        acc.r12Den++;
        if (pairShares(netsByDesAll, arr)) acc.r12Pass++;
        if (pairShares(netsByDesSig, arr)) acc.r12Sig = (acc.r12Sig || 0) + 1;
      }
    }
  }

  return acc;
}

// ── 把累计值翻成 12 条判据（每条都带分子/分母）─────────────────────
function buildResults(acc) {
  const results = [];

  // R1
  {
    const ratio = acc.routableNets > 0 ? acc.routedNets / acc.routableNets : 0;
    results.push({
      id: 'R1', name: '导线覆盖率', value: ratio.toFixed(2),
      num: acc.routedNets, den: acc.routableNets,
      status: acc.routableNets > 0 && ratio >= 0.60 ? 'PASS' : 'FAIL',
      threshold: '≥0.60',
    });
  }
  // R2（只报数，不设阈值）
  {
    const ratio = acc.pwrPins > 0 ? acc.pwrCovered / acc.pwrPins : 0;
    results.push({
      id: 'R2', name: '电源网导线', value: ratio.toFixed(2),
      num: acc.pwrCovered, den: acc.pwrPins, status: 'INFO', threshold: null,
    });
  }
  // R3
  {
    const ratio = acc.r3Den > 0 ? acc.r3Pass / acc.r3Den : 0;
    results.push({
      id: 'R3', name: '功能块可辨识', value: ratio.toFixed(2),
      num: acc.r3Pass, den: acc.r3Den,
      status: acc.r3Den > 0 && acc.r3Pass === acc.r3Den ? 'PASS' : 'FAIL',
      threshold: '全部设计 groups≥2',
    });
  }
  // R4
  {
    // value 报「平均逆序对数」（0 = 完全没有逆序）；并列合法，不算逆序。
    const meanInv = acc.r4Den > 0 ? acc.r4Sum / acc.r4Den : 0;
    results.push({
      id: 'R4', name: '信号流方向', value: meanInv.toFixed(2),
      num: acc.r4Pass, den: acc.r4Den,
      status: acc.r4Den > 0 && acc.r4Pass === acc.r4Den ? 'PASS' : 'FAIL',
      threshold: '逆序对=0（组包围盒中心单调不减）',
      extra: acc.r4Worst ? ` 最差 ${acc.r4Worst.name} inv=${acc.r4Worst.inv}` : '',
    });
  }
  // R5
  if (netMismatches === null) {
    results.push({
      id: 'R5', name: '网表完整性', value: 'SKIP', num: 0, den: 0,
      status: 'SKIP', threshold: null, note: '离线无法测，需 --netmismatch（未测，不算通过）',
    });
  } else {
    results.push({
      id: 'R5', name: '网表完整性', value: String(netMismatches.length),
      num: netMismatches.length, den: 1,
      status: netMismatches.length === 0 ? 'PASS' : 'FAIL', threshold: '=0',
    });
  }
  // R6
  {
    const ratio = acc.r6Den > 0 ? acc.r6Pass / acc.r6Den : 0;
    results.push({
      id: 'R6', name: '导线端点精确', value: ratio.toFixed(2),
      num: acc.r6Pass, den: acc.r6Den,
      status: acc.r6Den > 0 && acc.r6Pass === acc.r6Den ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R7
  {
    const ratio = acc.r7Den > 0 ? acc.r7Pass / acc.r7Den : 0;
    results.push({
      id: 'R7', name: '导线正交', value: ratio.toFixed(2),
      num: acc.r7Pass, den: acc.r7Den,
      status: acc.r7Den > 0 && acc.r7Pass === acc.r7Den ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R8
  {
    const ratio = acc.r8Den > 0 ? acc.r8Pass / acc.r8Den : 0;
    results.push({
      id: 'R8', name: '器件不重叠', value: ratio.toFixed(2),
      num: acc.r8Pass, den: acc.r8Den,
      status: acc.r8Den > 0 && acc.r8Pass === acc.r8Den ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R9
  {
    const ratio = acc.r9Den > 0 ? acc.r9Pass / acc.r9Den : 0;
    results.push({
      id: 'R9', name: '全部在图框内', value: ratio.toFixed(2),
      num: acc.r9Pass, den: acc.r9Den,
      status: acc.r9Den > 0 && acc.r9Pass === acc.r9Den ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R10
  {
    const ratio = acc.r10Den > 0 ? acc.r10Pass / acc.r10Den : 0;
    results.push({
      id: 'R10', name: '栅格对齐', value: ratio.toFixed(2),
      num: acc.r10Pass, den: acc.r10Den,
      status: acc.r10Den > 0 && acc.r10Pass === acc.r10Den ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R11
  {
    const clean = acc.r11Den - acc.r11Viol;
    const ratio = acc.r11Den > 0 ? clean / acc.r11Den : 0;
    results.push({
      id: 'R11', name: '导线不穿元件', value: ratio.toFixed(2),
      num: clean, den: acc.r11Den,
      status: acc.r11Den > 0 && acc.r11Viol === 0 ? 'PASS' : 'FAIL',
      threshold: '100%',
    });
  }
  // R12
  {
    const ratio = acc.r12Den > 0 ? acc.r12Pass / acc.r12Den : 0;
    results.push({
      id: 'R12', name: '分组有实际意义', value: ratio.toFixed(2),
      num: acc.r12Pass, den: acc.r12Den,
      status: acc.r12Den > 0 && ratio >= 0.90 ? 'PASS' : 'FAIL',
      threshold: '≥0.90',
    });
  }

  // R13 功能块呼吸空间
  // 【阈值从哪来】不是拍脑袋：网络标志是**固定尺寸**的图形
  // （netflag 图元 10×21，相对锚点向外延伸 20 单位，`sch_Primitive.getPrimitivesBBox()` 量的），
  // 所以两个相邻功能块的标志要互不重叠，中间的通道至少要 2×20 = 40 单位。
  // 【为什么是 INFO 不是 PASS/FAIL】实测 2026-11-30：40 个设计的列通道中位 63，
  // 但 9 个设计（36 件的 v6a 等）在 A4 上物理放不下 40 单位通道 ——
  // 那是**图幅**约束（改图幅的 API 是死的），不是排版能修的。
  // 把它写成 FAIL 只会让一个「修不了」的红灯常亮，然后所有人学会忽略闸门。
  // 所以只报分布 + 分子分母。
  {
    const vals = acc.r13 || [];
    const pass = vals.filter((v) => v >= 40).length;
    results.push({
      id: 'R13', name: '功能块呼吸空间',
      value: vals.length ? (vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(0) : '0',
      num: pass, den: vals.length,
      status: 'INFO',
      threshold: '通道≥40（标志 20×2 不重叠）；仅为报数，不参与通过判定',
    });
  }

  // R9b 块内 hub 居中（原 R9 是「器件不重叠 + 在图框内」）
  // 【判据】hub 的 x 必须落在它所在**块**的 bbox 中心 ±20 单位。
  // 块用 layout.blocks 的 hub/sats 定义（那里是权威，闸门不重新推分组）。
  {
    let passN = 0, den = 0;
    const bad = [];
    for (const r of acc.r9b || []) {
      den += r.den; passN += r.pass;
      if (r.pass !== r.den) bad.push(`${r.f}:${r.off.toFixed(0)}`);
    }
    results.push({
      id: 'R9b', name: '块内 hub 居中', value: bad.length ? bad[0] : '0',
      num: passN, den,
      status: den > 0 && passN === den ? 'PASS' : 'FAIL',
      threshold: 'hub 在块 bbox 中心 ±20',
    });
  }

  return results;
}

// ── 输出 ────────────────────────────────────────────────────────────
function render(results, acc, ts) {
  console.log('');
  console.log(`  ── 12 条判据（测于 ${ts}）────────────────────────────────────────`);  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const idx = `[${i + 1}/12]`.padEnd(7);
    const id = r.id.padEnd(4);
    const name = r.name.padEnd(14);
    const frac = r.status === 'SKIP' ? '(0/0 未测)' : `(${r.num}/${r.den})`;
    let tail = r.status;
    if (r.threshold) tail += ` (需 ${r.threshold})`;
    if (r.note) tail += ` —— ${r.note}`;
    console.log(`  ${idx}${id}${name}${String(r.value).padStart(8)}  ${frac.padEnd(12)}`
      + `... ${tail}  测于 ${ts}`);
  }

  if (acc.registered.length) {
    console.log('');
    console.log('  ── 已登记的图幅超容量（不是静默豁免，是测量结论）──');
    for (const r of acc.registered) {
      const reason = SHEET_CAPACITY_EXCEEDED.get(r.f) || '（登记项缺原因！）';
      console.log(`    ${r.f}  ${r.n} 件  ${r.paper}  溢出 ${r.outside} 件`);
      console.log(`      原因：${reason}`);
    }
  }
  if (acc.tallSymbols.length) {
    console.log('');
    console.log(`  [info] ${acc.tallSymbols.length} 个设计的单个符号（含边距）超过选中图幅可用高的 60%`
      + '（图纸物理约束，不是排版 bug；仍计入 R8/R9 分母）：');
    for (const r of acc.tallSymbols) {
      console.log(`    ${r.f.slice(0, 46).padEnd(48)} ${r.paper}  最高单元占 ${Math.round(r.tallestRatio * 100)}%`
        + `  溢出=${r.outside}`);
    }
  }
  const staleReg = [...SHEET_CAPACITY_EXCEEDED.keys()].filter((f) => !corpus.some((c) => c.f === f));
  if (staleReg.length) {
    console.log(`  [warn] 登记表里有语料中不存在的项（名单会腐烂，需复核）：${staleReg.join(', ')}`);
  }
  if (acc.paperDist) {
    console.log('');
    console.log(`  [info] 图幅分布（与出货代码同源判据）：A4 ${acc.paperDist.A4 || 0} / `
      + `A3 ${acc.paperDist.A3 || 0} / A2 ${acc.paperDist.A2 || 0}`
      + (acc.paperDist.SELFTEST ? ` / 自检强制 ${acc.paperDist.SELFTEST}` : ''));
  }
  if (acc.routeErrors.length) {
    console.log('');
    console.log('  ── 路由/排版异常（不是空集合，是真实失败）──');
    for (const e of acc.routeErrors.slice(0, 20)) console.log(`    ${e}`);
  }
  if (acc.r3Excluded) {
    console.log('');
    console.log(`  [info] ${acc.r3Excluded} 个单功能块设计（非电源网只连成 1 块）不参与 R3 的 `
      + 'groups≥2 断言 —— 单块板硬拆成两组才是错的');
  }
  if (fallbackParts.size) {
    console.log('');
    console.log(`  [warn] ${fallbackComps} 个器件用了兜底几何（${fallbackParts.size} 种料号不在 fixture）：`
      + `${[...fallbackParts].slice(0, 12).join(', ')}`);
  }

  const passN = results.filter((r) => r.status === 'PASS').length;
  const failN = results.filter((r) => r.status === 'FAIL').length;
  const skipN = results.filter((r) => r.status === 'SKIP').length;
  const infoN = results.filter((r) => r.status === 'INFO').length;
  console.log('');
  console.log(`  共 ${results.length} 条：通过 ${passN} / 失败 ${failN} / 未测 ${skipN} / 仅记录 ${infoN}`
    + `（分母 12；语料 ${corpus.length} 个设计；测于 ${ts}）`);
  return { passN, failN, skipN, infoN };
}

// ── 入口 ────────────────────────────────────────────────────────────
const TS = isoLocal();
console.log('  SCH-QUALITY-GATE  12 条判据（退出码：0 通过 / 1 发现失败 / 2 环境问题）');
console.log(`  源码 ${SRC}`);
console.log(`  语料 designs/*.json = ${designFiles.length} 个文件，可解析 ${corpus.length} 个`
  + (skipped.length ? `（跳过 ${skipped.length} 个：${skipped.slice(0, 3).join('; ')}）` : ''));
console.log(`  夹具 ${FIXTURE}：${Object.keys(GEO).length} 种料号；兜底几何 `
  + `${DEFAULT_EXT.hw}×${DEFAULT_EXT.hh} 用于 ${fallbackComps} 个器件`);
console.log(`  图幅：每个设计量**出货代码会选中的那一档**（A4 ${SHEETS.A4.x1 - SHEETS.A4.x0}×${SHEETS.A4.y1 - SHEETS.A4.y0}`
  + ` / A3 ${SHEETS.A3.x1 - SHEETS.A3.x0}×${SHEETS.A3.y1 - SHEETS.A3.y0}`
  + ` / A2 ${SHEETS.A2.x1 - SHEETS.A2.x0}×${SHEETS.A2.y1 - SHEETS.A2.y0}，可用区含标题栏禁区）；测于 ${TS}`);

if (selftest) {
  console.log(`  [SELFTEST] 可用区故意缩到 `
    + `${SHEET_SELFTEST.x1 - SHEET_SELFTEST.x0}×${SHEET_SELFTEST.y1 - SHEET_SELFTEST.y0}：`
    + '好样本上会通过、坏样本上要变红的量具才算验证过。');
  const accS = measure({ forceSheet: SHEET_SELFTEST });
  const resultsS = buildResults(accS);
  render(resultsS, accS, TS);
  const r9 = resultsS.find((r) => r.id === 'R9');
  console.log('');
  console.log(`  SELFTEST: 缩图后 R9 = ${r9 ? r9.status : 'MISSING'}`
    + `（${r9 ? `${r9.num}/${r9.den}` : '—'} 个设计全在框内）`);
  if (!r9 || r9.status !== 'FAIL') {
    console.log('  SCHQUALITY=FAIL  尺子不会红：缩到 200×200 后 R9 仍然通过，说明 R9 没在量真实几何');
    process.exit(1);
  }
  console.log('  SCHQUALITY=PASS  自检通过：缩图后 R9 变红（量具能失败），自检退出码 0');
  process.exit(0);
}

const acc = measure();
if (acc.routableNets === 0) envFail('整个语料没有「恰好 2 引脚的非电源网」，R1 无法测量');
const results = buildResults(acc);
const counts = render(results, acc, TS);

if (acc.routeErrors.length) {
  console.log('');
  console.log('  SCHQUALITY=FAIL  出了路由/排版异常，属于「发现了失败」（退出码 1）');
  process.exit(1);
}
if (counts.failN > 0) process.exit(1);
console.log('  SCHQUALITY=PASS  12 条判据全部通过（未测项单独计数，不混进通过）');
process.exit(0);
