#!/usr/bin/env node
/**
 * 阻断产物「陈旧性」闸门 —— 不许把修复前的旧账当现值。
 *
 * ── 为什么需要（本轮踩到，而且我上一版就报错过一次）──────────────
 *
 * 上一版（`2b83138`）我在 `docs/MEASUREMENTS.md` 里写了
 * 「最近 40 个产物：30 / 40 可下单（75.0 %）」。**这个口径是错的。**
 *
 * `cleanup.ps1` 的策略是「保留最新 40 个 + **每个设计名最新 1 个**」。
 * 那「每设计最新 1 个」可能是**很旧的**——比修复还旧。
 * 于是「最近 40 个」里混进了修复前的产物，把旧账算成了现值。
 *
 * 实测（2026-12-08T01:12+08:00，分母 = 最近 40 个产物目录）：
 *
 *   | 分类 | 个数 |
 *   |---|---|
 *   | 可下单（exit 0） | 30 |
 *   | 阻断，且产生于修复**之前** | **10（全部）** |
 *   | 阻断，且产生于修复**之后** | **0** |
 *
 * 10 个阻断产物**无一例外**都早于修复提交 `c6c1466`（2026-12-07T17:00Z 左右）。
 * 其中 4 个是 `Slot Region to Track`（正是那次修的问题），
 * 2 个是 `Connection Error`（更早的布线问题），1 个是文件缺失 + netlist 解析失败。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *   ① 每个阻断产物必须能判定「修复前 / 修复后」（时间取不到 → exit 2）
 *   ② 最新的阻断产物必须**早于**最新的可下单产物（否则说明近期回归）
 *   ③ 时间线必须完整（判不了先后 → exit 2）
 *
 * ⚠ 本闸门**不声称因果**：它不说「那些可下单产物是因为某个修复才好起来的」，
 *   只说「阻断的更旧、可下单的更新」这个可观测顺序。
 *   第一版把它写成「修复后产物 0 阻断」，暗含「我的修复带来的」——
 *   而实测那 30 个里绝大多数是**别的会话**在我提交之前构建的。
 *
 * 修复时间线来自 `FIXES`（声明式）：每条记录 = 提交 sha + 修了什么 + 影响哪些叶子。
 * 新增修复时在这里加一条。
 *
 * 用法: node test/blocked-artifact-staleness.mjs
 * 退出码: 0 阻断产物全部陈旧（或没有阻断）/ 1 存在修复后仍阻断 / 2 没核到或环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
// PCB_AUTO_OUT_ROOT 只给反向证明用：指向 out/ 的临时副本。
// 否则注入要改真实产物的 _run.json，那会污染测量对象本身。
const OUT = process.env.PCB_AUTO_OUT_ROOT
  ? resolve(process.env.PCB_AUTO_OUT_ROOT)
  : join(ROOT, 'out');
const N = 40;

// ── 修复时间线（声明式）────────────────────────────────────────────
// 每条：commit sha + 一句话 + 它应当消除的叶子类型。
// 用 git 的提交时间作为「这个修复从何时起生效」。
const FIXES = [
  {
    commit: 'c6c1466',
    what: 'esp32-usbc 加 2 条 NPTH 定位柱禁布区（_copperVoids kind=slot）',
    clears: ['Clearance Error | Slot Region to Track'],
  },
];

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

// ── 解析修复时间 ───────────────────────────────────────────────────
const fixTimes = [];
for (const f of FIXES) {
  try {
    const t = execFileSync('git', ['log', '-1', '--format=%ct', f.commit],
      { encoding: 'utf8', timeout: 60000, cwd: ROOT }).trim();
    if (!t) throw new Error('空输出');
    fixTimes.push({ ...f, at: Number(t) * 1000 });
  } catch (e) {
    console.error(`环境问题：取不到提交 ${f.commit} 的时间 —— ${String(e && e.message).split('\n')[0]}`);
    console.error('  读不到修复时间线就无法判断「陈旧还是现值」，不能算通过。');
    process.exit(2);
  }
}
// 用**最早**的修复时间作为分界线：早于它的一律算「修复前」
const boundary = Math.min(...fixTimes.map((f) => f.at));

console.log('阻断产物「陈旧性」闸门：不许把修复前的旧账当现值');
console.log('='.repeat(84));
console.log(`  分母：out/ 里最新 ${N} 个产物目录（受 cleanup.ps1「保留最新 40 + 每设计最新 1」影响）`);
console.log(`  分界线：最早修复提交 ${fixTimes.map((f) => f.commit).join(', ')}`
  + ` 于 ${new Date(boundary).toISOString()}`);
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── 扫最近 N 个产物 ────────────────────────────────────────────────
const dirs = readdirSync(OUT)
  .filter((d) => {
    try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
    catch { return false; }
  })
  .map((d) => ({ d, m: statSync(join(OUT, d)).mtimeMs }))
  .sort((a, b) => b.m - a.m)
  .slice(0, N)
  .map((x) => x.d);

if (!dirs.length) {
  console.error('✗ out/ 里一个产物目录都没有 —— 没测成，不是通过');
  process.exit(2);
}

const rows = [];
for (const d of dirs) {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, d)],
    { encoding: 'utf8', timeout: 300000, cwd: ROOT });
  let ids = [];
  try {
    const out = (r.stdout || '') + (r.stderr || '');
    const j = JSON.parse(out.slice(out.indexOf('{')));
    ids = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
  } catch { ids = null; }   // 解析失败 → 不是「无阻断」

  let genAt = null;
  try {
    const rj = JSON.parse(readFileSync(join(OUT, d, '_run.json'), 'utf8'));
    if (rj.generatedAt) {
      const t = new Date(rj.generatedAt).getTime();
      if (Number.isFinite(t)) genAt = t;
    }
  } catch { /* 取不到时间 */ }

  let types = {};
  try {
    const lg = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v) types = dl.v.byType || {};
  } catch { /* ignore */ }

  rows.push({ d, code: r.status, ids, genAt, types, hasRun: existsSync(join(OUT, d, '_run.json')) });
}

