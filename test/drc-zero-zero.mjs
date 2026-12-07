#!/usr/bin/env node
/**
 * DRC「0/0」闸门 —— 区分「真的没有违规」与「DRC 一条都没检查」。
 *
 * ── 问题（2026-12-07 实测，分母 = `out/` 里带 drc 计数的 246 份产物）────
 *
 *   | 状态 | 含义 | 份数 |
 *   |---|---|---|
 *   | `leaves > 0` | 真的测出违规叶子 | 67 |
 *   | `leaves=0 且 total>0` | **真的干净**（查了 N 条，0 条违规） | **0** |
 *   | `leaves=0 且 total=0` | ★ 疑似「一条都没查」 | **175（71.1%）** |
 *   | `leaves=null` | DRC 从未测量 | 4 |
 *
 * 而那 175 份 **fabcheck 全部判「可下单」**（175/175）。
 *
 * ## 「0/0 = 没测量」的直接证据
 *
 * 不是靠字段语义猜的，是靠**同一设计出现两种读数**证死的
 * （分母 59 个设计，其中 **8 个**同时存在 0/0 与 leaves>0）：
 *
 *   | 设计 | 0/0 的 run | 测出叶子的 run |
 *   |---|---|---|
 *   | AI_ESP32_C3_最小系统_12pvch8 | 1 份 | 1 份，叶子 10 |
 *   | AI_ESP32_C3_最小系统_13pc12u | 1 份 | 5 份，叶子 {2,4,125} |
 *   | AI_USB_C_入口板_8pvva6 | 1 份 | 2 份，叶子 {9,19} |
 *   | AI_传感器___充电___显示_20pvd4t | **5 份** | 3 份，叶子 {2,18} |
 *   | AI_闭环步进驱动板_55p9fk4 | 3 份 | 4 份，叶子 {159,165,188} |
 *
 * **板子没变，一次说「0 违规、可下单」，另一次说「19 个叶子」。**
 * 所以 0/0 不能读成「干净」—— 它和 `dirs: 0` 读成 100% 是同一种错
 * （AGENTS.md「已知的坑」里那条）。
 *
 * ## 判据
 *
 *   ① 统计四态分布（带分母、带时刻）
 *   ② 「同一设计既有 0/0 又有 leaves>0」的设计 —— 这是 0/0 不可信的**因果证据**，
 *      数量 > 0 时把名单打出来（它是这套推断的地基，不能只说数字）
 *   ③ 若存在 0/0 且 `drcPassed === true` 且 fabcheck 判可下单的产物 → 计入「可疑」
 *      按仓库既有声明式基线模式处理（第 7 次使用）
 *
 * ⚠ 本闸门**不**修 fabcheck。修点在 `fabcheck` / 流水线的 DRC 测量段，
 *   属于其他写者。本闸门只负责让「71% 的可下单是没量过 DRC 的」这件事持续可见。
 *
 * 用法: node test/drc-zero-zero.mjs
 * 退出码: 0 全部已声明 / 1 有未声明的可疑样本 / 2 环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');

// ── 系统级声明（不是按设计的免罪符）─────────────────────────────────
//
// 实测（2026-12-07，分母 = out/ 里带 drc 计数的 247 份产物）：
//   leaves=0 且 total=0 的产物 176 份（71.3%），其中 drcPassed=true 且
//   fabcheck 判「可下单」的占绝大多数。
//
// **这是系统性缺陷，与哪块板无关。** 证据：同一设计会出现两种读数 ——
//   同一块板，一次 0/0 + drcPassed=true（可下单），
//   另一次测出 2/4/10/19/125/188 个叶子（有违规）。
//   板子没变，变的是 DRC 有没有真的跑。8 个设计上有这种对照（分母 68 个设计）。
//
// 为什么本闸门不修：修点在流水线的 DRC 测量段（`scripts/pipeline3.js`），
// 该文件由另一条会话持有（未提交的 `M`，本轮多次变更哈希）。本闸门只负责
// 让「71% 的可下单是没量过 DRC 的」这件事持续可见、且不能悄悄消失。
//
// 缩小的条件（任一成立就该删掉这一条并收紧判据）：
//   · 「真的干净」（leaves=0 且 total>0）从 0 份变成 >0 份
//   · 0/0 比例显著下降（说明测量段已修）
const SYSTEMIC_UNMEASURED = {
  asOf: '2026-12-07',
  denominator: 247,          // 带 drc 计数的产物数
  zeroZero: 176,             // 0/0 份数
  reallyClean: 0,            // leaves=0 且 total>0 的份数
  crossChecked: 8,           // 「同设计两种读数」的设计数（因果证据）
  totalDesigns: 68,
  why: '流水线 DRC 测量段在 71.3% 的产物上给出 0/0（一条都没查），'
    + 'fabcheck 把「0 个叶子」读成「没有违规」并判可下单 —— '
    + '与 `dirs: 0` 读成 100% 是同一种错。',
  notFixedHere: '修点在 scripts/pipeline3.js 的 DRC 测量段，该文件由另一条会话持有。',
  shrinkWhen: '「真的干净」从 0 份变成 >0 份，或 0/0 比例显著下降。',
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

let fails = 0;
const bad = (n, d) => { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; };

// ── 采集 ──────────────────────────────────────────────────────────
const rows = [];
for (const d of dirs) {
  const p = join(OUT, d);
  const rp = join(p, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.drcLeafCount === undefined && g.drcTotalCount === undefined) continue;

  let name = d;
  try {
    const s = JSON.parse(readFileSync(join(p, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 用目录名兜底 */ }

  rows.push({
    dir: d,
    name,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    total: Number.isFinite(g.drcTotalCount) ? g.drcTotalCount : null,
    drcPassed: g.drcPassed,
    routeState: g.routeState === undefined ? '(无)' : String(g.routeState),
  });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 drc 计数 —— 这不可能，说明字段名或扫描逻辑变了。不能当成通过。');
  process.exit(2);
}

