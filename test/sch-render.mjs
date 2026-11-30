#!/usr/bin/env node
/**
 * sch-render.mjs · 离线原理图排版渲染器（第 1 步：算布局 → out/_zoom/layout.json）
 *
 * 为什么要有它
 * ------------
 * 真实 EDA 构建一次约 400 秒，而且实测跑约 15 次后会退化（no parts placed / REQUEST_TIMEOUT）。
 * 排版好不好看，本来只能靠 7 分钟后出一张截图才知道。把 `planSchematicLayout` +
 * `routeWires` 两个**纯函数**离线跑一遍，2 秒就能看出「器件有没有跑出图框、分组有没有塌、
 * 引脚朝向对不对、导线有没有兜圈」，迭代成本从分钟级降到秒级。
 *
 * 怎么拿到函数
 * ------------
 * 与 test/sch-layout-gate.mjs 同一手法：按花括号配对从 `scripts/pipeline3.js` 抽出函数源码，
 * 再 `new Function` eval —— 测的是出货代码，pipeline3.js 改了这里跟着变。
 * **本文件不修改 pipeline3.js**（有人正在重写它）。
 *
 * 已知偏差（离线没有 EDA，几何是合成出来的）
 * -------------------------------------------
 * 1. 引脚坐标是**合成**的：按符号 `hw`/`hh` 的矩形边，把设计 `connections` 里引用到的引脚
 *    按键名自然序排好，再按几何给定的 `nL/nR/nT/nB` 依次填 left/right/top/bottom 四条边，
 *    边上按 10 单位栅格均分（无源两脚件几何是 0/0/0/0，退化为左 1 右 1）。
 *    真实符号的引脚分布来自 EDA，边上的先后顺序/电源脚在底边这类细节这里对不上。
 * 2. 因此 `routeWires` 布出来的走线形状与真机不完全一致 —— 它验的是「拓扑能不能走通」和
 *    「有没有器件压到别的东西」，不是像素级还原。
 * 3. 只对**排进图框**的器件布线；排不下的器件放在图框下方的「溢出区」，由 Python 画成
 *    红色虚线框并打印，绝不静默丢件。
 *
 * 输出
 * ----
 * out/_zoom/layout.json  { design, sheet, padScale, gapUsed, groups, components, wires, flags,
 *                          outside, stats }
 *
 * 退出码：0 成功 / 1 有器件跑出图框（JSON 照写）/ 2 环境问题（读不到文件、抽不出函数）
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');
const GEOM_PATH = path.join(ROOT, 'test', 'fixtures', 'symbol-geometry.json');
const OUT_DIR = path.join(ROOT, 'out', '_zoom');
const OUT_JSON = path.join(OUT_DIR, 'layout.json');

// 与 test/sch-layout-gate.mjs / pipeline3.js 一致的 A4 可用区（1 单位 = 0.01 in）
const SHEET = { x0: 40, y0: 40, x1: 1101, y1: 756, titleBlock: { x0: 661, y1: 210 } };
const PAPER = { w: 1170, h: 825 };

function envSkip(msg) {
  console.log('RENDER=ENVSKIP  ' + msg);
  process.exit(2);
}

// ── 参数 ────────────────────────────────────────────────────────────────
let designArg = 'mic-esp32s3-v5';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--design') {
    designArg = argv[++i];
    if (!designArg) envSkip('--design 后面缺少设计名');
  } else if (a.startsWith('--design=')) {
    designArg = a.slice('--design='.length);
    if (!designArg) envSkip('--design= 后面缺少设计名');
  } else if (a === '-h' || a === '--help') {
    console.log('用法: node test/sch-render.mjs [--design mic-esp32s3-v5]');
    process.exit(0);
  } else {
    envSkip(`不认识的参数 ${a}（只支持 --design <name>）`);
  }
}

// ── 读输入（读不到一律 2，不许静默成功）────────────────────────────────
let src;
try {
  src = fs.readFileSync(SRC, 'utf8');
} catch {
  envSkip('读不到 scripts/pipeline3.js');
}

let designJson;
try {
  designJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', designArg + '.json'), 'utf8'));
} catch (e) {
  envSkip(`读不到/解析不了 designs/${designArg}.json（${e.code || '坏 JSON'}）`);
}

let geomJson;
try {
  geomJson = JSON.parse(fs.readFileSync(GEOM_PATH, 'utf8'));
} catch (e) {
  envSkip(`读不到/解析不了 test/fixtures/symbol-geometry.json（${e.code || '坏 JSON'}）`);
}

const comps = Array.isArray(designJson.components) ? designJson.components : [];
const conns = Array.isArray(designJson.connections) ? designJson.connections : [];
if (!comps.length) envSkip(`designs/${designArg}.json 里 components 为空 —— 没有可排版的东西`);

// 符号几何：按 lcsc 查。缺一条就是输入不全，宁可退出 2，也不许拿默认尺寸糊过去。
const symbols = (geomJson && geomJson.symbols) || {};
const missing = [];
const ext = comps.map((c) => {
  const g = symbols[c.lcsc];
  if (!g) { missing.push(`${c.des}:${c.lcsc}`); return { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0 }; }
  return { hw: g.hw, hh: g.hh, nL: g.nL | 0, nR: g.nR | 0, nT: g.nT | 0, nB: g.nB | 0 };
});
if (missing.length) envSkip(`symbol-geometry.json 缺这些 lcsc 的几何：${missing.join(', ')}`);

// ── 从 pipeline3.js 抽出两个纯函数（花括号配对，与 sch-layout-gate 同一手法）──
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

function loadFn(name) {
  const fnSrc = extractFunc(src, name);
  if (!fnSrc) envSkip(`pipeline3.js 里找不到 function ${name}`);
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function('return (' + fnSrc + ')')();
    if (typeof fn !== 'function') envSkip(`抽出来的 ${name} 不是函数`);
    return fn;
  } catch (e) {
    envSkip(`抽出来的 ${name} 解析失败：${e.message}`);
  }
}

const planSchematicLayout = loadFn('planSchematicLayout');
const routeWires = loadFn('routeWires');

// ── 1. 排版（出货代码，不复制）──────────────────────────────────────────
const layout = planSchematicLayout(comps, ext, conns, SHEET);
const positions = layout.positions || [];
const groups = Array.isArray(layout.groups) ? layout.groups : [];
const outside = Array.isArray(layout.outside) ? layout.outside : [];

// ── 2. 合成引脚（离线近似，见文件头「已知偏差」）────────────────────────
// 引脚键 = 设计 connections 里该器件引用到的全部 pinKey（排不下也要有几何，
// 否则 routeWires 找不到引脚、标志没有坐标 —— 那才是静默丢件）。
const connPins = new Map();   // des -> Set(pinKey)
for (const c of conns) {
  if (!Array.isArray(c) || c.length < 3) continue;
  const des = String(c[0]), pin = String(c[1]);
  if (!connPins.has(des)) connPins.set(des, new Set());
  connPins.get(des).add(pin);
}

const natCmp = (a, b) => {
  const ta = String(a).match(/\d+|\D+/g) || [];
  const tb = String(b).match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { const d = Number(x) - Number(y); if (d) return d; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

const SIDES = ['left', 'right', 'top', 'bottom'];

/** 沿一条边（长度 2*halfLen）均分 m 个引脚，坐标吸附到 10 单位栅格。 */
function spreadAlong(center, halfLen, m) {
  if (m <= 0) return [];
  if (m === 1) return [Math.round(center / 10) * 10];
  const L = halfLen * 2;
  let step = Math.round(L / (m + 1) / 10) * 10;
  if (step < 10) step = 10;
  if (step * (m - 1) > L - 10) step = Math.max(10, Math.floor((L - 10) / (m - 1) / 10) * 10);
  const span = step * (m - 1);
  const start = center - span / 2;
  const out = [];
  for (let i = 0; i < m; i++) out.push(Math.round((start + i * step) / 10) * 10);
  return out;
}