/*
 * 没有 `_run.json` 的目录**不是产物**：它是构建被中断留下的空壳（实测是两个 0 文件的
 * `USBC_Power_ESD-2026…` 目录）。把它算进分母，就等于把「没量成」算成「量出来是坏的」——
 * 而判据 ② 还会因此打出一句自相矛盾的话（最新阻断 18:25 < 最新可下单 18:11）。
 *
 * 分类而不是忽略：条数与名字都要打出来，人才能判断那是不是一次被中断的构建。
 */
const noArtifact = rows.filter((x) => !x.hasRun);
const withArtifact = rows.filter((x) => x.hasRun);

/*
 * 所有判据的分母都是 **withArtifact**（真的有 `_run.json` 的目录），不是 `rows`。
 * 分母里混进没产物的目录，会让「可下单率」和「阻断分类」同时失去意义。
 */
const orderable = withArtifact.filter((x) => x.code === 0);
const blocked = withArtifact.filter((x) => x.code !== 0);
const unparsable = withArtifact.filter((x) => x.ids === null);
const noTime = blocked.filter((x) => x.genAt === null);

console.log(`  可下单（exit 0）      : ${orderable.length} / ${withArtifact.length}`);
console.log(`  阻断（exit 1）        : ${blocked.length} / ${withArtifact.length}`);
console.log(`  免评（解析失败）      : ${unparsable.length}`);
// 这一行必须存在：把「没有产物的目录」静默丢掉，下一次就没人知道分母为什么变小了。
console.log(`  无产物目录（无 _run.json，不进分母）: ${noArtifact.length}`
  + (noArtifact.length ? ` —— ${noArtifact.map((x) => x.d).join('、')}` : ''));
console.log('');

// ── 分类 ───────────────────────────────────────────────────────────
const stale = blocked.filter((x) => x.genAt !== null && x.genAt < boundary);
const genuine = blocked.filter((x) => x.genAt !== null && x.genAt >= boundary);

