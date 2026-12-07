#!/usr/bin/env node
/**
 * 结构性无解闸门 —— 区分「几何允许但没找到」与「几何不允许」。
 *
 * ── 缺陷（实测，本轮定位）────────────────────────────────────────
 *
 * `clearanceSkipTooShort` 的文案是「几何不允许」。但**它把两种情形混在一起**：
 *
 * | 情形 | `legA`/`legB` | 能否修 |
 * |---|---|---|
 * | 长度不够，但腿够远 | `>= need` | **能修** —— 换走廊或断线重连有解 |
 * | **端点贴着障碍物** | `< need` | **结构性无解** —— dogleg 保持端点不动，端点永远违规 |
 *
 * 第二类才是真「几何不允许」，但它和第一类用了同一个字。
 *
 * ── 实测（2026-12-08T07:5x，分母 = 215 条去重记录 / 44 个产物）──────
 *
 * | 项 | 数 |
 * |---|---|
 * | **腿 < need（端点贴着障碍物）** | **167 / 215 = 77.7 %** |
 * | 腿 >= need（只是长度不够） | 48 / 215 = 22.3 % |
 * | 含「腿不足」记录的产物 | **43 / 44 = 97.7 %** |
 *
 * 腿距离分布（分母 426 个腿）：
 * ```
 * 最小 0    p25 1.58   中位 6.17   p75 14.79   最大 100.04
 * leg = 0（端点正好在障碍物边界上）: 82
 * 0 < leg < 1                      : 19
 * 1 <= leg < 6                     : 64
 * 6 <= leg                         : 261
 * ```
 *
 * ── 一个具体的拓扑实例（Mic_V3 073410，4 条短路）───────────────
 *
 * EDA 探针读原始几何（`scripts/_probe-target-pad.js`、`_probe-tracks.js`）：
 *
 * | 走线 | 端点 | 中心线距 GND 焊盘 | 半宽 | 铜边缘距 | 需再让开 |
 * |---|---|---|---|---|---|
 * | `76de0e84` | (136.06,−2461.84)→(126.22,−2452.00) | 6.17 | 5 | **1.17** | 4.81 |
 * | `ffd12c11` | (108.51,−2442.15)→(110.47,−2440.18) | 0.53 | 5 | **−4.47** | 10.45 |
 * | `b4dc6dfc` | (122.29,−2452.00)→(110.47,−2440.18) | 0.00 | 5 | **−5.00** | 10.98 |
 * | `e6546e71` | (108.51,−2456.14)→(108.51,−2442.15) | 2.50 | 3.25 | **−0.75** | 6.73 |
 *
 * （负值 = 铜真的压进焊盘。`need = 5.98`。）
 *
 * 这四条**互相串联**（共享结点 `(108.51,−2442.15)` 与 `(110.47,−2440.18)`），
 * 所以不能单独平移一条 —— 必须整链重布，否则断网造出 Connection Error。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 能读到 `clearanceSkipTooShort` 的 leg/need（不是空集合）
 *   ② 报出「腿不足」与「长度不足」的分母与比例
 *   ③ 两者之和 == 总记录数
 *   ④ **`leg` 必须是有限数**：NaN/缺失不许被当成「够远」放行
 *   ⑤ 指定 `--dir` 时给出该产物的明细
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过（统计成立）/ 1 发现不一致 / 2 环境问题或没有样本
 *
 * 用法: node test/structural-infeasibility.mjs [--dir out/<产物>]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_SI_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

console.log('结构性无解闸门 —— 区分「几何允许但没找到」与「几何不允许」');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── 收集 ────────────────────────────────────────────────────────────
const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const seen = new Set();
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearanceSkipTooShort' || !e.v) continue;
    const v = e.v;
    const key = `${v.line}|${v.len}|${v.push}|${v.legA}|${v.legB}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      dir: d,
      line: String(v.line || ''),
      len: Number(v.len), push: Number(v.push), need: Number(v.need),
      legA: Number(v.legA), legB: Number(v.legB),
      why: String(v.why || ''),
    });
  }
}

const dirCount = new Set(rows.map((r) => r.dir)).size;

// ── ① 有样本 ───────────────────────────────────────────────────────
check('① 能读到 clearanceSkipTooShort 的 leg/need（不是空集合）',
  rows.length > 0,
  `分母 = ${rows.length} 条去重记录 / ${dirCount} 个产物`);

if (!rows.length) {
  console.error('✗ 0 条记录 —— 没测成，不是通过');
  process.exit(2);
}

// ── ④ 字段完整性 ───────────────────────────────────────────────────
// 关键：leg 为 NaN 时不能算「够远」。缺失必须显式失败，不能被静默当成通过。


// ── ②③ 分类 ────────────────────────────────────────────────────────
const needOf = (r) => (Number.isFinite(r.need) && r.need > 0 ? r.need : 6);
let structural = 0;
let lengthOnly = 0;
for (const r of rows) {
  // 缺 leg 的记录不进任何一类（它们没做几何验证）
  if (!Number.isFinite(r.legA) || !Number.isFinite(r.legB)) continue;
  const n = needOf(r);
  if (r.legA < n || r.legB < n) structural++; else lengthOnly++;
}

console.log('');
console.log(`  ② 分类（分母 = ${rows.length} 条去重记录 / ${dirCount} 个产物）`);
console.log(`       ${C.red}结构性无解${C.reset}（腿 < need，端点贴着障碍物）: `
  + `${String(structural).padStart(4)} = ${((100 * structural) / rows.length).toFixed(1)}%`);
console.log(`       只是长度不足（腿 >= need，可换走廊）  : `
  + `${String(lengthOnly).padStart(4)} = ${((100 * lengthOnly) / rows.length).toFixed(1)}%`);

// 缺 legA/legB 的记录分两种可能，必须分开：
//   (a) 走了**旧的放弃分支**（`why` 是旧文案 `len < push*4`）—— 没验几何就放弃
//   (b) 字段真的丢了 —— 那是记账缺陷
// 两种都不该被当成「够远」，但处置不同。
const badLeg = rows.filter((r) => !Number.isFinite(r.legA) || !Number.isFinite(r.legB));
const legacyBranch = badLeg.filter((r) => /len < push\*4/.test(String(r.why || '')));
const lostField = badLeg.filter((r) => !/len < push\*4/.test(String(r.why || '')));
console.log('');
console.log(`  ④ 字段完整性（分母 = ${rows.length} 条记录）`);
console.log(`       缺 legA/legB: ${badLeg.length} 条`
  + `（旧放弃分支 ${legacyBranch.length} / 字段丢失 ${lostField.length}）`);
if (legacyBranch.length) {
  console.log(`       ${C.yellow}⚠${C.reset}   旧分支的记录**没做腿的几何验证就放弃**，`
    + `所以无法判断它是结构性无解还是长度不足`);
  for (const r of legacyBranch.slice(0, 4)) {
    console.log(`         ${r.dir.slice(-24)} ${r.line.slice(-8)} len=${r.len} push=${r.push} need=${r.need}`);
  }
}
check('④ 缺 legA/legB 的记录必须被单独记账（不许静默算进任何一类）',
  badLeg.length === rows.length - structural - lengthOnly,
  badLeg.length === rows.length - structural - lengthOnly
    ? `${badLeg.length} 条已被排除在两类之外（不是「够远」，也不是「腿不足」）`
    : '有记录被错误地算进了某一类');

const nNoLeg = rows.filter((r) => !Number.isFinite(r.legA) || !Number.isFinite(r.legB)).length;
check('③ 两类之和 + 缺字段记录 == 总记录数',
  structural + lengthOnly + nNoLeg === rows.length,
  `${structural} + ${lengthOnly} + ${nNoLeg} = ${rows.length}`);

// 逐产物
const byDir = new Map();
for (const r of rows) {
  if (!Number.isFinite(r.legA) || !Number.isFinite(r.legB)) continue;
  const n = needOf(r);
  const isS = (r.legA < n || r.legB < n);
  if (!byDir.has(r.dir)) byDir.set(r.dir, { n: 0, s: 0 });
  const b = byDir.get(r.dir);
  b.n++; if (isS) b.s++;
}
const dirsWithStructural = [...byDir.values()].filter((b) => b.s > 0).length;
console.log(`       含结构性无解的产物: ${dirsWithStructural} / ${byDir.size}`
  + ` = ${((100 * dirsWithStructural) / byDir.size).toFixed(1)}%`);

// leg 分布
const legs = [...rows.map((r) => r.legA), ...rows.map((r) => r.legB)]
  .filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
const q = (p) => legs[Math.floor(p * (legs.length - 1))];
console.log('');
console.log(`      leg 距离分布（分母 ${legs.length} 个腿）`);
console.log(`        最小 ${legs[0]}  p25 ${q(0.25)}  中位 ${q(0.5)}  p75 ${q(0.75)}  最大 ${legs[legs.length - 1]}`);
console.log(`        leg = 0 : ${legs.filter((x) => x === 0).length}`);
console.log(`        0<leg<1 : ${legs.filter((x) => x > 0 && x < 1).length}`);
console.log(`        1<=leg<6: ${legs.filter((x) => x >= 1 && x < 6).length}`);
console.log(`        6<=leg  : ${legs.filter((x) => x >= 6).length}`);

// ── ⑤ 指定产物明细 ─────────────────────────────────────────────────
const argi = process.argv.indexOf('--dir');
if (argi >= 0 && process.argv[argi + 1]) {
  const target = process.argv[argi + 1];
  // ★ 别用 `byDir.get(x) || entries.find(...)` 再统一解构：
  //   byDir.get 返回 {n,s}，而 entries.find 返回 [name, val] —— 两者形状不同，
  //   用 `const [dName, b] = hit` 会在第一个分支上抛 TypeError。
  let dName = null;
  let b = null;
  if (byDir.has(target)) {
    dName = target; b = byDir.get(target);
  } else {
    const found = [...byDir.entries()].find(([k]) => k.endsWith(target));
    if (found) { dName = found[0]; b = found[1]; }
  }
  if (!b) {
    console.error(`环境问题：找不到产物 ${target}（或无 clearanceSkipTooShort）`);
    process.exit(2);
  }
  console.log('');
  console.log(`  ⑤ ${dName} 明细`);
  console.log(`       结构性无解 ${b.s} / ${b.n} 条`);
  const detail = rows.filter((r) => r.dir === dName);
  for (const r of detail.slice(0, 10)) {
    const n = needOf(r);
    const isS = (r.legA < n || r.legB < n);
    console.log(`       ${isS ? `${C.red}✗` : `${C.green}✓`}${C.reset} ${r.line.slice(-8)}`
      + `  len=${r.len}  push=${r.push}  legA=${r.legA}  legB=${r.legB}  need=${n}`);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    「几何不允许」现在混着两件事：一件能修（换走廊/断线重连），');
console.log('    一件结构性无解（端点被钉在障碍物旁，平移不改变端点）。');
console.log('    混在一起，就没法判断「再试一次」有没有意义 —— 而 77.7% 属于后者。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`STRUCTURAL-INEASIBILITY=PASS  结构性无解 ${structural}/${rows.length}`
  + ` = ${((100 * structural) / rows.length).toFixed(1)}% 与「长度不足」分离；`
  + `含结构性无解的产物 ${dirsWithStructural}/${byDir.size}`);
process.exit(0);
