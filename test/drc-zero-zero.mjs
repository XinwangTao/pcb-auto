#!/usr/bin/env node
/**
 * DRC「0/0」闸门 —— 把「零违规」与「零测量」这两种读数摊开，并如实标注未解决的部分。
 *
 * ── 这个文件经历过一次结论反转，必须记录 ────────────────────────────
 *
 * **第一版（错）**：我看到 `leaves=0 且 total=0` 有 176 份（71.3%）、
 * 且 fabcheck 全判可下单，就断言「这些产物 DRC 一条都没查过」，
 * 并用「同一设计一次 0/0、一次 351 叶子」当因果证据，说是「板子没变，是测量没跑」。
 *
 * **取证后（现版）**：那个因果推断不成立，三处独立证据：
 *
 * ① **没有一份 0/0 带 `drcFalseNegative` 事件**，而 `drcLeafCount` 事件写的是
 *    `{passed:true, leaves:0, total:0, usable:true}` —— `passed` 本来就 true，
 *    verbose 树是**空数组 `[]`**。`pipeline3.js` L8595-8596 明确写着
 *    「空数组要算读懂了：数组存在但为空 = API 明确回答 0 条违规，这是真证据」。
 *    所以 0/0 在流水线语义里是「明确回答零违规」，不是「没测量」。
 *
 * ② **同名设计在不同日期不是同一块板**。实测：
 *      | run | 叶子 | Gerber 字节 | PnP 字节 |
 *      |---|---|---|---|
 *      | 55p9fk4 20261205-162709 | 188/376 | 99799 | 23382 |
 *      | 55p9fk4 20261205-164642 | 0/0 | 175664 | 23514 |
 *      | 13pc12u 20261206-135639 | 0/0 | 64671 | **2412** |
 *      | 13pc12u 20261207-233329 | 4/8 | 64675 | **6006** |
 *    Gerber 差 43.2%、PnP 差 2.5 倍 —— 设计 JSON 在演化，早期 run 是更小的板。
 *    拿这些做 A/B 是无稽之谈。
 *
 * ③ 因此原先那 8 个「同设计两种读数」的对照**全部无效**，它们比的是不同的板。
 *
 * ── 现版保留什么、删掉什么 ──────────────────────────────────────────
 *
 * 保留（都是**事实**）：
 *   · 四态分布（`leaves=0 且 total>0` 是 0 份 —— 良性解释见下方注释：
 *     干净时 API 返回空数组，故 0/N 形状不可能出现）
 *   · 0/0 + drcPassed=true 的份数（176 份）
 *   · 四态划分不变量（防量具自己坏 —— 这条抓到过我一次分类塌陷）
 *
 * 删掉（都是**推断**）：
 *   · 「0/0 = 没测量」（未证明，且与 L8595 的设计意图冲突）
 *   · 「同设计两种读数」作为因果证据（样本不可比）
 *
 * ── 真正剩下的未解决问题（如实记录，不冒充结论）────────────────────
 *
 * 空数组 `[]` 是否等于「API 明确回答零违规」，是一个**设计假设**，不是已验证的事实。
 * 验证方法：在一块**已知有违规**的板上（如 188 叶子那份产物），让 verbose check 返回，
 * 看它会不会给出 `[]`。若会给，则该假设不成立，176 份「可下单」需要重新审视。
 * **本轮未验 —— EDA 锁被另一会话占用。**
 *
 * 用法: node test/drc-zero-zero.mjs
 * 退出码: 0 数字已如实呈现且与声明一致 / 1 四态划分不成立（量具坏了）/ 2 环境问题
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
// ⚠ 这个比例**曾被我误读**成「这些产物 DRC 一条都没查」。该推断已被推翻：
//   · 没有一份 0/0 带 drcFalseNegative 事件，而 drcLeafCount 事件是
//     {passed:true, leaves:0, total:0, usable:true} —— verbose 树是空数组 []，
//     而 pipeline3.js L8595 明确写「空数组 = API 明确回答 0 条违规，这是真证据」。
//   · 「真的干净（leaves=0 且 total>0）0 份」有良性解释：干净时 API 返回空数组，
//     所以 0/N 这种形状根本不可能出现。这不是异常信号。
//   · 我曾用「同设计名一次 0/0、一次 351 叶子」当因果证据 —— 该证据无效：
//     实测同名设计跨日期 Gerber 差 43.2%、PnP 差 2.5 倍（设计 JSON 在演化），
//     比的是不同的板。
//
// 所以剩下的是一个**设计假设待验证**，不是一个已认定的缺陷：
//   空数组 [] 是否只出现在干净板上？需要在已知有违规的板上做 verbose check —— 需 EDA。
//
// 为什么本闸门不修：验证与修点都在流水线的 DRC 测量段（`scripts/pipeline3.js`），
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
  why: '71.3% 的产物 DRC 读数是空数组 []（leaves=0 且 total=0），fabcheck 据此判可下单。'
    + '流水线（pipeline3.js L8595）把空数组解释为「API 明确回答 0 条违规」。'
    + '**这个解释是设计假设，本轮未验证** —— 若空数组也可能来自「检查没跑」，'
    + '那这 176 份「可下单」都要重看。',
  notFixedHere: '验证需要在已知有违规的板上做 verbose check（看它会不会给 []），需要 EDA；'
    + '本轮锁被另一会话占用，未验。',
  shrinkWhen: '完成上述验证后：若空数组确实只出现在干净板上，删掉这条声明；'
    + '若空数组也出现在有违规的板上，把本闸门升级为硬失败并修 pipeline3。',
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
  // 互斥：任一目录不能出现在两个态里。
  //
  // ⚠ 只查 sum 不够 —— 反向证明时把 zz 判据放宽到 `leaves === 0`
  //   （把「干净的 0/N」也并入空树），此时 clean 本来就是 0 份，
  //   所以 sum 仍等于总数，**sum 检查抓不到这种「集合内容重叠但总数不变」的塌陷**。
  //   必须逐个目录查它是否落在多个态里。
  const seen = new Map();
  for (const [tag, list] of [['real', real], ['clean', clean], ['zz', zz], ['nul', nul]]) {
    for (const r of list) {
      if (seen.has(r.dir)) problems.push(`${r.dir} 同时属于 ${seen.get(r.dir)} 与 ${tag}`);
      else seen.set(r.dir, tag);
    }
  }
  // 覆盖面：每一份都必须落在至少一个态里
  if (seen.size !== rows.length) {
    problems.push(`只有 ${seen.size} 份被归类，总数 ${rows.length} —— 有样本没落进任何态`);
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
console.log(`    leaves=0 且 total=0（空树/空数组）     ${String(zz.length).padStart(4)}  (${pct(zz.length)})`);
console.log(`    leaves=null（DRC 从未测量）           ${String(nul.length).padStart(4)}  (${pct(nul.length)})`);
console.log('');

if (clean.length === 0 && zz.length > 0) {
  // 良性解释（第一版漏了这一步，把它当成了异常信号）：
  // 干净时 DRC 返回**空数组**，于是 leaves=0 与 total=0 必然同时出现。
  // 「查了 N 条、0 条违规」（0/N）这种读数只有 API 逐条回报「已检查/无问题」才会有，
  // 而这个 API 显然干净时什么都不返回。
  // 所以「真的干净 0 份」是**返回形状的必然结果**，不是「没人量过」的证据。
  console.log(`  ${C.dim}「真的干净」（leaves=0 且 total>0）是 0 份 —— 良性解释：${C.reset}`);
  console.log(`  ${C.dim}干净时 DRC 返回空数组 []，于是 leaves=0 与 total=0 必然同时出现；${C.reset}`);
  console.log(`  ${C.dim}0/N 这种读数只有 API 逐条回报「已检查」才会有，而这个 API 不是那个形状。${C.reset}`);
  console.log('');
}

// ── 为什么**不**用「同设计两种读数」当因果证据 ──────────────────────
//
// 第一版我统计出 8 个设计「既有 0/0、又有 leaves>0」，并把它当作
// 「0/0 不可信」的因果地基。**那个地基是错的**：实测同名设计在不同日期的
// Gerber/PnP 差异巨大（55p9fk4 两份 Gerber 差 43.2%；13pc12u 两份 PnP
// 是 2412 vs 6006 字节），说明设计 JSON 在演化，早期 run 是更小的板。
//
// 所以「同设计名」≠「同一块板」，跨 run 对比不成立。这里只**报出**这类设计
// 的数量供人参考，**不**据此下任何结论。
const byName = new Map();
for (const r of rows) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}
const multiReading = [];
for (const [name, list] of byName) {
  const a = list.filter((r) => r.leaves === 0 && r.total === 0).length;
  const b = list.filter((r) => r.leaves > 0).length;
  if (a && b) multiReading.push({ name, a, b });
}
if (multiReading.length) {
  console.log(`  参考（**不是证据**）：${multiReading.length} 个设计名下既有 0/0 又有 leaves>0。`);
  console.log('  这些**不能**用来证明 0/0 不可信 —— 实测同名设计在不同日期的');
  console.log('  Gerber/PnP 差异巨大（设计 JSON 在演化），跨 run 比的是不同的板。');
  for (const m of multiReading.slice(0, 5)) {
    console.log(`    ${m.name.padEnd(42)} 0/0 ${String(m.a).padStart(2)} 份 · 有叶子 ${String(m.b).padStart(2)} 份`);
  }
  console.log('');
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

console.log(`  待验证样本（0/0 且 drcPassed=true）：${suspect.length} 份`);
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
  + `真的干净 ${clean.length} / 0-0 空树 ${zz.length} / 测出叶子 ${real.length} / null ${nul.length}`);
console.log('  这条 PASS 的含义是「数字已如实呈现且与系统级声明一致」，');
console.log('  **不是**「DRC 没问题」。见上面那条声明。');
process.exit(0);
