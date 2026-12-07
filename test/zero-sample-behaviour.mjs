#!/usr/bin/env node
/**
 * 零样本行为闸门 —— 闸门在「没有任何产物」时必须退 2，不许静默变绿。
 *
 * ── 为什么需要（这是仓库自己记载过的真实事故）──────────────────────
 *
 * `AGENTS.md` 写着：
 *
 * > 曾经因为 `fab-census.py` 写死开发者路径 + `ops.mjs` 不看退出码就读旧报告，
 * > 在**一个没有任何产物**的全新克隆里报出「56 个目录 / 53 可下单」
 *
 * 这是最难发现的一类错：不报错，只给出一个看起来正常的数字。
 * 而 `dirs: 0` 读成 100% 是同一类错误的另一种形状。
 *
 * 静态检查「源码里有没有 `process.exit(2)`」是**不够的** ——
 * 本 session 反复踩到「文本存在 ≠ 行为成立」。所以这个闸门**真的跑**：
 *
 *   ① 用 `git archive` 把已跟踪文件导到一个临时目录（天然没有 out/）
 *   ② 空建 out/（有目录、无产物）
 *   ③ 逐个跑扫 out/ 的闸门，记录退出码
 *   ④ 判据：每个闸门必须是 2（没测成）或 0-with-explicit-no-sample，
 *      **不许**是 0 而输出里没有任何「没有样本」的说明
 *
 * `git archive` 而不是 `cp -r`：前者只给已跟踪文件，
 * 不会把别处留下的 out/ 一起搬过去 —— 那正是要测的变量。
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 = 所有闸门在零样本下都正确表达了「没测成」
 *   1 = 有闸门在零样本下静默通过（真失败）
 *   2 = 环境问题（没 git / 没 node / 建不出临时目录）
 *
 * 用法: node test/zero-sample-behaviour.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));

// ── 被测闸门：扫 out/ 产物、且「零样本」有意义的那些 ───────────────
// 不含 syntax-gate（它扫源码，零样本等于仓库空，不是本闸门的话题）。
// 两类闸门，各自断言不同的东西（见文件头）。
//
// `artifacts`    —— 样本来自 out/ 产物。零产物时**必须**退 2 或退 1。
// `selfContained` —— 样本来自 designs/ 已跟踪设计、构造场景或随仓库提交的快照。
//                   零产物时**允许**退 0，但输出必须点名样本来源。
const GATES = [
  // ── 依赖 out/ 产物的 ────────────────────────────────────────────
  { path: 'test/ab-comparability.mjs', kind: 'artifacts' },
  { path: 'test/blocked-artifact-staleness.mjs', kind: 'artifacts' },
  { path: 'test/coppervoids-effectiveness.mjs', kind: 'artifacts' },
  { path: 'test/drc-slot-is-npth.mjs', kind: 'artifacts' },
  { path: 'test/drc-zero-zero.mjs', kind: 'artifacts' },
  { path: 'test/fabcheck-matrix.mjs', kind: 'artifacts' },
  { path: 'test/slot-keepout-structural.mjs', kind: 'artifacts' },
  { path: 'test/slot-keepout-telemetry.mjs', kind: 'artifacts' },
  { path: 'test/slot-orientation.mjs', kind: 'artifacts' },
  // slot-void-geometry 的样本来自 designs/（含 kind='slot' 禁区的设计）
  // + 与之对应的 out/ 产物。两者缺一不可，所以归 artifacts。
  { path: 'test/slot-void-geometry.mjs', kind: 'artifacts' },

  // ── 自带样本的 ──────────────────────────────────────────────────
  { path: 'test/antenna-keepout-geometry.mjs', kind: 'selfContained' },  // designs/
  { path: 'test/log-timeline-gate.mjs', kind: 'selfContained' },         // 构造 + fixtures 快照
  { path: 'test/sch-corpus-gate.mjs', kind: 'selfContained' },           // designs/
  { path: 'test/sch-gap-gate.mjs', kind: 'selfContained' },              // designs/
  { path: 'test/sch-quality-gate.mjs', kind: 'selfContained' },          // designs/
];

/**
 * 定位 python：环境变量 → 按名字试 python / python3。
 *
 * **不要写死绝对路径** —— 这里原来很容易写成开发机路径，
 * 那会让这道闸门在别的机器上永远退 2，等于从来没测过任何东西。
 * 用仓库既有惯例（见 test/smoke.mjs）。找不到仍然是退 2（没测成），不是通过。
 */
