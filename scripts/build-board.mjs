#!/usr/bin/env node
// build-board.mjs —— 一块板的完整构建编排：流水线 → 安装孔 → 外壳。
//
// ── 为什么不改 pipeline3.js ──────────────────────────────────────
// `scripts/pipeline3.js` 是 `docs/FAILURES.md` 的锚点源（doc-anchors 闸门
// 按 sha256 锚行号），而且本机有并发写者在改它。任何对它行的改动都会
// 触发锚点漂移和与其他会话的写冲突。
// 所以新能力全部做成**流水线之后的独立阶段**，pipeline3 一行不改。
//
// ── 三个阶段 ────────────────────────────────────────────────────
//   1. pipeline（原样调用 run-all.ps1 / pipeline3.js）→ out/<run>/
//   2. mounting-holes：往 Gerber.zip 注入 NPTH 钻孔（实测 fabcheck 仍 exit 0）
//   3. enclosure：调 forma 出 base/lid 的 .3mf + .png + proof.json
//
// ── 为什么 2、3 不参与 fabcheck ───────────────────────────────────
// fabcheck 判"这个 Gerber/BOM/PnP 目录能不能下单"。外壳是机械件，
// 跟下单 PCB 无关；安装孔虽然进了钻孔文件，但它的正确性由
// `mounting-holes.test.mjs`（38 项）与自证闸门保证。
// 把外壳塞进 fabcheck 会让两个不同问题互相污染。
//
// ── 退出码（与仓库契约一致）──────────────────────────────────────
//   0 = 全部阶段成功   1 = 某阶段结论为否   2 = 环境问题/用法错误
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// 与 core/eda-lock.mjs 的 TOKEN_ENV 同名。这里故意不 import 那个模块：
// build-board.mjs 是零依赖薄壳，为一行常量引入 ESM 模块会让它在
// `node scripts/build-board.mjs` 直接跑时多一条加载路径。
// 名称一致性由 test/lock-reentrancy.mjs 检查。
const EDA_LOCK_TOKEN_ENV = 'PCB_AUTO_EDA_LOCK_TOKEN';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const NODE = process.execPath;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8', timeout: opts.timeout || 30 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024, cwd: ROOT,
  });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

/** 等 .pipeline.lock 释放。并发会话跑同一仓库时这把锁经常被占。 */
function waitLock(maxSec = 900) {
  const lock = join(ROOT, '.pipeline.lock');

  // ── 先查一个会白等 900 秒的误用 ──────────────────────────────────
  //
  // 血换的现场（2026-12-07T22:57–23:12+08:00）：
  // 有人照 AGENTS.md 的推荐形态跑
  //     node cli/pcb.mjs eda-lock run --label X -- node scripts/build-board.mjs --design ...
  // `eda-lock run` 抢到锁、写下 PCB_AUTO_EDA_LOCK_TOKEN、启动本进程。
  // 但本脚本**不认识那个令牌**，只在这里无条件等锁文件消失 ——
  // 于是父进程持锁、子进程等锁，**自己等自己**，900 秒后放弃，整轮白跑。
  //
  // 而放弃时的报错信息是「别的会话在跑同一仓库」—— 一句看起来完全合理、
  // 而且确实经常成立的话。所以 15 分钟会一直被归因成「并发冲突」，
  // 而不是「这个脚本不支持被包在锁里」。归因错了，下次还会重犯。
  //
  // 所以要做的不是等更久，而是**在 1 秒内把误用指出来**：
  // 带着 eda-lock 令牌 + 锁文件存在 ⇒ 极可能就是我们自己的父进程持有它。
  const tok = process.env[EDA_LOCK_TOKEN_ENV];
  if (tok && existsSync(lock)) {
    let pidInLock = '';
    try {
      const txt = readFileSync(lock, 'utf8');
      const m = txt.match(/^pid=(\d+)/m);
      if (m) pidInLock = m[1];
    } catch { /* 读不到不影响判定：有令牌就够了 */ }
    // 令牌值就是持锁进程的 pid（见 core/eda-lock.mjs 写令牌处）
    const sameProcess = pidInLock && String(tok).trim() === pidInLock;
    console.error('');
    console.error('✗ 检测到「自己等自己」的锁（不是并发冲突，是用法错误）');
    console.error(`  PCB_AUTO_EDA_LOCK_TOKEN=${JSON.stringify(tok)}，锁文件里的 pid=${pidInLock || '?'}`
      + (sameProcess ? ' —— **两者相同，就是本进程的父辈持有它**' : ''));
    console.error('  本脚本不认识这个令牌，只会无条件等 .pipeline.lock 消失。');
    console.error('  直接跑就会白等 900 秒，而报错会说「别的会话在跑」—— 那是误导。');
    console.error('');
    console.error('  正确用法（本脚本内部自己抢锁，不要再包一层）：');
    console.error('    node scripts/build-board.mjs --design designs/<X>.json');
    console.error('  不要用：node cli/pcb.mjs eda-lock run -- ... node scripts/build-board.mjs ...');
    process.exit(2);
  }

  const t0 = Date.now();
  while (existsSync(lock)) {
    if ((Date.now() - t0) / 1000 > maxSec) return false;
    // 同步睡眠：spawnSync 一个 sleep 比忙等省 CPU
    spawnSync(hasPwsh() ? 'pwsh' : 'powershell',
      ['-NoProfile', '-Command', 'Start-Sleep -Seconds 15'], { timeout: 30000 });
  }
  return true;
}

