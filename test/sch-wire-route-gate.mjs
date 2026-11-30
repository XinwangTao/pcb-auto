#!/usr/bin/env node
/**
 * sch-wire-route-gate.mjs · 两点网络必须能画成**不撞任何东西**的导线
 *
 * 为什么需要它
 * ------------
 * 现在每个引脚都挂一个网络标志（netflag）。实测 2026-11-29：一张 20 件的板子
 * 有 55 个标志把整张图铺满，而**真实原理图是用导线连**的。
 *
 * 但画导线有硬风险：**导线压到别的网络的引脚，就把两个网络短路了**。
 * 所以路由必须是「按构造无碰撞」的，而不是「画上去看看有没有报错」。
 *
 * 这道闸门拿纯函数 `routeWires()`（从 pipeline3.js 按花括号配对抽出）在
 * 真实排版结果上跑，断言：
 *   1. 每一条画出来的线段都**不穿过任何元件的本体矩形**（含端点以外的器件）；
 *   2. 每一条线段都**不与其它网络的线段相交**（同网络允许重叠，那是连通的）；
 *   3. 线段端点是整数栅格坐标（10 的倍数）；
 *   4. 走不通的网络**必须回落到网络标志**，不许凭空丢弃 —— 每个引脚都要么有导线、
 *      要么有标志，二者必居其一（丢一个引脚 = 电性错误）。
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}

if (!fs.existsSync(SRC)) { console.log('  SCHWIRE=ENVSKIP  缺 scripts/pipeline3.js'); process.exit(2); }
const src = fs.readFileSync(SRC, 'utf8');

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

const fn = extractFunc(src, 'routeWires');
if (!fn) { console.log('  SCHWIRE=ENVSKIP  pipeline3.js 里找不到 routeWires'); process.exit(2); }

function numConst(name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*([\\d.]+)').exec(fn);
  return m ? Number(m[1]) : null;
}
const GRID = numConst('GRID') ?? 10;

let routeWires;
try {
  // eslint-disable-next-line no-new-func
  routeWires = new Function(`const GRID=${GRID};\n` + fn + '\nreturn routeWires;')();
} catch (e) {
  console.log('  SCHWIRE=FAIL  routeWires 解析失败: ' + e.message);
  process.exit(1);
}
ok(typeof routeWires === 'function', 'routeWires 能解析成函数');

// ── 造一份真实的输入：3 个元件排成一行，中间有网 ──────────────────────
// 坐标取自真实排版（10 单位栅格）。
function mkCase() {
  const boxes = [
    { des: 'U1', x0: 40, y0: 600, x1: 200, y1: 700 },     // 左
    { des: 'R1', x0: 260, y0: 620, x1: 360, y1: 680 },     // 中
    { des: 'C1', x0: 420, y0: 620, x1: 520, y1: 680 },     // 右
  ];
  const pins = [
    { des: 'U1', pin: '1', x: 200, y: 660, side: 'right' },
    { des: 'R1', pin: '1', x: 260, y: 650, side: 'left' },
    { des: 'R1', pin: '2', x: 360, y: 650, side: 'right' },
    { des: 'C1', pin: '1', x: 420, y: 650, side: 'left' },
  ];
  const conns = [
    ['U1', '1', 'NET_A'], ['R1', '1', 'NET_A'],     // U1↔R1
    ['R1', '2', 'NET_B'], ['C1', '1', 'NET_B'],     // R1↔C1
  ];
  return { boxes, pins, conns };
}

// ── 1. 基本行为 ────────────────────────────────────────────────────
{
  const { boxes, pins, conns } = mkCase();
  const r = routeWires(pins, boxes, conns);
  ok(Array.isArray(r.wires) && Array.isArray(r.flags), '返回 { wires, flags }');
  ok(r.routed + r.fallback === 2, `两条网络都被处理（导线 ${r.routed} + 回落 ${r.fallback} = 2）`);
  ok(r.routed >= 1, `至少一条能画成导线（实测 ${r.routed}/2）`);
}

// ── 2. 线段不许穿过任何元件本体 ────────────────────────────────────
{
  const { boxes, pins, conns } = mkCase();
  const r = routeWires(pins, boxes, conns);
  const pinSet = new Set(pins.map((p) => `${p.des}#${p.pin}`));
  const hit = [];
  for (const w of r.wires) {
    for (let i = 0; i + 1 < w.pts.length; i++) {
      const [x1, y1] = w.pts[i], [x2, y2] = w.pts[i + 1];
      for (const b of boxes) {
        // 端点所在的元件可以贴边（导线必须从引脚出发）
        const touchesA = w.from === b.des, touchesB = w.to === b.des;
        if (touchesA || touchesB) continue;
        if (segIntersectsRect(x1, y1, x2, y2, b)) hit.push(`${w.net} 穿过 ${b.des}`);
      }
    }
  }
  ok(hit.length === 0, '**没有任何线段穿过其它元件本体**', hit.slice(0, 4).join(' / '));
  void pinSet;
}

// ── 3. 不同网络的线段不许相交（同网络重叠是连通的，允许）──────────────
{
  const { boxes, pins, conns } = mkCase();
  const r = routeWires(pins, boxes, conns);
  const segs = [];
  for (const w of r.wires) {
    for (let i = 0; i + 1 < w.pts.length; i++) {
      segs.push({ net: w.net, a: w.pts[i], b: w.pts[i + 1] });
    }
  }
  const bad = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i].net === segs[j].net) continue;
      if (segCross(segs[i].a, segs[i].b, segs[j].a, segs[j].b)) {
        bad.push(`${segs[i].net}×${segs[j].net}`);
      }
    }
  }
  ok(bad.length === 0, '**不同网络的线段互不相交**（否则就是短路）', bad.slice(0, 4).join(' '));
}

// ── 4. 端点在栅格上 ────────────────────────────────────────────────
{
  const { boxes, pins, conns } = mkCase();
  const r = routeWires(pins, boxes, conns);
  const off = [];
  for (const w of r.wires) {
    for (const [x, y] of w.pts) {
      if (x % GRID !== 0 || y % GRID !== 0) off.push(`${w.net}:${x},${y}`);
    }
  }
  ok(off.length === 0, `所有线段端点都在 ${GRID} 单位栅格上`, off.slice(0, 4).join(' '));
}

// ── 5. 走不通就回落，绝不丢引脚 ────────────────────────────────────
{
  // 两条网络之间隔着一堵**上下都封死**的墙 ⇒ 必须回落成标志。
  //
  // 【为什么墙要比纸张还高】2026-11-30 加栅格 A* 兜底之后，原来的用例
  // （BIG 只有 y=500~800）**不再成立**：A* 从 y=810 绕过去了，
  // 路径 630 单位 / 直线 310 单位 —— 那是完全正确的绕行，
  // 不是「硬穿」。所以用例的真正语义必须写成「绕不过去」，
  // 即墙在 y 方向没有尽头。这样 A* 必然找不到路，只能回退。
  const boxes = [
    { des: 'U1', x0: 40, y0: 600, x1: 100, y1: 700 },
    { des: 'WALL', x0: 110, y0: -100000, x1: 400, y1: 100000 },  // 上下无尽头
    { des: 'U2', x0: 410, y0: 600, x1: 470, y1: 700 },
  ];
  const pins = [
    { des: 'U1', pin: '1', x: 100, y: 650, side: 'right' },
    { des: 'U2', pin: '1', x: 410, y: 650, side: 'left' },
  ];
  const conns = [['U1', '1', 'BLOCKED'], ['U2', '1', 'BLOCKED']];
  const r = routeWires(pins, boxes, conns);
  ok(r.flags.length === 2, `被墙封死的网络回落到 2 个网络标志（不丢引脚）`, `flags=${r.flags.length}`);
  ok(r.wires.length === 0, '被封死时不画导线（不硬穿）', `wires=${r.wires.length}`);
}

// ── 6. 电源网络不画导线（该用电源符号）─────────────────────────────
{
  const { boxes, pins } = mkCase();
  const conns = [['U1', '1', 'GND'], ['R1', '1', 'GND']];
  const r = routeWires(pins, boxes, conns);
  ok(r.wires.length === 0 && r.flags.length === 2, '电源/地网络不走导线路由（交给电源符号）',
    `wires=${r.wires.length} flags=${r.flags.length}`);
}

// ── 7. 退化输入 ────────────────────────────────────────────────────
{
  const r1 = routeWires([], [], []);
  ok(Array.isArray(r1.wires) && r1.wires.length === 0 && r1.flags.length === 0, '空输入不崩');
  const r2 = routeWires([{ des: 'U1', pin: '1', x: 0, y: 0, side: 'right' }], [], [['U1', '1', 'X']]);
  ok(r2.flags.length === 1 && r2.wires.length === 0, '单脚网络退化为标志');
}

// ── 几何工具 ───────────────────────────────────────────────────────
function segIntersectsRect(x1, y1, x2, y2, b) {
  // 轴对齐线段与矩形（开区间，贴边不算穿过）
  const pad = 1;
  const xa = Math.min(x1, x2), xb = Math.max(x1, x2);
  const ya = Math.min(y1, y2), yb = Math.max(y1, y2);
  return xb > b.x0 + pad && xa < b.x1 - pad && yb > b.y0 + pad && ya < b.y1 - pad;
}
function segCross(a, b, c, d) {
  const o = (p, q, r) => {
    const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return v > 1e-9 ? 1 : (v < -1e-9 ? -1 : 0);
  };
  const onSeg = (p, q, r) => Math.min(p[0], r[0]) - 1e-9 <= q[0] && q[0] <= Math.max(p[0], r[0]) + 1e-9
    && Math.min(p[1], r[1]) - 1e-9 <= q[1] && q[1] <= Math.max(p[1], r[1]) + 1e-9;
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSeg(a, c, b)) return true;
  if (o2 === 0 && onSeg(a, d, b)) return true;
  if (o3 === 0 && onSeg(c, a, d)) return true;
  if (o4 === 0 && onSeg(c, b, d)) return true;
  return false;
}

console.log('');
const total = pass + fail;
if (!total) { console.log('  SCHWIRE=FAIL  一条断言都没跑'); process.exit(1); }
if (fail) { console.log(`  SCHWIRE=FAIL  ${fail} / ${total} 条断言未过`); process.exit(1); }
console.log(`  SCHWIRE=PASS  ${total} 条断言全过（不穿元件 · 不交别网 · 栅格对齐 · 走不通回落 · 不丢引脚）`);
process.exit(0);
