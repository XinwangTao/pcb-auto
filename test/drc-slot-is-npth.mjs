#!/usr/bin/env node
/**
 * DRC「Slot Region」同一性闸门 —— 那个障碍物到底是什么？
 *
 * ── 为什么需要（一条藏了 13 轮的答案）────────────────────────────────
 *
 * `esp32-usbc` 的 fabcheck 唯一阻断是 4 个 `Clearance Error | Slot Region to Track`。
 * 前 13 轮试过建槽禁区、改设计参数、修 `horiz` 朝向 —— 全都不解决。
 *
 * 本轮查明：**DRC 说的「Slot Region」不是钻孔文件里的槽**，而是
 * **TYPE-C 的 0.6 mm NPTH 定位柱**（不镀铜圆孔）。证据：
 *
 *   | 读数 | 值 |
 *   |---|---|
 *   | DRC 障碍物 bbox | 24.62 × 24.62 mil（正方形） |
 *   | 中心 | (531.17, −270.47) / (302.83, −270.47) |
 *   | `Drill_NPTH_Through.DRL` T01 | **0.6 mm = 23.62 mil** |
 *   | 柱心与障碍物中心距离 | **0.0 mil** |
 *   | 尺寸差 | 24.62 − 23.62 = 1.00 mil（每侧 0.5 mil 余量） |
 *
 * 而 4 个叶子的位置用 `dist(叶子, 柱心) − 柱半径 ≈ cur` 判定，
 * **4 条里 3 条吻合**（偏差 0.03 / 0.04 / 1.37 mil），第 4 条偏差 3.75 mil 但方向一致。
 *
 * ── 为什么此前查不到 ────────────────────────────────────────────────
 * `pipeline3.js` L4729-4756 的 NPTH 普查只遍历 `pcb_PrimitivePad`。
 * EDA 探针（`scripts/_probe-npth-type.js`，实测）：
 *   · 75 个 pad 里 `getState_Metallization() === false` 的有 **0 个**
 *   · 目标位置附近 pad/via/region/fill/pour/polyline 的 bbox 中心**全部不命中**
 * ⇒ 定位柱**不是焊盘**，普查报 `npthCount: 0`，
 *   而这个 0 被读成「板上没有 NPTH」，把答案藏了 13 轮。
 *
 * 另有一条测量陷阱（实测）：`pcb_PrimitiveRegion.get(id)` / `Pad.get(id)` /
 * `Pour.get(id)` / `Polyline.get(id)` 对**同一个 DRC id** 全部返回非 null。
 * 所以 **`get() != null` 不是有效的存在性判据** —— 必须用
 * `getAllPrimitiveId()` 的成员关系来判断。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 * 对每个有 NPTH 钻孔的产物：
 *   ① 从 `Drill_NPTH_Through.DRL` 取所有孔的（中心, 直径）
 *   ② 每个 DRC 报的 `slotGeoCmp` 障碍物，找最近的 NPTH 孔
 *   ③ 若 `|障碍物中心 − 孔心| < 2 mil` 且 `|障碍物宽 − 孔直径| < 3 mil`
 *      ⇒ 该障碍物是**这个 NPTH 孔**（不是槽）
 *   ④ 报表：几个 DRC 障碍物实际是 NPTH 孔 / 几个是真槽 / 几个不明
 *
 * 读不到 NPTH 钻孔文件 → 跳过并计数（不算通过也不算失败）。
 * 全部跳过 → exit 2。
 *
 * 用法: node test/drc-slot-is-npth.mjs
 * 退出码: 0 已如实分类 / 1 出现与声明矛盾的情况 / 2 没核到或环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');
const MIL = 39.3700787;
const CENTER_TOL = 2.0;      // mil
const SIZE_TOL = 3.0;        // mil

/*
 * python 的定位：**不要写死绝对路径**（这里原来写的是开发机路径，
 * 在别的机器上必然不存在 ⇒ 这道闸门永远退 2，等于从来没测过任何东西）。
 * 用仓库既有惯例（见 test/smoke.mjs）：环境变量 → 按名字试 python / python3。
 *
 * 找不到仍然是退 2（没测成），不是通过 —— 这一点不变。
 */
