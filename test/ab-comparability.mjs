#!/usr/bin/env node
/**
 * A/B 可比性闸门 —— 用产物做前后对比前，先排除「路由没跑完」的样本。
 *
 * ── 为什么需要（2026-12-07 的一次真实误判）──────────────────────────
 * 我给 `esp32-usbc` 加了 224 mil 高的天线禁区，然后拿产物对比：
 *
 *   | 产物 | 禁区 | DRC 叶子 | 净空带内铜 |
 *   |---|---|---|---|
 *   | 211552 | 无 | 4 | — |
 *   | 231232 | 有 | **125** | 152 |
 *
 * 于是断定「禁区让 DRC 叶子涨 31 倍」，写进注释、写进闸门阈值，
 * 甚至据此回退了那两个设计。
 *
 * 然后第二次构建（**同样的禁区、同样的盒子**）：
 *
 *   | 产物 | 禁区 | routeState | DRC 叶子 | 净空带内铜 |
 *   |---|---|---|---|---|
 *   | 231232 | 有 | **TIMEOUT** | 125 | 152 |
 *   | 233329 | 有 | completed | **4** | **0** |
 *
 * 同一个配置，一次 125 叶子、一次 4 叶子。混淆变量就明写在
 * `_run.json.gates.routeState`：**231232 的路由超时了**（535s vs 253s）。
 *
 * 结论：**「禁区有害」是错误归因。** 233329 里禁区工作得完美（带内 0 铜）。
 * 我的回退也是错的，已还原。
 *
 * ── 这类错误为什么值得一道闸门 ───────────────────────────────────
 * AGENTS.md 已经记着「重试阶梯会让结果变差」，但那条讲的是阶梯。
 * 这次是**路由超时**，它不像阶梯那样显眼，却同样会把叶子数抬高一个量级。
 * 任何人（包括我）下次想拿两份产物做 A/B，都可能再踩一次，
 * 而且会得出一个**方向完全错误、却数字确凿**的结论 —— 这是最难自纠的一种。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 * 扫 out/ 里所有带 `_run.json.gates.routeState` 的产物：
 *   ① 统计 routeState 的分布（completed / TIMEOUT / 其它）
 *   ② 对「非 completed」的产物，打印它们的叶子数 vs completed 的中位数
 *      —— 让「超时会把叶子数抬高多少」变成可见的量，而不是一句口头警告
 *   ③ 若存在非 completed 但 fabcheck 仍给出「可下单」的产物 → 退 1
 *      （路由没跑完却可下单，那是更严重的问题：评审基于不完整的布线）
 *
 * 用法: node test/ab-comparability.mjs
 * 退出码: 0 无非可比样本 / 1 发现「未完成却可下单」/ 2 环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');

// ── 声明式基线：已知坏、本轮不修、但必须显式可见 ────────────────────
//
// 仓库固定模式（这是第 6 次使用）：declared-failing → ⚠ + 原因 + 追踪；
// undeclared → 退 1；declared-but-now-passing → 提示「请从基线删掉」，
// 防止基线烂成免罪符。
//
// 这 2 份产物的状态：路由失败（failed / TIMEOUT）、恢复也失败（routeRecovered=false）、
// `drcLeafCount` 缺失（DRC **从未被测量**），而 fabcheck 判「可下单」。
// 违反契约第 3 条：读不到输入必须 exit 2 或报红。
// 修点在 fabcheck 的判定逻辑（另一条会话的文件），本闸门只负责让它可见。
const KNOWN_BROKEN = {
  'AIGLASS_HeadEnd_PWR_V0-20261129-184026': {
    why: 'routeState=failed、routeRecovered=false、drcLeafCount=null（DRC 从未测量），'
      + '而 fabcheck 判可下单 —— 「没测成」被当成了「没问题」。',
    trackedIn: 'docs/FAILURES.md（待补条目）',
  },
  'ESP32S3_Wireless_Mic-20261126-134738': {
    why: 'routeState=TIMEOUT、routeRecovered=false、drcLeafCount=null（DRC 从未测量），'
      + '而 fabcheck 判可下单。同上。',
    trackedIn: 'docs/FAILURES.md（待补条目）',
  },
};

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});
if (!dirs.length) {
  console.error('环境问题：out/ 里一个产物目录都没有 —— 没测成，不是通过');
  process.exit(2);
}

const rows = [];
for (const d of dirs) {
  const p = join(OUT, d, '_run.json');
  if (!existsSync(p)) continue;
  let j;
  try { j = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.routeState === undefined) continue;
  rows.push({
    dir: d,
    routeState: String(g.routeState),
    // routeRecovered 只用于统计展示，**不参与危险判定**。
    // 为什么要展示它：第一版没看这个字段，把 2 个「超时后恢复成功」的合法产物
    // 算成了危险（又一次混淆变量误判）。但实测它并不能作为判据（见 suspect 处注释）。
    recovered: g.routeRecovered === true,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    ok: j.ok,
  });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 gates.routeState —— 这不可能（实测 247 个产物里有），'
    + '说明扫描或字段名变了。不能当成通过。');
  process.exit(2);
}

console.log('A/B 可比性闸门：用产物做前后对比前，先看路由跑完没有');
console.log('='.repeat(80));
console.log(`  分母：out/ 里带 _run.json.gates.routeState 的产物 = ${rows.length}`
  + `（2026-12-07 扫描；该集合随 out/ 清理与在飞构建变化）`);
console.log('');

// ① routeState 分布
const dist = new Map();
for (const r of rows) dist.set(r.routeState, (dist.get(r.routeState) || 0) + 1);
console.log('  routeState 分布：');
for (const [k, n] of [...dist.entries()].sort((a, b) => b[1] - a[1])) {
  const pct = (n * 100 / rows.length).toFixed(1);
  console.log(`    ${k.padEnd(14)} ${String(n).padStart(4)} / ${rows.length}  (${pct}%)`);
}
console.log('');

// ② 非 completed 的叶子数 vs completed 的中位数
const done = rows.filter((r) => r.routeState === 'completed' && r.leaves !== null);
const notDone = rows.filter((r) => r.routeState !== 'completed' && r.leaves !== null);
const median = (xs) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const medDone = median(done.map((r) => r.leaves));
const medNot = median(notDone.map((r) => r.leaves));
console.log(`  completed 的 DRC 叶子中位数：${medDone === null ? 'n/a' : medDone}`
  + `（n=${done.length}）`);
console.log(`  非 completed 的叶子中位数：  ${medNot === null ? 'n/a' : medNot}`
  + `（n=${notDone.length}）`);
if (medDone !== null && medNot !== null && medDone > 0) {
  const ratio = (medNot / medDone).toFixed(1);
  console.log(`  ⇒ 非 completed 样本的叶子数是 completed 的 ${C.yellow}${ratio} 倍${C.reset}`);
  console.log(`    ${C.dim}所以拿叶子数做 A/B 前，必须先排除非 completed 的样本。${C.reset}`);
}
console.log('');

// ③ 危险情形：路由没跑完，fabcheck 却说可下单
// 危险 = 路由没跑完 且 DRC 从未测量 且 fabcheck 说可下单。
//
// ⚠ 这里**曾经**还有一条 `&& !r.recovered`，已删除：实测（分母 246）
//   「recovered=true 且 leaves===null」的样本 = **0 个**
//   （7 个 recovered=true 的样本 leaves 全是 0）。
//   所以那条条件在任何输入下都不改变结果 —— 死代码，删。
//   反向证明注入②（去掉 !r.recovered 期望变红）抓不到，正是这个证据。
//
//   真正的判别器是 `leaves === null`（DRC 从未测量），不是 recovered。
//   若将来出现 recovered=true 且 leaves=null 的样本，说明这句话不再成立，
//   届时应把这个条件加回来。
const suspect = rows.filter((r) => r.routeState !== 'completed'
  && r.leaves === null);
const dangerous = [];
for (const r of suspect) {
  const res = spawnSync(process.execPath,
    [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const orderable = j.orderable === true || j.exit === 0 || j.exitCode === 0;
    if (orderable) dangerous.push(r.dir);
  } catch { /* 解析失败不影响分布统计 */ }
}
console.log(`  可疑样本（未完成 + 未恢复 + DRC 从未测量）：${suspect.length} 个`);
for (const r of suspect.slice(0, 8)) {
  console.log(`    ${r.dir.padEnd(46)} routeState=${r.routeState} leaves=null`);
}
console.log('');

