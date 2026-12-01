#!/usr/bin/env node
/**
 * sch-flag-anchor-gate.mjs · 网络标志的锚点不许重合
 *
 * 为什么需要它
 * ------------
 * 2026-12-01 的 A3 并网事故，根因是**两类引脚的标志锚点算到了同一个点**：
 *
 *   R2 (520,900) 的 pin1(3V3, 底) → 锚点 (520, 880 - stub)
 *   R3 (520,820) 的 pin2(BOOT,顶) → 锚点 (520, 840 + stub)
 *
 *   stub = 20 时：  880-20 = 860，840+20 = 860  ⇒ **同一点** ⇒ 3V3 与 BOOT 并网
 *   stub = 10 时：  880-10 = 870，840+10 = 850  ⇒ 相距 20 ⇒ 安全
 *
 * 而 `stub = max(10, round(20 × padScale / 10) × 10)`：
 *   A4 padScale=0.35 → stub=10（安全）
 *   A3 padScale=0.8  → stub=20（重合）
 *
 * 这个错在真实构建里只表现为 `netMismatches` 多两条 + DRC 报 `FLAGTONET`
 * （而 DRC 那条**没有坐标字段**，得靠 primitiveId 反查才知道在 520,860）。
 * 用这个闸门就能在离线阶段抓住：**同一器件对面 / 相邻器件的标志锚点不得重合。**
 *
 * 它测的是纯函数（`planSchematicLayout` + `routeWires`）的输出，
 * 所以不需要 EDA、不需要构建、秒级出结果。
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
function envFail(msg) { console.log(`  FLAGANCHOR=ENVSKIP  ${msg}`); process.exit(2); }

let src;
try { src = fs.readFileSync(SRC, 'utf8'); } catch { envFail('读不到 scripts/pipeline3.js'); }
let geo;
try { geo = JSON.parse(fs.readFileSync(GEO, 'utf8')).symbols; } catch { envFail('读不到 test/fixtures/symbol-geometry.json'); }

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

const planSrc = extractFunc(src, 'planSchematicLayout');
const routeSrc = extractFunc(src, 'routeWires');
if (!planSrc || !routeSrc) envFail('抽不出 planSchematicLayout / routeWires');

let plan, route;
try {
  plan = new Function('return (' + planSrc + ')')();
  route = new Function('return (' + routeSrc + ')')();
} catch (e) { envFail('源码解析失败: ' + (e && e.message)); }

// 从源码里读出 STUB 的实际取值 —— 闸门必须跟出货代码一致，不能自己写死
// `const STUB_BASE = 20;` 与 `const STUB_SCALE = <expr>;`
const mBase = /const\s+STUB_BASE\s*=\s*(\d+)\s*;/.exec(src);
const mScale = /const\s+STUB_SCALE\s*=\s*([^;]+);/.exec(src);
if (!mBase || !mScale) envFail('源码里找不到 STUB_BASE / STUB_SCALE');
const STUB_BASE = Number(mBase[1]);
const scaleExpr = mScale[1].trim();
// 取出数值：要么是数字字面量，要么是 `0`（固定值）
let scaleVal = null;
if (/^-?\d+(\.\d+)?$/.test(scaleExpr)) scaleVal = Number(scaleExpr);
if (scaleExpr === '0') scaleVal = 0;
if (scaleVal === null) envFail(`STUB_SCALE 的写法不认识: ${scaleExpr}（本闸门只认数字字面量）`);

const SHEET = { x0: 40, y0: 40, x1: 1101, y1: 756, titleBlock: { x0: 661, y1: 210 } };
const SHEET_A3 = { x0: 40, y0: 40, x1: 1585, y1: 1100, titleBlock: { x0: 934, y1: 297 } };

function mkPins(comps, ext, positions, rots, conns) {
  const refKeys = new Map();
  for (const c of conns) {
    if (!Array.isArray(c) || c.length < 3) continue;
    const des = String(c[0]), pin = String(c[1]);
    if (!refKeys.has(des)) refKeys.set(des, []);
    if (!refKeys.get(des).includes(pin)) refKeys.get(des).push(pin);
  }
  const pins = [], boxes = [];
  for (let i = 0; i < comps.length; i++) {
    const p = positions[i];
    if (!p) continue;
    const e = ext[i];
    const rot = (rots && rots[i]) || 0;
    const hw = rot === 90 ? e.hh : e.hw, hh = rot === 90 ? e.hw : e.hh;
    boxes.push({ des: comps[i].des, x0: p.x - hw, y0: p.y - hh, x1: p.x + hw, y1: p.y + hh });
    const real = Array.isArray(e.pins) ? e.pins : [];
    if (real.length) {
      // 【side 必须随 rotation 换算】fixture 里的 side 是**符号定义层**（rotation=0）的，
      // 而器件放置时可能被转 90°。实测 2026-12-01：R3 rotation=90，
      // fixture 里 pin1 side='left'，放置后 EDA 报的真实 side 是 'bottom'。
      // 不做这个映射，闸门算出来的锚点方向就是错的 —— 它因此抓不到本不该放过的 bug
      // （把 STUB_SCALE 改回 1 复现旧行为时，闸门仍然 PASS，就是这个原因）。
      // 顺时针 90°：left→bottom, bottom→right, right→top, top→left
      const ROT90 = { left: 'bottom', bottom: 'right', right: 'top', top: 'left' };
      for (const pin of real) {
        const ox = rot === 90 ? -pin.y : pin.x;
        const oy = rot === 90 ? pin.x : pin.y;
        const s0 = String(pin.side || 'left');
        pins.push({ des: comps[i].des, pin: String(pin.n),
          x: Math.round(p.x + ox), y: Math.round(p.y + oy),
          side: rot === 90 ? (ROT90[s0] || s0) : s0 });
      }
      continue;
    }
    // 回退：按四边容量均分（与 sch-quality-gate 同一套）
    const keys = refKeys.get(comps[i].des) || [];
    const caps = [e.nL, e.nR, e.nT, e.nB];
    const tot = caps.reduce((a, b) => a + b, 0);
    const SIDES = ['left', 'right', 'top', 'bottom'];
    const sideOf = [];
    if (tot === 0) keys.forEach((_, k) => sideOf.push(k % 2 === 0 ? 'left' : 'right'));
    else {
      let si = 0, used = 0;
      for (let k = 0; k < keys.length; k++) {
        while (si < 4 && used >= caps[si]) { si++; used = 0; }
        if (si >= 4) { sideOf.push('right'); continue; }
        sideOf.push(SIDES[si]); used++;
      }
    }
    const bySide = { left: [], right: [], top: [], bottom: [] };
    keys.forEach((k, idx) => bySide[sideOf[idx]].push(k));
    for (const side of SIDES) {
      const arr = bySide[side], n = arr.length;
      arr.forEach((key, k) => {
        const t = (k + 1) / (n + 1);
        let x, y;
        if (side === 'left') { x = p.x - hw; y = p.y + hh - 2 * hh * t; }
        else if (side === 'right') { x = p.x + hw; y = p.y + hh - 2 * hh * t; }
        else if (side === 'top') { y = p.y + hh; x = p.x - hw + 2 * hw * t; }
        else { y = p.y - hh; x = p.x - hw + 2 * hw * t; }
        pins.push({ des: comps[i].des, pin: key, x: Math.round(x), y: Math.round(y), side });
      });
    }
  }
  return { pins, boxes };
}

// 出货代码里的 stub 取值
function stubOf(padScale) {
  return Math.max(10, Math.round((STUB_BASE * (scaleVal === 0 ? 0 : padScale)) / 10) * 10);
}

const designs = fs.readdirSync(path.join(ROOT, 'designs')).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
if (!designs.length) envFail('designs/ 下没有设计文件');

let totalMarks = 0, collisions = 0, designsChecked = 0;
const bad = [];
for (const f of designs) {
  let D;
  try { D = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', f), 'utf8')); } catch { continue; }
  if (!D.components || !D.connections) continue;
  const comps = D.components;
  const ext = comps.map((c) => geo[c.lcsc] || { hw: 40, hh: 30, nL: 0, nR: 0, nT: 0, nB: 0, pins: [] });
  for (const sheet of [SHEET, SHEET_A3]) {
    const r = plan(comps, ext, D.connections, sheet);
    const pad = Number(r.padScale) || 1;
    const stub = stubOf(pad);
    const { pins, boxes } = mkPins(comps, ext, r.positions, r.rotations, D.connections);
    const pk = new Set(pins.map((p) => p.des + '#' + p.pin));
    const conns = D.connections.filter((c) => pk.has(c[0] + '#' + String(c[1])));
    const w = route(pins, boxes, conns, { avoidFlags: sheet === SHEET_A3 });
    // 每个 fallback 引脚的锚点
    const marks = [];
    for (const fl of w.flags) {
      const p = pins.find((q) => q.des === fl.des && q.pin === String(fl.pin));
      if (!p) continue;
      const side = p.side || 'left';
      let ax = p.x, ay = p.y;
      if (side === 'left') ax = p.x - stub;
      else if (side === 'right') ax = p.x + stub;
      else if (side === 'top') ay = p.y + stub;
      else ay = p.y - stub;
      marks.push({ net: String(fl.net), des: fl.des, pin: String(fl.pin), ax, ay });
    }
    totalMarks += marks.length;
    designsChecked++;
    // 不同网的锚点距离 < 5 单位 ⇒ 两个标志画在同一处 ⇒ 并网
    let col = 0;
    for (let a = 0; a < marks.length; a++) {
      for (let b = a + 1; b < marks.length; b++) {
        if (marks[a].net === marks[b].net) continue;
        const d = Math.abs(marks[a].ax - marks[b].ax) + Math.abs(marks[a].ay - marks[b].ay);
        if (d < 5) {
          col++;
          if (col <= 2) bad.push(`${f.replace('.json', '')}${sheet === SHEET_A3 ? '(A3)' : '(A4)'}: ` +
            `${marks[a].des}.${marks[a].pin}(${marks[a].net}) vs ${marks[b].des}.${marks[b].pin}(${marks[b].net}) ` +
            `@(${marks[a].ax},${marks[a].ay})`);
        }
      }
    }
    collisions += col;
  }
}

console.log(`\n  stub = max(10, round(${STUB_BASE} × padScale / 10) × 10)，` +
  `STUB_SCALE 取 ${scaleExpr} ⇒ 实际 stub 恒为 ${stubOf(1)} 或 ${stubOf(0.35)}`);
ok(totalMarks > 0,
  `标志锚点算得出来（分母 ${totalMarks} 个锚点 / ${designsChecked} 次排版：${designs.length} 个设计 × A4+A3）`,
  '一个锚点都没有 ⇒ 读不到输入');
ok(collisions === 0,
  `**不同网的标志锚点不重合**（分母 ${totalMarks} 个锚点，判据：L1 距离 < 5 单位算撞）`,
  bad.slice(0, 4).join(' | '));

console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  FLAGANCHOR=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