function findPython() {
  const names = [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean);
  for (const name of names) {
    const r = spawnSync(name, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 60000 });
    if (r.status === 0) return name;
  }
  return null;
}

const envFail = (msg) => {
  console.error(`环境问题：${msg}`);
  console.error('  读不到/建不出测量条件 → 没测成，不是通过');
  process.exit(2);
};

// ── 前置：git 可用 ─────────────────────────────────────────────────
{
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', cwd: ROOT, timeout: 60000 });
  if (r.status !== 0) envFail('git 不可用（' + String(r.stderr || r.error).split('\n')[0] + '）');
}
if (!existsSync(join(ROOT, 'out'))) {
  // 连 out/ 都没有：说明当前仓库本身没产物。仍然可以测「临时目录里也没有」，
  // 但那样两个条件相同，测不出东西 —— 归到 2。
  envFail('当前仓库没有 out/ 目录 —— 无法构造「有产物 vs 无产物」的对照');
}

// ── 建临时最小仓库 ─────────────────────────────────────────────────
let tmp;
try {
  tmp = mkdtempSync(join(tmpdir(), 'zero-sample-'));
} catch (e) {
  envFail('建不出临时目录：' + String(e && e.message).split('\n')[0]);
}

let cleanupNeeded = true;
try {
  // ① git archive → 只导出已跟踪文件（天然无 out/）
  //
  // 注意：不要把 archive 的 stdout 直接管道给 tar。实测在这个仓库上，
  // Windows 自带的 bsdtar 会因中文路径报
  //   `designs/_archive/gen-做一个-8-路-LED-流水灯…json: Invalid empty pathname`
  // 所以先写成真实文件，再用 Python 的 tarfile 解包（UTF-8 友好、不走管道）。
  const py = findPython();
  if (!py) envFail('找不到 python（用来解 tar；Windows 自带 tar 在这个仓库的 CJK 路径上会失败）');

  const tarPath = join(tmp, 'repo.tar');
  const ar = spawnSync('git', ['archive', '--format=tar', '-o', tarPath, 'HEAD'],
    { cwd: ROOT, timeout: 300000 });
  if (ar.status !== 0) {
    envFail('git archive 失败（' + String(ar.stderr || ar.error).split('\n')[0] + '）');
  }
  if (!existsSync(tarPath)) envFail('git archive 没写出 tar 文件');

  const untar = spawnSync(py, ['-c', `
import sys, tarfile
with tarfile.open(sys.argv[1]) as t:
    t.extractall(sys.argv[2])
`, tarPath, tmp], { encoding: 'utf8', timeout: 300000 });
  if (untar.status !== 0) {
    envFail('python tarfile 解包失败（' + String(untar.stderr || untar.error).split('\n')[0] + '）');
  }
  try { rmSync(tarPath, { force: true }); } catch { /* 留着也无害 */ }

  // ①b 反向证明用的补丁：解包后按 PCB_AUTO_ZERO_PATCH 覆盖临时仓库里的文件。
  //     格式 {"test/xxx.mjs": "<要替换成的完整源码文件路径>"}。
  //     只改临时副本，真实工作树不动。
  if (process.env.PCB_AUTO_ZERO_PATCH) {
    let patch;
    try {
      patch = JSON.parse(process.env.PCB_AUTO_ZERO_PATCH);
    } catch (e) {
      envFail('PCB_AUTO_ZERO_PATCH 不是合法 JSON');
    }
    for (const [rel, srcFile] of Object.entries(patch)) {
      const dst = join(tmp, rel);
      if (!existsSync(srcFile)) envFail('patch 源文件不存在: ' + srcFile);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(srcFile, dst);
    }
  }

  // ①b 反向证明用的补丁：解包后按 PCB_AUTO_ZERO_PATCH 覆盖临时仓库里的文件。
  //     格式 {"test/xxx.mjs": "<要替换成的完整源码文件路径>"}。
  //     只改临时副本，真实工作树不动。
  if (process.env.PCB_AUTO_ZERO_PATCH) {
    let patch;
    try {
      patch = JSON.parse(process.env.PCB_AUTO_ZERO_PATCH);
    } catch (e) {
      envFail('PCB_AUTO_ZERO_PATCH 不是合法 JSON');
    }
    for (const [rel, srcFile] of Object.entries(patch)) {
      const dst = join(tmp, rel);
      if (!existsSync(srcFile)) envFail('patch 源文件不存在: ' + srcFile);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(srcFile, dst);
    }
  }

  // ①b 反向证明用的补丁：解包后按 PCB_AUTO_ZERO_PATCH 覆盖临时仓库里的文件。
  //     格式 {"test/xxx.mjs": "<要替换成的完整源码文件路径>"}。
  //     只改临时副本，真实工作树不动。
  if (process.env.PCB_AUTO_ZERO_PATCH) {
    let patch;
    try {
      patch = JSON.parse(process.env.PCB_AUTO_ZERO_PATCH);
    } catch (e) {
      envFail('PCB_AUTO_ZERO_PATCH 不是合法 JSON');
    }
    for (const [rel, srcFile] of Object.entries(patch)) {
      const dst = join(tmp, rel);
      if (!existsSync(srcFile)) envFail('patch 源文件不存在: ' + srcFile);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(srcFile, dst);
    }
  }

  // ② 空建 out/（有目录、无产物）
  mkdirSync(join(tmp, 'out'), { recursive: true });

  // 对照条件：没有**产物目录**。
  //
  // `git archive` 出来的 out/ 里有被跟踪的 `out/_probe/`（量具与文档）
  // 和 2 个根文件，但**没有任何形如 `<设计名>-<时间戳>/` 的产物目录** ——
  // 这正是「全新克隆」的真实形态。要求 out/ 完全空是错的条件，永远不成立。
  // 过滤口径与仓库里所有扫产物的闸门一致：不以 `_` 开头、不是 latest。
  const outEntries = readdirSync(join(tmp, 'out'));
  const artifactDirs = outEntries.filter((d) => {
    if (d.startsWith('_') || d === 'latest') return false;
    try {
      return statSync(join(tmp, 'out', d)).isDirectory();
    } catch { return false; }
  });
  if (artifactDirs.length !== 0) {
    envFail(`临时 out/ 里有 ${artifactDirs.length} 个产物目录（应为 0）—— 对照条件被破坏`);
  }

  console.log('零样本行为闸门：闸门在「没有任何产物」时必须退 2，不许静默变绿');
  console.log('='.repeat(84));
  console.log(`  临时最小仓库：${tmp}`);
  console.log(`  git archive 导出已跟踪文件；out/ 里产物目录 **0 个**`
    + `（其余 ${outEntries.length} 项是 _probe 量具与文档，它们被跟踪）`);
  console.log(`  扫描时刻：${new Date().toISOString()}`);
  console.log('');
  console.log('  闸门'.padEnd(40) + 'exit'.padEnd(8) + '判定');
  console.log('  ' + '-'.repeat(78));

  let fails = 0;
  const silentGreen = [];
  const noSuch = [];
  const missing = [];

  for (const item of GATES) {
    const g = item.path;
    const abs = join(tmp, g);
    if (!existsSync(abs)) {
      noSuch.push(g);
      continue;
    }
    const r = spawnSync(process.execPath, [abs], {
      cwd: tmp, encoding: 'utf8', timeout: 600000,
    });
    const code = r.status;
    const out = ((r.stdout || '') + (r.stderr || '')).replace(/\x1b\[[0-9;]*m/g, '');

    // 输出有没有明确表达「没有样本 / 没测成」
    const saidNoSample = /没有样本|没测成|无样本|无法测量|不适用|没有任何|dirs:\s*0|0 个产物|零样本|ENVSKIP/.test(out);
    // 输出有没有点名样本来源（自带样本类需要这个）
    // 来源的写法有中英两种：设计/快照/构造 vs designs/snapshot/fixture。
    // 漏掉中文会让 sch-* 这类闸门被误报 —— 而误报多了，这条闸门就会被忽略。
    const namedSource = /designs|设计|快照|snapshot|构造|fixture|合成|场景|样本/.test(out);

    let verdict;
    let ok = true;
    if (code === 2) {
      verdict = `${C.green}✓ 退 2（没测成）${C.reset}`;
    } else if (code === 1) {
      verdict = `${C.green}✓ 退 1（报红，也可接受）${C.reset}`;
    } else if (code === 0) {
      if (item.kind === 'artifacts') {
        if (saidNoSample) {
          verdict = `${C.green}✓ 退 0 但明确说了没有样本${C.reset}`;
        } else {
          verdict = `${C.red}✗ 静默变绿（依赖产物却退 0、没说没样本）${C.reset}`;
          ok = false;
        }
      } else if (namedSource) {
        verdict = `${C.green}✓ 退 0，自带样本且点名了来源${C.reset}`;
      } else {
        verdict = `${C.red}✗ 退 0 但说不清样本从哪来${C.reset}`;
        ok = false;
      }
    } else if (code === null) {
      verdict = `${C.yellow}? 超时/被杀${C.reset}`;
      missing.push(g);
      console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
      continue;
    } else {
      verdict = `${C.yellow}? 意外退出码 ${code}${C.reset}`;
      missing.push(g);
      console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
      continue;
    }

    if (!ok) {
      silentGreen.push({ g, kind: item.kind, out: out.slice(-400) });
      fails++;
    }
    console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
  }

  console.log('');
  if (noSuch.length) {
    console.log(`  ${C.yellow}跳过 ${noSuch.length} 个（文件不存在）${C.reset}：${noSuch.join(', ')}`);
  }

  // ── 判据 ─────────────────────────────────────────────────────────
  const ran = GATES.length - noSuch.length;
  if (!ran) envFail('一个闸门都没跑到');

  if (silentGreen.length) {
    console.log(`  ${C.red}静默变绿的闸门（${silentGreen.length} 个）：${C.reset}`);
    for (const s of silentGreen) {
      console.log(`    ${s.g}`);
      for (const l of s.out.split('\n').slice(-4)) console.log(`      ${l.trim().slice(0, 110)}`);
    }
    console.log('');
    console.error(`✗ ${fails} 个闸门在零样本下静默通过 —— 这就是「dirs: 0 读成 100%」那一类错`);
    process.exit(1);
  }

  if (missing.length) {
    console.error(`✗ ${missing.length} 个闸门没跑成（超时/异常退出码）：${missing.join(', ')}`);
    process.exit(2);
  }

  console.log(`  ${C.green}零样本行为：${ran} 个闸门全部正确表达了「没测成」${C.reset}`);
  console.log('');
  console.log('  为什么这条闸门重要：');
  console.log('    AGENTS.md 记载过一次真实事故 —— 在一个没有任何产物的全新克隆里');
  console.log('    报出「56 个目录 / 53 可下单」。那类错不报错，只给一个看起来正常的数字。');
  console.log('    这条闸门真的去跑，不靠「源码里有没有 process.exit(2)」这种文本证据。');
  console.log('');
  const nArt = GATES.filter((g) => g.kind === 'artifacts').length;
  const nSelf = GATES.filter((g) => g.kind === 'selfContained').length;
  console.log(`ZERO-SAMPLE=PASS  ${ran} 个闸门在「out/ 里 0 个产物目录」下全部正确：`
    + `${nArt} 个依赖产物的退 2/退 1 或明说没样本；`
    + `${nSelf} 个自带样本的点名了来源（设计/快照/构造）`);
  process.exit(0);
} finally {
  if (cleanupNeeded && tmp) {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* 清不掉不影响结论 */ }
  }
}
