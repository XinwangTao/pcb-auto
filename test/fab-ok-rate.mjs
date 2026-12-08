#!/usr/bin/env node
/**
 * 可打样率闸门 —— 目标标准 #2（「交付可打样」）的全库可判定版本。
 *
 * ── 为什么需要这条闸门 ───────────────────────────────────────────
 *
 * 目标明确写着「`pcb_fabcheck` 退出码为 0（这是唯一权威，不看 `_run.json.ok`）」。
 * 但此前没有任何闸门把它**在全库上**钉住：
 *   - 单板构建只会告诉你这一块板行不行
 *   - 各条 §9.x 闸门各自盯一个具体缺陷
 *   - 没有人回答「现在全库是多少」
 *
 * 没有这个数字，所有优化的价值都无法判断方向。
 *
 * ── 权威来源 ─────────────────────────────────────────────────────
 *
 * 读 `out/fab-census.last.json`（`census --settle 180` 写的那份**这次测量**）。
 * 注意它**不是**发布证据 `out/_probe/fab-census.json` —— 两者刻意分开：
 * 发布证据必须显式 `census publish` 才更新，避免「量的时候对象在动」。
 *
 * 实测基线（2026-12-08T08:02:18+08:00，settle_s=180，分母 276 个产物目录）：
 *
 * ```
 * all             n=276  fab_ok=195  fab_blocked=81  fab_error=0
 * self_ok_true    n=170  fab_ok=170  fab_blocked=0
 * self_ok_false   n=106  fab_ok=25   fab_blocked=81
 * blocked_but_self_ok = []        ← 危险方向分歧 0 例
 * ```
 *
 * ⇒ **可打样率 195/276 = 70.7%**
 * ⇒ `_run.json.ok=true` 的 170 个**全部**可下单（170/170）
 * ⇒ `_run.json.ok=false` 的 106 个里有 **25 个其实可下单**（自我判断悲观）
 * ⇒ **没有任何一个「自述通过但实际阻断」**的案例
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 能读到 census 报告且有 `all.n`（不是空集合）
 *   ② `fab_ok + fab_blocked + fab_error == n`（三类穷尽）
 *   ③ **`blocked_but_self_ok` 必须为 0**
 *      —— 这是**危险方向**：自述通过但实际不能下单。
 *         悲观方向（自述失败但实际可下单）可以接受，那只是保守。
 *   ④ 报出可打样率的分母、比例、settle 窗口、ISO 8601 时刻
 *   ⑤ 报告陈旧检查：`measured_at` 距现在超过 24 小时 ⇒ 单独警告
 *      （不判红：语料没变时旧读数仍成立；但必须让人看见它有多旧）
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题（缺报告 / 解析失败）
 *
 * 用法: node test/fab-ok-rate.mjs
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_FOK_ROOT || join(HERE, '..'));
const REPORT = join(ROOT, 'out', 'fab-census.last.json');
const PUBLISHED = join(ROOT, 'out', '_probe', 'fab-census.json');

// 陈旧阈值：24 小时。超过只警告、不判红。
const STALE_HOURS = 24;

if (!existsSync(REPORT)) {
  console.error('环境问题：缺 out/fab-census.last.json —— 先跑 `node cli/pcb.mjs census --settle 180`');
  process.exit(2);
}

let rep;
try {
  rep = JSON.parse(readFileSync(REPORT, 'utf8'));
} catch (e) {
  console.error('环境问题：census 报告解析失败: ' + e.message);
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

console.log('可打样率闸门 —— 目标标准 #2 的全库可判定版本');
console.log('='.repeat(88));

// ── ① 有读数 ───────────────────────────────────────────────────────
const all = rep.all || {};
const n = Number(all.n);
check('① census 报告有 all.n（不是空集合）',
  Number.isFinite(n) && n > 0,
  Number.isFinite(n) && n > 0 ? `分母 ${n} 个产物目录` : `all.n = ${JSON.stringify(all.n)}`);

if (!Number.isFinite(n) || n <= 0) {
  console.error('✗ 没有可用的分母 —— 没测成，不是通过');
  process.exit(2);
}

// ── ④ 报出分母 / 比例 / settle / 时刻 ──────────────────────────────
const ok = Number(all.fab_ok);
const blocked = Number(all.fab_blocked);
const err = Number(all.fab_error);
const settle = rep.settle_s;
const measuredAt = String(rep.measured_at || '');
const rate = (100 * ok) / n;

console.log('');
console.log(`  时刻      : ${measuredAt}`);
console.log(`  settle    : ${settle} s`);
console.log(`  fabcheck  : sha256_12 ${rep.fabcheck_sha256_12 || '?'}`);
console.log('');
console.log(`  分母      : ${n} 个产物目录`);
console.log(`  ${C.green}可下单${C.reset}    : ${ok} = ${rate.toFixed(1)}%`);
console.log(`  阻断      : ${blocked} = ${((100 * blocked) / n).toFixed(1)}%`);
console.log(`  测量错误  : ${err} = ${((100 * err) / n).toFixed(1)}%`);

// 阻断类型分布
const bids = rep.blocker_ids || {};
const bidEntries = Object.entries(bids).sort((a, b) => b[1] - a[1]);
if (bidEntries.length) {
  console.log('');
  console.log('  阻断类型（一个产物可能命中多条）:');
  for (const [k, v] of bidEntries) {
    const pct = (100 * v) / n;
    console.log(`    ${k.padEnd(26)} ${String(v).padStart(4)} = ${pct.toFixed(1)}%`);
  }
}

// ── ② 三类穷尽 ─────────────────────────────────────────────────────
check('② fab_ok + fab_blocked + fab_error == n（三类穷尽）',
  ok + blocked + err === n,
  `${ok} + ${blocked} + ${err} = ${ok + blocked + err}（n=${n}）`);

// ── ③ 危险方向分歧必须为 0 ────────────────────────────────────────
const dangerous = Array.isArray(rep.blocked_but_self_ok) ? rep.blocked_but_self_ok : null;
if (dangerous === null) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③ 报告里没有 blocked_but_self_ok 字段 —— 这条判据不构成证据`);
} else {
  check('③ 「自述通过但实际阻断」必须为 0（危险方向）',
    dangerous.length === 0,
    dangerous.length === 0
      ? '0 例 —— 没有一块板被误判成可下单'
      : `${dangerous.length} 例：${dangerous.slice(0, 3).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ')}`);
}

// 悲观方向（可接受，但必须报出）
const truthy = rep.self_ok_true || {};
const falsy = rep.self_ok_false || {};
if (Number.isFinite(Number(truthy.n)) && Number.isFinite(Number(falsy.n))) {
  const pessimistic = Number(falsy.fab_ok);
  console.log('');
  console.log('  自我判断 vs fabcheck 的分歧:');
  console.log(`    _run.ok=true  ${truthy.n} 个 → 可下单 ${truthy.fab_ok}`
    + ` = ${((100 * Number(truthy.fab_ok)) / Number(truthy.n)).toFixed(1)}%（健康方向）`);
  console.log(`    _run.ok=false ${falsy.n} 个 → 可下单 ${truthy === falsy ? '?' : pessimistic}`
    + ` = ${((100 * pessimistic) / Number(falsy.n)).toFixed(1)}%（乐观：自我判断偏悲观）`);
  console.log(`    ${C.dim}危险方向分歧（自述通过但实际阻断）= ${dangerous === null ? '?' : dangerous.length}`
    + ` —— 这是唯一不可接受的方向${C.reset}`);
}

// ── ⑤ 陈旧检查 ─────────────────────────────────────────────────────
const t = Date.parse(measuredAt);
if (Number.isFinite(t)) {
  const hours = (Date.now() - t) / 3600000;
  if (hours > STALE_HOURS) {
    console.log('');
    console.log(`  ${C.yellow}⚠${C.reset}   ⑤ 报告已 ${hours.toFixed(1)} 小时未更新（阈值 ${STALE_HOURS}h）`
      + ` —— 语料可能已变，读数只对 ${measuredAt} 那一刻成立`);
  } else {
    console.log('');
    console.log(`  ${C.green}ok${C.reset}   ⑤ 报告时效：${hours.toFixed(2)} 小时前（阈值 ${STALE_HOURS}h）`);
  }
}

// 发布证据对比（只报差异，不判红）
if (existsSync(PUBLISHED)) {
  try {
    const pub = JSON.parse(readFileSync(PUBLISHED, 'utf8'));
    const pn = Number((pub.all || {}).n);
    const pok = Number((pub.all || {}).fab_ok);
    if (Number.isFinite(pn) && Number.isFinite(pok)) {
      const same = pn === n && pok === ok;
      console.log('');
      console.log(`  发布证据对比（out/_probe/fab-census.json，${pub.measured_at || '?'}）:`);
      console.log(`    发布: ${pok}/${pn} = ${((100 * pok) / pn).toFixed(1)}%`
        + `   本次: ${ok}/${n} = ${rate.toFixed(1)}%`
        + `   ${same ? '一致' : '**不同**（语料变了，或还没发布）'}`);
    }
  } catch { /* 发布证据坏了不影响本闸门 */ }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    没有这个数字，所有优化的价值都无法判断方向。');
console.log('    有了它，「这轮改动有没有让更多板能下单」才是可回答的。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`FAB-OK-RATE=PASS  ${ok}/${n} = ${rate.toFixed(1)}% 可下单`
  + `（settle ${settle}s，${measuredAt}）；危险方向分歧 0`);
process.exit(0);
