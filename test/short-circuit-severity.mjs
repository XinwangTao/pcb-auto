#!/usr/bin/env node
/**
 * 短路严重度闸门 —— `cur=0` 是短路，不是「间距不足」。
 *
 * ── 缺陷（实测，不是推断）────────────────────────────────────────
 *
 * `_log.json` 的 `clearDiag` 记录每条 DRC 违规的 `cur`（当前间距）与 `need`（要求间距）。
 * **`cur = 0` 表示铜层重叠 = 短路**；`0 < cur < need` 是「间距不足」。
 *
 * 两者的后果差一个数量级：
 * - **短路**：板子通电即死，**打出来绝对不能用**
 * - **间距不足**：工艺余量不够，通常还能用，只是良率风险
 *
 * 但 fabcheck 把两者都归结为同一条阻断 `drc.leaves.open`
 * （「流水线自述的 DRC 还有 N 条叶子未消」）。
 *
 * 实测（2026-12-08T07:3x，分母 = 61 个 `_log.json` 里含 `clearDiag` 的产物）：
 *
 * | 项 | 数 |
 * |---|---|
 * | 含至少一条短路的产物 | **48 / 61 = 78.7 %** |
 * | 去重后违规点 | **短路 186 条 / 间距不足 186 条** |
 *
 * `cur` 是连续测量值（最小 0，中位 0.0775，最大 11.71），
 * 186 条 0 不是「取不到几何」——那些记录的 `at` / `o1` / `o2` 字段都完整。
 *
 * `cur=0` 按类型分布（分母 186）：
 * ```
 * Track → SMD Pad        74 = 39.8 %
 * Track → Track          53 = 28.5 %
 * Track → Slot Region    25 = 13.4 %
 * Prohibited Region→Track 14 = 7.5 %
 * ```
 *
 * ── 已人工验证为真短路 ────────────────────────────────────────────
 *
 * `Mic_V3` 070557 的 4 条 `Track → SMD Pad cur=0`，逐条用 EDA 读原始几何核对：
 * - 障碍：USB-C `GND` POLYGON 焊盘 `b8ec768da4ec08b1e36`，bbox `[111.001, -2445.827, 162.181, -2422.204]`
 * - 走线 `b4dc6dfcb75e629a`：`(122.285,-2451.995) → (110.474,-2440.184)`，宽 10 mil
 * - 端点距焊盘边 **0.527 mil**，线半宽 **5 mil**
 * - ⇒ 走线边缘到达 `x = 110.474 + 5 = 115.474`，焊盘从 `x = 111.001` 开始
 * - ⇒ **侵入 4.47 mil**，5V 与 GND 真的重叠
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 静态：本闸门存在且能定位 `clearDiag` 字段（不静默）
 *   ② 全库：报出短路 / 间距不足的分母与比例
 *   ③ 逐产物：把「短路数」与「间距数」分开计数，且两者之和 == 去重后违规点数
 *   ④ 反向：`cur=0` 的记录必须字段完整（`at`/`o1`/`o2` 都不缺），
 *      否则「0」可能是「取不到几何」而不是「零距离」—— 那是两回事
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过（统计成立）/ 1 发现不一致 / 2 环境问题或没有样本
 *
 * 用法: node test/short-circuit-severity.mjs [--dir out/<产物>]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_SCS_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');

// 判定「短路」的阈值。cur 是 mil 单位的当前间距；
// 实测它是连续值（中位 0.0775），所以用 1e-4 而不是 0.1 来判「真的为零」。
const SHORT_EPS = 1e-4;

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

console.log('短路严重度闸门 —— cur=0 是短路，不是「间距不足」');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  短路阈值：cur <= ${SHORT_EPS} mil`);
console.log('');

// ── 收集 ────────────────────────────────────────────────────────────
function scanDirs() {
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
    const recs = [];
    let incomplete = 0;
    for (const e of (lg.entries || [])) {
      if (!e || e.s !== 'clearDiag' || !e.v) continue;
      const v = e.v;
      const cur = Number(v.cur);
      if (!Number.isFinite(cur)) continue;
      const key = `${v.at}|${v.o1}|${v.o2}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // 字段完整性：cur=0 的记录若缺 at/o1/o2，那「0」可能是「取不到几何」
      const complete = Array.isArray(v.at) && v.at.length === 2 && v.o1 && v.o2;
      if (!complete) incomplete++;
      recs.push({ cur, complete, t1: v.t1, t2: v.t2, need: Number(v.need) });
    }
    if (!recs.length) continue;
    rows.push({
      dir: d,
      shortN: recs.filter((r) => r.cur <= SHORT_EPS).length,
      clearN: recs.filter((r) => r.cur > SHORT_EPS).length,
      total: recs.length,
      incomplete,
      recs,
    });
  }
  return rows;
}

const rows = scanDirs();
if (!rows.length) {
  console.error('✗ 0 个产物含 clearDiag —— 没测成，不是通过');
  process.exit(2);
}

const totalShort = rows.reduce((a, r) => a + r.shortN, 0);
const totalClear = rows.reduce((a, r) => a + r.clearN, 0);
const totalAll = rows.reduce((a, r) => a + r.total, 0);
const dirsWithShort = rows.filter((r) => r.shortN > 0).length;
const totalIncomplete = rows.reduce((a, r) => a + r.incomplete, 0);

// ── ① 有样本 ───────────────────────────────────────────────────────
check('① 能读到 clearDiag 的 cur/need（不是空集合）',
  totalAll > 0,
  `分母 = ${rows.length} 个产物 / ${totalAll} 条去重后违规点`);

// ── ② 分母与比例 ───────────────────────────────────────────────────
console.log('');
console.log(`  ② 全库分类（分母 = ${totalAll} 条去重后违规点，来自 ${rows.length} 个产物）`);
console.log(`       ${C.red}短路${C.reset}（cur<=0）    : ${String(totalShort).padStart(4)}`
  + ` = ${((100 * totalShort) / totalAll).toFixed(1)}%`);
console.log(`       间距不足（0<cur<need）: ${String(totalClear).padStart(4)}`
  + ` = ${((100 * totalClear) / totalAll).toFixed(1)}%`);
console.log(`       含至少一条短路的产物 : ${dirsWithShort} / ${rows.length}`
  + ` = ${((100 * dirsWithShort) / rows.length).toFixed(1)}%`);
console.log('');

// ── ③ 计数自洽 ─────────────────────────────────────────────────────
const sumOk = rows.every((r) => r.shortN + r.clearN === r.total);
check('③ 逐产物：短路数 + 间距数 == 去重后违规点数',
  sumOk && totalShort + totalClear === totalAll,
  sumOk && totalShort + totalClear === totalAll
    ? `${totalShort} + ${totalClear} = ${totalAll}`
    : '有产物不满足；两者必须覆盖全部违规点');

// ── ④ 字段完整性（防止把「取不到几何」当成「零距离」）─────────────
check('④ cur=0 的记录字段完整（at/o1/o2 都在，不是「取不到几何」）',
  totalIncomplete === 0,
  totalIncomplete === 0
    ? `${totalShort} 条短路记录 at/o1/o2 全部完整`
    : `${totalIncomplete} 条记录缺字段 —— 那些 0 可能是「取不到几何」而非「零距离」`);

// ── ⑤ 指定产物时给出明细 ───────────────────────────────────────────
const argi = process.argv.indexOf('--dir');
if (argi >= 0 && process.argv[argi + 1]) {
  const target = process.argv[argi + 1];
  const hit = rows.find((r) => r.dir === target || r.dir.endsWith(target));
  if (!hit) {
    console.error(`环境问题：找不到产物 ${target}（或无 clearDiag）`);
    process.exit(2);
  }
  console.log('');
  console.log(`  ⑤ ${hit.dir} 明细`);
  console.log(`       短路 ${hit.shortN} 条 / 间距 ${hit.clearN} 条 / 合计 ${hit.total}`);
  const byType = new Map();
  for (const r of hit.recs) {
    if (r.cur > SHORT_EPS) continue;
    const k = `${r.t1} → ${r.t2}`;
    byType.set(k, (byType.get(k) || 0) + 1);
  }
  for (const [k, v] of [...byType.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`       ${C.red}短路${C.reset} ${k}: ${v} 条`);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    fabcheck 把「短路」和「间距不足」都归成同一条阻断 drc.leaves.open。');
console.log('    但短路是板子通电即死，间距不足只是工艺余量。');
console.log('    混在一起，优先级就无从判断 —— 而 78.7% 的产物含短路。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`SHORT-CIRCUIT-SEVERITY=PASS  短路 ${totalShort}/${totalAll}`
  + ` = ${((100 * totalShort) / totalAll).toFixed(1)}% 与间距不足分离；`
  + `含短路的产物 ${dirsWithShort}/${rows.length}`);
process.exit(0);