/**
 * 合成一个器件的引脚坐标。
 * 分配规则：
 *   - 几何四边容量 > 0：按键名自然序，依次填 left → right → top → bottom 的槽位；
 *     键数超过总容量时，继续在各边轮转追加（绝不丢引脚）。
 *   - 几何四边全 0（无源件）：退化为「左 1 右 1」交替。
 */
function synthPins(des, cx, cy, g, keys) {
  const caps = { left: g.nL | 0, right: g.nR | 0, top: g.nT | 0, bottom: g.nB | 0 };
  const sorted = keys.slice().sort(natCmp);
  const slots = [];
  for (const s of SIDES) for (let k = 0; k < caps[s]; k++) slots.push(s);
  const assign = { left: [], right: [], top: [], bottom: [] };
  if (!slots.length) {
    sorted.forEach((k, i) => assign[i % 2 === 0 ? 'left' : 'right'].push(k));
  } else {
    for (let i = 0; i < sorted.length; i++) {
      const s = i < slots.length ? slots[i] : SIDES[i % 4];
      assign[s].push(sorted[i]);
    }
  }
  const pins = [];
  for (const side of SIDES) {
    const list = assign[side];
    if (!list.length) continue;
    const vert = side === 'left' || side === 'right';
    const coords = spreadAlong(vert ? cy : cx, vert ? g.hh : g.hw, list.length);
    list.forEach((pin, i) => {
      let x = cx, y = cy;
      if (side === 'left') { x = cx - g.hw; y = coords[i]; }
      else if (side === 'right') { x = cx + g.hw; y = coords[i]; }
      else if (side === 'top') { y = cy + g.hh; x = coords[i]; }
      else { y = cy - g.hh; x = coords[i]; }
      pins.push({ pin, x: Math.round(x), y: Math.round(y), side });
    });
  }
  return pins;
}

