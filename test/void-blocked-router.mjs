#!/usr/bin/env node
/**
 * 禁布区「布线器承认」闸门 —— 用布线器自己的遥测证明禁区真的挡住了它。
 *
 * ── 为什么这条比数 DRC 叶子强（§9.21 的教训）──────────────────────────
 *
 * §9.21 量出 `Mic_V3` 的总 DRC 叶子历史范围是 **[7, 62]**，
 * 所以「叶子 18 → 7」不成立 —— 7 本来就在范围内。**数叶子是统计推断，
 * n 小的时候没有力量。**
 *
 * 但布线器的遥测是**当场行为**，不是下游结果：
 *
 * ```
 * trackRerouted: { net: "5V", at: -2474, obstacleType: "Slot Region",
 *                  need: 12, cur: 0, padBBox: [174, -2458, 199, -2434] }
 * trackDogleg:   { net: "GND", obstacleType: "Slot Region",
 *                  bBox: [642, -240, 658, -223] }
 * ```
 *
 * 它**自己**把那个位置报成 `Slot Region` 障碍，并给出坐标。
 *
 * ── 实测（三次构建，布局/板框完全相同：26/26 器件 maxErrMil=0、1625×3700）──
 *
 * | 构建 | 禁布区 | 布线器点名 Slot Region 且坐标匹配我盒子 |
 * |---|---|---|
 * | A 03:16 | 无 | **1 次**（npth1） |
 * | B 03:41 | 3 条 | **0 次** |
 * | C 04:06 | 无 | **2 次**（npth1、mems） |
 *
 * ⇒ 无盒 2/2 次撞上，有盒 0/1 次。这是机制直接作用的证据，不需要统计。
 *
 * ── 这条闸门查什么 ─────────────────────────────────────────────────
 *
 * 对每个声明了 `_copperVoids` 的设计，找出「有盒」与「无盒」的构建对，然后：
 *
 *   ① **有盒构建里，布线器不许再点名落在盒子范围内的 Slot Region 障碍**
 *      —— 如果禁区生效了，布线器根本不会把走线送到那里，也就不会记这条
 *   ② **无盒构建里应当能观察到这类撞上**（否则这条闸门没有对照，是空检查）
 *      —— 观察不到不算失败，但必须如实报「没有对照样本」
 *
 * 判据① 是硬失败；判据② 决定「这个结论有没有对照支撑」。
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 有盒构建仍撞上 / 2 环境问题或没有样本
 *
 * 用法: node test/void-blocked-router.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_VBR_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const TOL = 2;     // bbox 与盒子逐边容差（mil）

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

// ── 收集：每个产物的 boxes + 布线器点名 ────────────────────────────
const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;

  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const tele = new Map();
  for (const e of (lg.entries || [])) {
    if (e && typeof e === 'object' && e.s && !tele.has(e.s)) tele.set(e.s, e.v);
  }

  let name = null;
  try {
    name = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name;
  } catch { /* 无快照 */ }
  if (!name) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) name = m[1]; }
  if (!name) continue;

  // 建成的禁布区（keepoutBox 是实际生效的范围）
  const cv = tele.get('copperVoids');
  const boxes = [];
  if (cv && typeof cv === 'object' && Array.isArray(cv.list)) {
    for (const it of cv.list) {
      if (it && Array.isArray(it.keepoutBox) && it.keepoutBox.length === 4) {
        boxes.push({ i: it.i, box: it.keepoutBox });
      }
      if (it && Array.isArray(it.box) && it.box.length === 4) {
        boxes.push({ i: it.i, src: 'declared', box: it.box });
      }
    }
  }

  // 布线器点名
  const hits = [];
  for (const key of ['trackRerouted', 'trackDogleg']) {
    const v = tele.get(key);
    if (!v || typeof v !== 'object') continue;
    if (v.obstacleType !== 'Slot Region') continue;
    const bb = Array.isArray(v.padBBox) ? v.padBBox : (Array.isArray(v.bBox) ? v.bBox : null);
    hits.push({ key, bBox: bb, net: v.net });
  }

  // 板框：用于按板框分组（不同板框的布局空间不同，叶子数不可比）
  let W = null, H = null, leaves = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    W = r.boardWidthMil;
    H = r.boardHeightMil;
    leaves = (r.gates || {}).drcLeafCount;
  } catch { /* 无 _run.json */ }

  rows.push({ dir: d, name, boxes, hits, W, H, leaves });
}