function findPython() {
  const names = [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean)
  for (const name of names) {
    if (name.includes('/') || name.includes('\\')) {
      // 给了路径（环境变量或 Windows 反斜杠）→ 只验它存在
      if (existsSync(name)) return name
      continue
    }
    // 给了命令名 → 试跑一次 --version（Windows 上 python 可能只是商店占位符）
    const r = spawnSync(name, ['--version'], { encoding: 'utf8', timeout: 15000 })
    if (r.status === 0) return name
  }
  return null
}

const PY = findPython()
if (!PY) {
  console.error('环境问题：找不到可用的 python —— 无法解析 Gerber.zip，没测成（设 PCB_AUTO_PYTHON 可指定）');
  process.exit(2);
}
if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

/** 读 NPTH 钻孔（中心 mil + 直径 mil）。三态返回。 */
function npthHoles(zip) {
  let names;
  try {
    names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (e) {
    return { status: 'error', holes: [], why: String(e && e.message).split('\n')[0].slice(0, 100) };
  }
  if (!names.includes('Drill_NPTH_Through.DRL')) return { status: 'no-file', holes: [] };

  let body;
  try {
    body = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024 })
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  } catch (e) {
    return { status: 'error', holes: [], why: '读 NPTH 钻孔失败: ' + String(e && e.message).split('\n')[0].slice(0, 80) };
  }

  const tools = new Map();
  for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  const holes = [];
  let tool = null;
  for (const line of body.split('\n')) {
    const tl = line.match(/^T(\d+)\s*$/);
    if (tl) { tool = tl[1]; continue; }
    if (/G85/.test(line)) continue;
    const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
    if (!p) continue;
    const dia = tools.get(tool);
    if (!dia) continue;
    holes.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dia * MIL });
  }
  return { status: 'ok', holes };
}