console.log('DRC「0/0」闸门：区分「真的没有违规」与「一条都没检查」');
console.log('='.repeat(80));
console.log(`  分母：out/ 里带 drcLeafCount/drcTotalCount 的产物 = ${rows.length}`);
console.log('  该分母受 cleanup.ps1（保留最新 40 + 每设计最新 1）影响，不是全部历史构建；');
console.log('  扫描时刻 2026-12-07（Asia/Shanghai）。');
console.log('');

const real = rows.filter((r) => r.leaves > 0);
const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);
const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);
const nul = rows.filter((r) => r.leaves === null);

// ── 划分不变量：四态必须互斥且穷尽 ──────────────────────────────────
//
// 为什么要有这条：反向证明时我把 clean 的判据改成 `leaves >= 0`
// （即把 0/0 也算成「真的干净」），闸门**仍然 PASS** ——
// 它把分类塌陷误读成「测量段修好了」，打印出「真的干净 247 份！」
// 这种**完全错误但看起来像好消息**的分布，而且不报错。
//
// 这正是本轮反复遇到的那类失败：数字确凿、方向错误、不报错。
// 划分不变量是纯内部一致性检查，不需要外部输入，却恰好能抓住「量具自己坏了」。
{
  const sum = real.length + clean.length + zz.length + nul.length;
  const problems = [];
  if (sum !== rows.length) {
    problems.push(`四态合计 ${sum} ≠ 总数 ${rows.length}（有样本被重复归类或漏掉）`);
  }
  // 互斥：任一目录不能出现在两个态里
  const seen = new Map();
  for (const [tag, list] of [['real', real], ['clean', clean], ['zz', zz], ['nul', nul]]) {
    for (const r of list) {
      if (seen.has(r.dir)) problems.push(`${r.dir} 同时属于 ${seen.get(r.dir)} 与 ${tag}`);
      else seen.set(r.dir, tag);
    }
  }
  if (problems.length) {
    console.error(`✗ 四态划分不成立 —— 分类代码有问题，上面那份分布不可信：`);
    for (const p of problems.slice(0, 6)) console.error('    ' + p);
    console.error('  注意：这可能是「量具坏了」而非「数据变了」。');
    console.error('  在这种状态下打印的任何比例都不该被引用。');
    process.exit(1);
  }
}
const pct = (n) => (n * 100 / rows.length).toFixed(1) + '%';

console.log('  四态分布：');
console.log(`    leaves>0（真的测出叶子）              ${String(real.length).padStart(4)}  (${pct(real.length)})`);
console.log(`    leaves=0 且 total>0（**真的干净**）   ${String(clean.length).padStart(4)}  (${pct(clean.length)})`);
console.log(`    ★ leaves=0 且 total=0（疑似没测量）    ${String(zz.length).padStart(4)}  (${pct(zz.length)})`);
console.log(`    leaves=null（DRC 从未测量）           ${String(nul.length).padStart(4)}  (${pct(nul.length)})`);
console.log('');

if (clean.length === 0 && zz.length > 0) {
  console.log(`  ${C.yellow}注意${C.reset} 「真的干净」这一格是 **0 份** —— 也就是说，`);
  console.log('    这批产物里**没有任何一份**是「DRC 查了、且零违规」的。');
  console.log('    所有被判「可下单」的干净产物，其干净都是 0/0 形态。');
  console.log('');
}