console.log('禁布区「布线器承认」闸门 —— 用布线器自己的遥测证明禁区挡住了它');
console.log('='.repeat(84));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  有 _log.json 的产物：${rows.length}`);
console.log('');

// 只关心两类：有盒的、以及同设计无盒的（作对照）
const byDesign = new Map();
for (const r of rows) {
  if (!byDesign.has(r.name)) byDesign.set(r.name, []);
  byDesign.get(r.name).push(r);
}

const hitBox = (h, boxes) => {
  if (!h.bBox) return null;
  for (const b of boxes) {
    if (h.bBox.every((v, i) => Math.abs(v - b.box[i]) <= TOL)) return b;
  }
  return null;
};

let groupsWithControl = 0;      // (设计, 板框) 分组数 —— 「几个可比的对照块」
let groupsWithoutControl = 0;   // 有盒但没有同板框无盒peer的分组
let runsWithControl = 0;        // 有盒构建中，属于有对照分组的那几次
let totalWithBoxRuns = 0;
let withBoxHits = 0;
const badDetail = [];

for (const [name, runs] of byDesign) {
  const withBox = runs.filter((r) => r.boxes.length > 0);
  const noBox = runs.filter((r) => r.boxes.length === 0);
  if (!withBox.length) continue;

  // ① 有盒构建里，不许有撞上落在盒子内的 Slot Region
  for (const r of withBox) {
    for (const h of r.hits) {
      const b = hitBox(h, r.boxes);
      if (b) {
        withBoxHits++;
        badDetail.push(`${name} ${r.dir.slice(-15)}: ${h.key} 撞上落在盒子 #${b.i} 内的 Slot Region（bBox ${JSON.stringify(h.bBox)}）`);
      }
    }
  }

  // ② 对照：**同一板框**的无盒构建里应能观察到撞上
  //
  // 不按板框分组就比是错的 —— 实测 Mic_V5 的无盒全是 1300×3700，
  // 有盒里有 12 次是 1625×3700，布局空间不同。
  totalWithBoxRuns += withBox.length;
  // 按 (板框) 分组算，不是按构建算 —— 否则「几组对照」会被误报成「几个设计」
  const sizes = new Set(withBox.map((r) => `${r.W}x${r.H}`));
  for (const size of sizes) {
    const wbSize = withBox.filter((r) => `${r.W}x${r.H}` === size);
    const nbSize = noBox.filter((r) => `${r.W}x${r.H}` === size);
    if (!nbSize.length) { groupsWithoutControl++; continue; }
    const observed = nbSize.some((r) => r.hits.some((h) => hitBox(h, wbSize[0].boxes)));
    if (observed) {
      groupsWithControl++;
      runsWithControl += wbSize.length;
    } else {
      groupsWithoutControl++;
    }
  }
}

// ★ 按 (设计, 板框) 分组：不同板框的布局空间不同，混在一起比是错的。
//
// 实测踩过：Mic_V5 的无盒 6 次**全部**是 1300×3700，而有盒 64 次里
// 52 次 1300×3700 + 12 次 1625×3700。不分组就直接拿 64 比 6，混了板框这个变量。
console.log('  有盒 / 无盒 构建对（按 设计 + 板框 分组）：');
console.log('  ' + '设计 @ 板框'.padEnd(40) + '有盒'.padEnd(6) + '无盒'.padEnd(6)
  + '无盒撞上'.padEnd(10) + '叶子0 率（有盒 / 无盒）');
console.log('  ' + '-'.repeat(94));