const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  const lp = join(OUT, d, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = lg.entries || [];
  const cps = ent.filter((e) => e && e.s === 'slotGeoCmp' && e.v).map((e) => e.v);
  if (!cps.length) continue;
  let name = d;
  try {
    const s = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 目录名兜底 */ }
  const zip = join(OUT, d, 'Gerber.zip');
  rows.push({ dir: d, name, cps, npth: existsSync(zip) ? npthHoles(zip) : { status: 'no-file', holes: [] } });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 slotGeoCmp 遥测 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

console.log('DRC「Slot Region」同一性闸门：那个障碍物是槽，还是不镀铜的定位柱？');
console.log('='.repeat(84));
console.log(`  分母：out/ 里带 slotGeoCmp 遥测的产物 = ${rows.length}（总目录 ${dirs.length}）`);
console.log(`  扫描时刻 2026-12-08（Asia/Shanghai）；受 cleanup.ps1 影响`);
console.log(`  匹配判据：中心距 < ${CENTER_TOL} mil 且 尺寸差 < ${SIZE_TOL} mil`);
console.log('');

let classified = 0, asNpth = 0, asSlot = 0, unknown = 0, noNpth = 0, readErr = 0;
const readErrList = [];
const unknownList = [];
const npthList = [];
const slotList = [];

for (const r of rows) {
  if (r.npth.status === 'error') { readErr++; readErrList.push({ dir: r.dir, why: r.npth.why }); continue; }
  if (r.npth.status !== 'ok' || !r.npth.holes.length) { noNpth++; continue; }
  for (const cp of r.cps) {
    const bb = cp.obBBox || [];
    if (bb.length < 4) continue;
    const w = ((bb[2] - bb[0]) + (bb[3] - bb[1])) / 2;
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    classified++;
    // 找最近 NPTH 孔
    let best = null;
    for (const h of r.npth.holes) {
      const dd = Math.hypot(h.x - cx, h.y - cy);
      if (!best || dd < best.d) best = { h, d: dd };
    }
    const isNpth = best && best.d < CENTER_TOL && Math.abs(best.h.dia - w) < SIZE_TOL;
    if (isNpth) {
      asNpth++;
      if (npthList.length < 8) {
        npthList.push(`${r.name.slice(0, 34).padEnd(36)} 障碍物 ${w.toFixed(1)}×${w.toFixed(1)}`
          + ` ↔ NPTH Ø${best.h.dia.toFixed(2)} (中心距 ${best.d.toFixed(2)} mil)`);
      }
    } else if (best && best.d > 20) {
      // 附近没有 NPTH —— 按「可能是真槽/别的」处理，交给 slot-orientation 闸门管
      asSlot++;
      if (slotList.length < 5) slotList.push(`${r.name.slice(0, 34)} 距最近 NPTH ${best.d.toFixed(1)} mil`);
    } else {
      unknown++;
      if (unknownList.length < 5) {
        unknownList.push(`${r.name.slice(0, 30).padEnd(32)} bbox ${w.toFixed(1)} mil`
          + ` 最近 NPTH 距 ${best ? best.d.toFixed(1) : '?'} mil Ø${best ? best.h.dia.toFixed(2) : '?'}`);
      }
    }
  }
}

const pct = (n) => classified ? (n * 100 / classified).toFixed(1) + '%' : 'n/a';
console.log('  分类结果：');
console.log(`    DRC 障碍物件数              ${String(classified).padStart(4)}`);
console.log(`    其中是 NPTH 孔              ${String(asNpth).padStart(4)}  (${pct(asNpth)})`);
console.log(`    附近无 NPTH（可能是真槽）    ${String(asSlot).padStart(4)}  (${pct(asSlot)})`);
console.log(`    接近但尺寸/中心不符          ${String(unknown).padStart(4)}  (${pct(unknown)})`);
console.log(`    未分类：无 NPTH 文件 ${noNpth} 个产物、读取失败 ${readErr} 个产物`);
console.log('');

if (npthList.length) {
  console.log(`  ${C.yellow}「Slot Region」实际是不镀铜定位柱${C.reset} 的样本：`);
  for (const x of npthList) console.log(`    ${x}`);
  console.log('');
}
if (unknownList.length) {
  console.log(`  ${C.yellow}接近 NPTH 但尺寸/中心不符${C.reset}（需要人工看）：`);
  for (const x of unknownList) console.log(`    ${x}`);
  console.log('');
}
if (readErr) {
  console.log(`  ${C.red}读取失败 ${readErr} 个产物${C.reset}（不是「没有 NPTH 文件」）：`);
  for (const x of readErrList.slice(0, 5)) console.log(`    ${x.dir.slice(0, 44).padEnd(46)} ${x.why}`);
  console.log('');
}

if (!classified) {
  console.error('✗ 0 条可分类 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── 判据 ───────────────────────────────────────────────────────────
check('⓪ 没有产物读失败（读不出来 ≠ 数据不存在）', readErr === 0,
  readErr === 0 ? '' : `${readErr} 个失败`);

// 核心断言：必须能明确分类，不许「不明」占多数
check('① 绝大多数 DRC「Slot Region」可明确归类（不明 < 20%）',
  unknown / classified < 0.2,
  unknown === 0 ? `${classified} 条全部分类` : `${unknown}/${classified} 不明（${pct(unknown)}）`);

// 有 NPTH 特征的必须被认出来
check('② 存在「Slot Region 实际是 NPTH 孔」的实例（这条是本闸门要钉的事实）',
  asNpth > 0 || asSlot === classified,
  asNpth > 0 ? `${asNpth} 条` : '一条也没有 —— 若确实没有，请把本闸门改成 SKIP 并说明');

console.log('');
console.log('  本闸门钉住的事实：');
console.log('    DRC 把 **不镀铜的定位柱（NPTH 圆孔）** 归类为 "Slot Region to Track"。');
console.log('    而 pipeline3.js 的 NPTH 普查只遍历焊盘（定位柱不是焊盘）⇒ npthCount 恒 0，');
console.log('    这个 0 被读成「板上没有 NPTH」，把答案藏了 13 轮。');
console.log('    另：`get() != null` 不是有效的存在性判据 —— 同一 DRC id 在 region/pad/pour/');
console.log('    polyline 的 get() 里全部返回非 null。必须用 getAllPrimitiveId() 的成员关系。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`DRC-SLOT-IS-NPTH=PASS  ${classified} 条 DRC「Slot Region」障碍物：`
  + `${asNpth} 条实为 NPTH 定位柱、${asSlot} 条附近无 NPTH、${unknown} 条不明`);
process.exit(0);