/** pwsh（PowerShell 7）在不在 —— run-all.ps1 依赖它，5.1 会解析失败。 */
function hasPwsh() {
  try {
    const r = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'],
      { encoding: 'utf8', timeout: 30000 });
    return r.status === 0 && Number(String(r.stdout).trim()) >= 7;
  } catch { return false; }
}

const argv = process.argv.slice(2);
const skipPipeline = argv.includes('--skip-pipeline');
const noEnclosure = argv.includes('--no-enclosure');
// 位置参数：跳过流水线时它是**已有产物目录**，否则是**设计 JSON**
const positional = argv.find((a) => !a.startsWith('--')
  && argv[argv.indexOf(a) - 1] !== '--out'
  && argv[argv.indexOf(a) - 1] !== '--design');
const designArg = argv.find((a) => a.endsWith('.json') && argv[argv.indexOf(a) - 1] !== '--out')
  || (skipPipeline ? null : positional);
let outDirArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
if (skipPipeline && positional) outDirArg = outDirArg || positional;

if (!designArg && !outDirArg) {
  console.error('用法: node scripts/build-board.mjs <design.json> [--skip-pipeline] [--out <已有产物目录>] [--no-enclosure]');
  process.exit(2);
}

const t0 = Date.now();
const report = { design: designArg, stages: [], startedAt: new Date().toISOString() };
const stage = (name, ok, detail) => {
  report.stages.push({ name, ok, detail, atSec: +((Date.now() - t0) / 1000).toFixed(1) });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};

let outDir = outDirArg;
let design = null;

// ── 设计 JSON 解析（与「跑不跑流水线」无关）─────────────────────────
//
// 为什么这段必须在 `if (!skipPipeline)` **外面**：
//   只要**点了名给设计 JSON**，它就必须存在 —— 这与跳过流水线没半点关系。
//   原先它在 skipPipeline 分支里，于是 `--skip-pipeline --out <dir> <abs.json>`
//   完全不校验设计路径。这个是**反向证明时抓到的**：把 resolve 改回 join
//   （就是那个真 bug）之后，test/build-board-args.mjs 仍然全绿，因为那个
//   分支根本没走到这行。一个不触发被测路径的测试不是守卫。
//   提到外面之后，两种模式校验的是同一行代码。
//
// ⚠ 必须用 resolve，不能用 join。
//   join(ROOT, '/abs/x.json') 会拼成 ROOT + '/abs/x.json'（第二参的绝对性被丢掉），
//   于是**绝对路径一律被判「不存在」**。实测（2026-12-07）：core/ops.mjs 的
//   build-board op 传的是 resolve 之后的绝对路径，直接红在
//   「设计文件不存在: …\pcb-auto\designs\esp32-usbc.json」—— 而那个文件
//   当时就在磁盘上（5299 B）。同一函数下面调 run-all 时用的就是 resolve，
//   两种写法并存正是这个 bug 的来源。
let designAbs = null;
if (designArg) {
  designAbs = resolve(ROOT, designArg);
  if (!existsSync(designAbs)) {
    console.error('✗ 设计文件不存在: ' + designAbs);
    process.exit(2);
  }
  design = JSON.parse(readFileSync(designAbs, 'utf8'));
} else if (!skipPipeline) {
  console.error('✗ 没给设计 JSON 路径（不带 --skip-pipeline 时必须给）');
  process.exit(2);
}