const groups = new Map();
for (const r of rows) {
  const size = (Number.isFinite(r.W) && Number.isFinite(r.H)) ? `${r.W}x${r.H}` : '?';
  const k = `${r.name} @ ${size}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

const groupRows = [];
for (const [k, runs] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const wb = runs.filter((r) => r.boxes.length > 0);
  const nb = runs.filter((r) => r.boxes.length === 0);
  if (!wb.length) continue;
  const refBoxes = wb[0].boxes;
  const nObs = nb.filter((r) => r.hits.some((h) => hitBox(h, refBoxes))).length;

  const rate = (arr) => {
    const lv = arr.map((r) => r.leaves).filter((x) => Number.isFinite(x));
    if (!lv.length) return '—';
    const z = lv.filter((x) => x === 0).length;
    return `${z}/${lv.length} (${Math.round((100 * z) / lv.length)}%)`;
  };

  console.log('  ' + k.slice(0, 38).padEnd(40)
    + String(wb.length).padEnd(6) + String(nb.length).padEnd(6)
    + (nb.length ? `${nObs}/${nb.length}`.padEnd(10) : `${C.yellow}无对照${C.reset}`.padEnd(10))
    + `${rate(wb)} / ${rate(nb)}`);

  groupRows.push({ k, wb: wb.length, nb: nb.length, nObs, wbHits: 0 });
}
console.log('');

if (!byDesign.size) {
  console.error('✗ 0 个设计有禁布区遥测 —— 没测成，不是通过');
  process.exit(2);
}

check('① 有盒构建里，布线器不再点名落在禁布区范围内的 Slot Region 障碍',
  withBoxHits === 0,
  withBoxHits === 0 ? '0 次撞上' : badDetail.slice(0, 3).join(' | '));

check('② 存在同板框的「无盒」对照，且对照里确实观察到布线器撞上',
  groupsWithControl > 0,
  groupsWithControl > 0
    ? `${groupsWithControl} 个（设计 × 板框）对照块成立，覆盖 ${runsWithControl}/${totalWithBoxRuns} 次有盒构建`
    : `${C.yellow}没有对照样本 —— 判据① 目前只是一个「没观察到」${C.reset}`);

if (groupsWithoutControl > 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${groupsWithoutControl} 个（设计 × 板框）分组有盒但无同板框无盒对照 `
    + `—— 那些分组上判据① 没有对照支撑`);
}

// ── 补充证据：同板框下的叶子归零率 ────────────────────────────────
//
// 这**不是判据**（§9.21 已证叶子是随机量，Mic_V3 总叶子范围 7~62），
// 但在样本量足够时（Mic_V5：无盒 6 / 有盒 52）0% vs 90% 是有信息量的。
// 如实列出供读者判断，不写成结论。
console.log('  补充证据（非判据）：同板框下的叶子归零率');
let supLines = 0;
for (const [k, runs] of groups.entries()) {
  const wb = runs.filter((r) => r.boxes.length > 0);
  const nb = runs.filter((r) => r.boxes.length === 0);
  if (!wb.length || !nb.length) continue;
  const rate = (arr) => {
    const lv = arr.map((r) => r.leaves).filter((x) => Number.isFinite(x));
    if (!lv.length) return null;
    const z = lv.filter((x) => x === 0).length;
    return { z, n: lv.length, pct: Math.round((100 * z) / lv.length),
      min: Math.min(...lv), max: Math.max(...lv) };
  };
  const a = rate(wb), b = rate(nb);
  if (!a || !b) continue;
  console.log(`    ${k}`);
  console.log(`      有盒 ${a.n} 次：叶子0 ${a.z}/${a.n} = ${a.pct}%，范围 [${a.min}, ${a.max}]`);
  console.log(`      无盒 ${b.n} 次：叶子0 ${b.z}/${b.n} = ${b.pct}%，范围 [${b.min}, ${b.max}]`);
  supLines++;
}
if (!supLines) console.log('    （没有同板框的有盒/无盒对照）');
console.log('');

console.log('');
console.log('  为什么这条闸门比数 DRC 叶子强：');
console.log('    叶子数是 7 种类型之和，每种都有随机性 ⇒ 总叶子波动巨大（Mic_V3 是 7~62）。');
console.log('    但「布线器把某处报成 Slot Region 障碍」是当场行为，有坐标可核对。');
console.log('    它自己说撞了哪里 —— 不需要统计推断。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`VOID-BLOCKED-ROUTER=PASS  有盒构建 0 次撞上`
  + `（${groupsWithControl} 个（设计 × 板框）对照块成立，`
  + `覆盖 ${runsWithControl}/${totalWithBoxRuns} 次有盒构建）`);
process.exit(0);