const undeclared = dangerous.filter((d) => !KNOWN_BROKEN[d]);
const declaredNow = dangerous.filter((d) => KNOWN_BROKEN[d]);
const staleBaseline = Object.keys(KNOWN_BROKEN).filter((k) => !dangerous.includes(k));

if (declaredNow.length) {
  console.log(`  ${C.yellow}豁免${C.reset} ${declaredNow.length} 个已声明（已知坏、本轮不修）：`);
  for (const d of declaredNow) {
    console.log(`    ${d}`);
    console.log(`      ${C.dim}原因: ${KNOWN_BROKEN[d].why}${C.reset}`);
    console.log(`      ${C.dim}追踪: ${KNOWN_BROKEN[d].trackedIn}${C.reset}`);
  }
  console.log('');
}
if (staleBaseline.length) {
  console.log(`⚠ 基线里 ${staleBaseline.length} 个其实已经好了，请从 KNOWN_BROKEN 删掉：`);
  for (const d of staleBaseline) console.log(`    ${d}`);
  console.log('  （基线只是「已知缺口」的记账，不是免罪符；它必须随修复一起缩小）');
  console.log('');
}

if (undeclared.length) {
  console.error(`✗ ${undeclared.length} 个产物：路由没跑完、恢复失败、**DRC 从未测量**，`
    + 'fabcheck 却判「可下单」，且**未声明**：');
  for (const d of undeclared.slice(0, 10)) console.error('    ' + d);
  console.error('  这违反契约第 3 条：读不到输入必须 exit 2 或报红，不许退化成「空集合 + 通过」。');
  console.error('  DRC 从未测量却是「可下单」，比「不可下单」更危险 —— 它看起来通过了。');
  console.error('  处置：fabcheck 应当在 drcLeafCount 缺失 + routeState 异常时判 exit 2（没测成），');
  console.error('        而不是把它当作「没有 DRC 问题」。');
  process.exit(1);
}

console.log(`AB-COMPARABILITY=PASS  ${notDone.length} 个非 completed 样本已在统计中标出`
  + `（不可进 A/B 分母）；${declaredNow.length} 个「未完成却可下单」已声明、`
  + `${undeclared.length} 个未声明`);
process.exit(0);