// 排不进图框的器件：放在图框下方的「溢出区」，坐标照样给全，Python 画红色虚线框。
// 顺序即 outside 顺序；一行放不下就换行（行高按该行最高符号算）。
const placedPos = new Map();   // des -> {x,y}
for (let i = 0; i < comps.length; i++) {
  const p = positions[i];
  if (p) placedPos.set(String(comps[i].des), { x: p.x, y: p.y });
}
const unplacedIdx = [];
for (let i = 0; i < comps.length; i++) if (!positions[i]) unplacedIdx.push(i);

const slotPos = new Map();
{
  let px = SHEET.x0 + 20;
  let pyTop = SHEET.y0 - 50;      // 图框下沿再往下一段
  let rowH = 0;
  for (const i of unplacedIdx) {
    const e = ext[i];
    const w = e.hw * 2 + 40;
    if (px + e.hw * 2 > SHEET.x1 - 20) { px = SHEET.x0 + 20; pyTop -= rowH + 50; rowH = 0; }
    slotPos.set(i, { x: px + e.hw, y: pyTop - e.hh });
    px += w;
    rowH = Math.max(rowH, e.hh * 2 + 40);
  }
}

const groupOf = new Map();
groups.forEach((g, gi) => g.forEach((des) => groupOf.set(String(des), gi)));

// 先合成所有器件的引脚（placed 用真实位置，unplaced 用溢出区位置）
const allPins = [];              // [{des,pin,x,y,side}]
const pinsByDes = new Map();
const placedPins = [];           // 只喂给 routeWires：溢出区的器件不参与布线
const boxes = [];
for (let i = 0; i < comps.length; i++) {
  const des = String(comps[i].des);
  const pos = placedPos.get(des) || slotPos.get(i);
  const g = ext[i];
  const keys = [...(connPins.get(des) || [])];
  const pins = synthPins(des, pos.x, pos.y, g, keys);
  pinsByDes.set(des, pins);
  for (const p of pins) allPins.push({ des, ...p });
  if (placedPos.has(des)) {
    for (const p of pins) placedPins.push({ des, ...p });
    boxes.push({ des, x0: pos.x - g.hw, y0: pos.y - g.hh, x1: pos.x + g.hw, y1: pos.y + g.hh });
  }
}

// ── 3. 布线（同样是出货代码）────────────────────────────────────────────
const routed = routeWires(placedPins, boxes, conns);

const pinOf = new Map();
for (const p of allPins) pinOf.set(p.des + '#' + p.pin, p);

const wires = (routed.wires || []).map((w) => ({
  net: w.net, from: w.from, to: w.to,
  pts: (w.pts || []).map((p) => [Math.round(p[0]), Math.round(p[1])]),
}));

let flagsUnplaced = 0;
const flags = (routed.flags || []).map((f) => {
  const p = pinOf.get(String(f.des) + '#' + String(f.pin));
  if (!p) flagsUnplaced++;
  return {
    des: String(f.des), pin: String(f.pin), net: String(f.net),
    x: p ? p.x : null, y: p ? p.y : null,
    side: p ? p.side : (f.side || 'left'),
  };
});