// ── 阶段 1：流水线 ────────────────────────────────────────────────
if (!skipPipeline) {
  console.log('[1/3] 流水线…');
  if (!waitLock()) {
    console.error('✗ .pipeline.lock 等待超过 900 秒，放弃（别的会话在跑同一仓库）');
    process.exit(2);
  }
  // ★ 必须用 pwsh（PowerShell 7），不是 powershell（5.1）。
  //   `run-all.ps1` 里的内嵌 JS here-string 在 5.1 下解析失败，报的还是一堆
  //   行号错位的 ParserError（实测：说第 84 行有错，实际那段在第 138 行）——
  //   看起来像文件坏了，其实是解释器选错了。
  //   仓库既有的调用方式也是 pwsh：README「pwsh -NoProfile -File .\run-all.ps1」、
  //   core/ops.mjs 的 build 操作同样走 pwsh。
  const shell = hasPwsh() ? 'pwsh' : 'powershell';
  if (shell !== 'pwsh') {
    console.error('✗ 找不到 pwsh（PowerShell 7）。run-all.ps1 需要它，5.1 会把它解析错。');
    process.exit(2);
  }
  const buildStartedAt = Date.now();
  const r = run(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    join(ROOT, 'run-all.ps1'), '-Design', resolve(ROOT, designArg)]);
  // ⚠ run-all 的退出码不是可下单权威（仓库契约），这里只记录不作为判定
  stage('pipeline', r.code === 0, `run-all exit=${r.code}（此码不代表可下单，见下）`);
  if (r.code !== 0) {
    console.log('  提示：run-all 非 0 不等于不可下单，继续看 fabcheck');
  }
  if (!outDir) {
    // 用设计名去 out/ 里找最新 —— 但**必须比本次构建新**。
    // 踩过的坑：run-all 失败时这里照样找到了 15:19 的旧目录，
    // 后续 fabcheck/外壳全都在验那份旧产物，最后报 BUILD-BOARD=PASS。
    // 那是最糟的一种绿灯：拿旧证据证明新构建成功。
    const name = design?.name;
    const rd = run(NODE, ['-e', `
      const fs=require('fs'),p=require('path');
      const out='out';
      if(!fs.existsSync(out)){process.exit(0)}
      let best=null,bt=0;
      for(const d of fs.readdirSync(out)){
        const f=p.join(out,d,'_design.snapshot.json');
        if(!fs.existsSync(f))continue;
        try{const j=JSON.parse(fs.readFileSync(f,'utf8'));
          if(j.name===${JSON.stringify(name)}){const t=fs.statSync(f).mtimeMs;if(t>bt){bt=t;best=p.join(out,d)}}}catch(e){}
      }
      if(best)console.log(best);
    `]);
    outDir = (rd.out || '').trim() || null;
    if (outDir) {
      const mtime = (await import('node:fs')).statSync(join(ROOT, outDir, '_design.snapshot.json')).mtimeMs;
      if (mtime < buildStartedAt - 2000) {   // 给 2 秒宽容
        stage('find-output', false, `最新产物目录是旧的（${outDir}），本次构建没有产出 → 不拿旧证据冒充新构建`);
        outDir = null;
      }
    }
  }
  if (!outDir || !existsSync(outDir)) {
    if (!report.stages.some((s) => s.name === 'find-output')) {
      stage('find-output', false, '找不到本次构建产出的目录');
    }
  } else {
    stage('find-output', true, outDir);
  }
} else {
  console.log('[1/3] 流水线（跳过）');
  outDir = outDir || designArg;
}

const runDir = resolve(ROOT, outDir);
if (!existsSync(join(runDir, '_run.json'))) {
  // 产物目录不完整是**环境/输入问题**（2），不是「发现失败」（1）。
  // 这个区分是仓库契约：CI 上看到 1 要立刻知道「代码坏了」，
  // 看到 2 要知道「这台机器没跑过流水线」。混成 1 会让两种处置颠倒。
  console.error('✗ 产物目录没有 _run.json（还没跑过流水线？）: ' + runDir);
  process.exit(2);
}
const runJson = JSON.parse(readFileSync(join(runDir, '_run.json'), 'utf8'));
const snapPath = join(runDir, '_design.snapshot.json');
if (!design && existsSync(snapPath)) design = JSON.parse(readFileSync(snapPath, 'utf8'));