// ── 因果证据：同一设计既有 0/0 又有 leaves>0 ────────────────────────
const byName = new Map();
for (const r of rows) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}
const smoking = [];
for (const [name, list] of byName) {
  const a = list.filter((r) => r.leaves === 0 && r.total === 0).length;
  const b = list.filter((r) => r.leaves > 0);
  if (a && b.length) smoking.push({ name, a, b: b.length, leaves: [...new Set(b.map((r) => r.leaves))].sort((x, y) => x - y) });
}
console.log(`  同一设计「既有 0/0、又有 leaves>0」的设计数：${smoking.length} / ${byName.size}`);
console.log('  （这是 0/0 不可信的**因果证据**：板子没变，一次说 0 违规、一次说 N 个叶子）');
for (const s of smoking.slice(0, 12)) {
  console.log(`    ${s.name.padEnd(42)} 0/0 ${String(s.a).padStart(2)} 份 · 测出叶子 ${String(s.b).padStart(2)} 份 {${s.leaves.join(',')}}`);
}
console.log('');

if (smoking.length === 0) {
  console.error('✗ 找不到任何「同设计两种读数」的设计 —— 上面那套因果推断失去地基。');
  console.error('  这不代表 0/0 是干净的，只代表本闸门现在无法证明它不是。不能当成通过。');
  process.exit(2);
}

// ── 可疑样本：0/0 + drcPassed=true + fabcheck 可下单 ────────────────
// 可疑 = 0/0 且 drcPassed=true。**不再按设计名逐条豁免** —— 那是免罪符。
// 全部计入系统级声明，并抽样用 fabcheck 复核「确实被判可下单」。
const suspect = zz.filter((r) => r.drcPassed === true);
// 抽样复核（不必 176 次 fabcheck）：取前 12 份，确认它们真的被判可下单。
let sampledOrderable = 0;
const sampleOrderableDirs = [];
for (const r of suspect.slice(0, 12)) {
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    if (j.orderable === true || j.exit === 0 || j.exitCode === 0) {
      sampledOrderable++; sampleOrderableDirs.push(r.dir);
    }
  } catch { /* 读不到就不下结论 */ }
}

console.log(`  可疑样本（0/0 且 drcPassed=true）：${suspect.length} 份`);
console.log(`  抽样 ${Math.min(12, suspect.length)} 份用 fabcheck 复核，`
  + `其中判「可下单」的：${sampledOrderable} / ${Math.min(12, suspect.length)}`);
for (const d of sampleOrderableDirs.slice(0, 5)) console.log(`    ${d}`);
console.log('');
console.log(`  ${C.yellow}系统级声明${C.reset}（${SYSTEMIC_UNMEASURED.asOf}，`
  + `分母 ${SYSTEMIC_UNMEASURED.denominator}）：`);
console.log(`    ${SYSTEMIC_UNMEASURED.why.trim()}`);
console.log(`    ${C.dim}不在此修: ${SYSTEMIC_UNMEASURED.notFixedHere}${C.reset}`);
console.log(`    ${C.dim}缩小条件: ${SYSTEMIC_UNMEASURED.shrinkWhen}${C.reset}`);
console.log('');

// 缩小提示：如果实测已经比声明好，就该收紧
const nowZZpct = zz.length * 100 / rows.length;
const declZZpct = SYSTEMIC_UNMEASURED.zeroZero * 100 / SYSTEMIC_UNMEASURED.denominator;
if (clean.length > SYSTEMIC_UNMEASURED.reallyClean) {
  console.log(`⚠「真的干净」现在是 ${clean.length} 份（声明时 ${SYSTEMIC_UNMEASURED.reallyClean}）`
    + ' —— 测量段可能已修，请收紧本闸门并更新声明');
  console.log('');
}
if (declZZpct - nowZZpct > 10) {
  console.log(`⚠ 0/0 比例从 ${declZZpct.toFixed(1)}% 降到 ${nowZZpct.toFixed(1)}%`
    + ' —— 降幅 > 10 个百分点，请收紧本闸门并更新声明');
  console.log('');
}

console.log(`DRC-ZERO-ZERO=PASS  ${rows.length} 份产物已分类：`
  + `真的干净 ${clean.length} / 0-0 未测量 ${zz.length} / 测出叶子 ${real.length} / null ${nul.length}`);
console.log('  这条 PASS 的含义是「数字已如实呈现且与系统级声明一致」，');
console.log('  **不是**「DRC 没问题」。见上面那条声明。');
process.exit(0);