// 网络总数（分母；wires 只覆盖其中可布的两个脚的非电源网络）
const allNets = new Set();
for (const c of conns) if (Array.isArray(c) && c.length >= 3 && c[2]) allNets.add(String(c[2]));

// 器件本体两两相交计数：布局闸门只钉了「在图框内」，没钉「互不重叠」。
// 渲染器的价值就是把这个不变量之外的真实形状摆出来，所以如实记账。
let overlapPairs = 0;
const overlapDes = new Set();
const placedList = [];
{
  const seen = new Set();
  for (let i = 0; i < comps.length; i++) {
    const des = String(comps[i].des);
    const pos = placedPos.get(des);
    if (!pos || seen.has(des)) continue;
    seen.add(des);
    placedList.push({ des, x: pos.x, y: pos.y, hw: ext[i].hw, hh: ext[i].hh });
  }
  for (let i = 0; i < placedList.length; i++) {
    for (let k = i + 1; k < placedList.length; k++) {
      const A = placedList[i], B = placedList[k];
      const ix = Math.min(A.x + A.hw, B.x + B.hw) - Math.max(A.x - A.hw, B.x - B.hw);
      const iy = Math.min(A.y + A.hh, B.y + B.hh) - Math.max(A.y - A.hh, B.y - B.hh);
      if (ix > 0 && iy > 0) { overlapPairs++; overlapDes.add(A.des); overlapDes.add(B.des); }
    }
  }
}

// ── 4. 组装 layout.json ────────────────────────────────────────────────
const compJson = comps.map((c, i) => {
  const des = String(c.des);
  const pos = placedPos.get(des) || slotPos.get(i);
  const g = ext[i];
  return {
    des,
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    hw: g.hw,
    hh: g.hh,
    value: c.value != null ? String(c.value) : '',
    group: groupOf.has(des) ? groupOf.get(des) : -1,
    overflow: !placedPos.has(des),
    pins: (pinsByDes.get(des) || []).map((p) => ({ pin: p.pin, x: p.x, y: p.y, side: p.side })),
  };
});

const out = {
  design: designArg,
  designName: designJson.name || '',
  sheet: SHEET,
  paper: PAPER,
  padScale: layout.padScale,
  gapUsed: layout.gapUsed,
  colGap: layout.colGap == null ? null : layout.colGap,
  mode: layout.mode || null,
  groups,
  components: compJson,
  wires,
  flags,
  outside,
  stats: {
    components: comps.length,
    groups: groups.length,
    wires: wires.length,
    nets: allNets.size,
    flags: flags.length,
    routed: routed.routed,
    fallback: routed.fallback,
    outside: outside.length,
    pins: allPins.length,
    flagsUnplaced,
    overlapPairs,
    overlappingComponents: overlapDes.size,
    overlapDes: [...overlapDes].sort(),
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 1) + '\n', 'utf8');

const rel = path.relative(ROOT, OUT_JSON).split(path.sep).join('/');
// stdout 有界：器件名清单最多打 12 个，剩下的折成 "+N"
const brief = (list, max = 12) => list.length <= max ? list.join(',')
  : list.slice(0, max).join(',') + `,...(+${list.length - max})`;
console.log(`RENDER ok comps=${comps.length} wires=${wires.length} flags=${flags.length} outside=${outside.length} -> ${rel}`);
console.log(`RENDER detail padScale=${layout.padScale} gap=${layout.gapUsed} groups=${groups.length} nets=${allNets.size} pins=${allPins.length} routed=${routed.routed} fallback=${routed.fallback}${flagsUnplaced ? ` flagsUnplaced=${flagsUnplaced}` : ''}`);
if (overlapPairs) {
  // 布局函数只保证「在图框内」，不保证「器件不互相压」。压了多少对上，如实报。
  console.log(`RENDER overlap pairs=${overlapPairs} comps=${overlapDes.size}/${placedList.length} ${brief([...overlapDes].sort())}`);
}
if (outside.length) {
  const parked = unplacedIdx.length;
  const flagged = outside.length - parked;
  console.log(`RENDER overflow outside=${outside.length} ${brief(outside.map((o) => o.des))}  ← 红色虚线框（未排上 ${parked} 件放在图框下方溢出区，排出图框 ${flagged} 件按定位画），未静默丢件`);
  process.exit(1);
}
process.exit(0);