// fabcheck 的退出码要**逐次**记录并保留最大值，因为报告里只留最后一次
// 会让「注入前 fabcheck=0」和「注入后 fabcheck=1」同时出现却看不出矛盾。
// 审计抓到过这个：build-report.json 里 fabcheckExit:0 与 fabcheckAfterHoles:1
// 并列，人一看 fabcheckExit 就以为可下单。
const fcCodes = [];
const recordFab = (label, code) => { fcCodes.push({ label, code }); return code; };

// ── 阶段 1.5：fabcheck（唯一权威）────────────────────────────────
{
  const r = run(NODE, [join(ROOT, 'scripts', 'fabcheck.js'), runDir, '--quiet']);
  const line = (r.out || '').trim().split('\n').pop() || '';
  recordFab('before', r.code);
  stage('fabcheck', r.code === 0, line.slice(0, 90));
  // fabcheck 退 2 = 环境/调用问题，不能塌成「阶段失败（1）」
  if (r.code === 2) {
    console.error('✗ fabcheck 无法运行（exit 2 = 环境问题，不是设计问题）: ' + line);
  }
}

// ── 阶段 2：安装孔 ───────────────────────────────────────────────
console.log('[2/3] 安装孔…');
{
  const mode = design?.mountingHoles?.mode || 'auto';
  if (mode === 'off') {
    stage('mounting-holes', true, '设计声明 mode=off，跳过');
  } else {
    const r = run(NODE, [join(ROOT, 'scripts', 'mounting-holes.mjs'), runDir]);
    const last = (r.out || '').trim().split('\n').filter(Boolean).pop() || '';
    stage('mounting-holes', r.code === 0, last.slice(0, 90));
    // 注入后必须重跑 fabcheck —— 这是「改了产物就要重新验证」的纪律
    if (r.code === 0 && /已注入/.test(r.out)) {
      const rc = run(NODE, [join(ROOT, 'scripts', 'fabcheck.js'), runDir, '--quiet']);
      const line = (rc.out || '').trim().split('\n').pop() || '';
      recordFab('after-holes', rc.code);
      stage('fabcheck-after-holes', rc.code === 0, line.slice(0, 90));
    }
  }
}

// ── 阶段 3：外壳 ─────────────────────────────────────────────────
console.log('[3/3] 3D 外壳…');
{
  const enabled = design?.enclosure?.enabled !== false && !noEnclosure;
  if (!enabled) {
    stage('enclosure', true, '设计声明关闭或 --no-enclosure');
  } else {
    const r = run(NODE, [join(ROOT, 'scripts', 'enclosure.mjs'), runDir]);
    stage('enclosure', r.code === 0, (r.out || '').trim().split('\n').slice(-2, -1)[0]?.slice(0, 80) || '');
    if (r.code === 0) {
      const rv = run(NODE, [join(ROOT, 'scripts', '_enclosure-verify.mjs'), runDir, '--quiet']);
      const line = (rv.out || '').trim().split('\n').filter(Boolean).pop() || '';
      stage('enclosure-verify', rv.code === 0, line.slice(0, 60));
    }
  }
}

// ── 汇总 ─────────────────────────────────────────────────────────
report.elapsedSec = +((Date.now() - t0) / 1000).toFixed(1);
report.outDir = outDir;
// fabcheck 的全部读数 + **最差值**。单个 fabcheckExit 会被误读成「最终可下单」，
// 而它可能只是注入之前的读数。最差值才是这块板现在的真实状态。
report.fabcheck = {
  readings: fcCodes,
  worst: fcCodes.length ? Math.max(...fcCodes.map((x) => x.code)) : null,
  note: 'worst 是全部读数里最差的那个；只看单个读数会误判（注入前 0 / 注入后 1 是可能的）',
};
const { writeFileSync } = await import('node:fs');
writeFileSync(join(runDir, 'build-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log('');
console.log(`产物: ${outDir}`);
console.log(`耗时: ${report.elapsedSec}s`);
const failed = report.stages.filter((s) => !s.ok);
if (failed.length) {
  console.error(`\n✗ ${failed.length} 个阶段失败: ${failed.map((f) => f.name).join(', ')}`);
  // 环境问题（fabcheck 退 2）与「发现失败」区分开。
  // 塌成 1 会让 CI 把「这台机器缺东西」当成「代码坏了」。
  if (fcCodes.some((x) => x.code === 2)) {
    console.error('  其中 fabcheck 返回 2 = 环境/调用问题（不是设计问题），整体按 2 退出');
    process.exit(2);
  }
  process.exit(1);
}
console.log('BUILD-BOARD=PASS');
process.exit(0);