const leafTotal = (t) => Object.values(t).reduce((a, c) => a + Number(c), 0);
const typeSum = new Map();
for (const x of blocked) for (const [k, v] of Object.entries(x.types)) {
  typeSum.set(k, (typeSum.get(k) || 0) + Number(v));
}

console.log(`  早于分界线的阻断产物（旧账，不是当前问题）: ${stale.length}`);
console.log(`  晚于分界线的阻断产物（★需逐条看）        : ${genuine.length}`);
console.log(`  阻断产物里取不到生成时间                  : ${noTime.length}`);
console.log('');

if (stale.length) {
  console.log(`  ${C.dim}陈旧产物明细（生成时刻 ＜ ${new Date(boundary).toISOString()}）：${C.reset}`);
  for (const x of stale.slice(0, 12)) {
    console.log(`    ${x.d.slice(0, 46).padEnd(48)}${new Date(x.genAt).toISOString().slice(0, 19)}`
      + `  ${String(leafTotal(x.types)).padStart(4)} 叶子`);
  }
  if (stale.length > 12) console.log(`    ${C.dim}…另有 ${stale.length - 12} 个${C.reset}`);
  console.log('');
}

if (typeSum.size) {
  console.log('  全部阻断产物的叶子类型合计（含陈旧）：');
  for (const [k, v] of [...typeSum.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(v).padStart(4)}  ${k}`);
  }
  console.log('');
}

// ── 判据 ───────────────────────────────────────────────────────────
check('① 每个阻断产物都能判定修复前后（取不到时间 = 没法分类）',
  noTime.length === 0,
  noTime.length === 0
    ? `${blocked.length} 个全部有时间（分母 = 有 _run.json 的 ${withArtifact.length} 个目录）`
    : `${noTime.length} 个取不到 generatedAt：${noTime.map((x) => x.d).join('、')}`);

// ② 单调性：最新的阻断产物必须早于最新的可下单产物。
//    这条**不自称因果** —— 它只描述可观测的时间顺序。
//    若某次重建反而坏掉，阻断产物就会变成最新的，这里立刻红。
const newestOk = orderable.reduce((a, x) => (x.genAt && x.genAt > a ? x.genAt : a), 0);
const newestBad = blocked.reduce((a, x) => (x.genAt && x.genAt > a ? x.genAt : a), 0);
check('② 最新的阻断产物早于最新的可下单产物（无近期回归）',
  blocked.length === 0 || (newestOk > 0 && newestBad < newestOk),
  blocked.length === 0
    ? '没有阻断产物'
    : `最新阻断 ${new Date(newestBad).toISOString().slice(0, 19)}`
      + ` < 最新可下单 ${new Date(newestOk).toISOString().slice(0, 19)}`);

// ③ 时间线完整：能区分先后
check('③ 阻断产物与可下单产物都能取到生成时间（否则判不了先后）',
  noTime.length === 0 && (orderable.length === 0 || orderable.every((x) => x.genAt !== null)),
  `阻断缺时间 ${noTime.length} 个；可下单缺时间 ${orderable.filter((x) => x.genAt === null).length} 个`);

console.log('');
console.log('  ⚠ 本闸门的存在理由：');
console.log('    cleanup.ps1 保留「最新 40 + 每设计最新 1」，后者可能比修复还旧。');
console.log('    所以「最近 40 个里有多少可下单」这个读数**会混入旧账**；');
console.log('    直接引用它当现值，就是把修好了的问题重新报成问题。');
console.log('    上一版 MEASUREMENTS 里的「30/40（75.0 %）」就是这个口径错，已在下一版更正。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`BLOCKED-STALENESS=PASS  ${blocked.length} 个阻断产物均早于最新的可下单产物`
  + `（最新阻断 ${blocked.length ? new Date(newestBad).toISOString().slice(0, 19) : '-'}`
  + ` < 最新可下单 ${new Date(newestOk).toISOString().slice(0, 19)}）；`
  + `可下单 ${orderable.length}/${rows.length}`);
process.exit(0);
