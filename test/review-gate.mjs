#!/usr/bin/env node
/**
 * review-gate.mjs · `review` 操作与 `fabcheck --review` 的契约闸门
 *
 * 这个闸门存在的理由
 * ------------------
 * `review` 的价值全在**可复现**：它把外部 analyzers 的结论归一化后交给脚本消费。
 * 只要有一条没归一化干净（run_id、耗时、绝对路径），同一输入两次输出就会不同，
 * 而调用方不可能用 diff/哈希去判断「这次和上次是不是同一份结论」—— 这类缺陷
 * **不会报错**，只会让人对着两份「看起来差不多」的 JSON 猜。
 *
 * 所以这里钉住 9 条（第 ⑨ 条是「闸门自己能红」）：
 *   ① `list` 有 review；`describe review` 的 access 元数据齐全
 *   ② `review examples/d1` 退 0，含 GR-003，且至少一个 stage 是 skipped
 *   ③ 同一命令跑两次 stdout **逐字节**相同
 *   ④ `--strict` 下退 1（examples/d1 有 warning）
 *   ⑤ 不存在的路径退 2（是「没能测」，不是「评审不通过」）
 *   ⑥ `PCB_AUTO_PYTHON_BIN=__nope__` 退 2 且 error.code=ENV_MISSING
 *   ⑦ 显式 `--stages spice` + `PCB_AUTO_SPICE_BIN=__nope__` 退 2
 *   ⑧ `fabcheck --review` 的退出码与不带时相同，且信封里多出 review 字段
 *   ⑨ 注入式自检：③/⑥ 的判断函数喂坏样本时必须报红（证明它们不是恒真）
 *
 * 退出码：0 全过 / 1 有断言失败 / 2 环境问题（缺 Python / 缺 examples/d1 / spawn 起不来）
 *
 * 用法：
 *   node test/review-gate.mjs
 *   node test/review-gate.mjs --selftest
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLI = path.join(ROOT, 'cli', 'pcb.mjs');
const SAMPLE = 'examples/d1';

let pass = 0;
let fail = 0;
/** @param {boolean} cond @param {string} name @param {string} [extra] */
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}

/**
 * 跑一次 CLI。环境里统一 `PYTHONDONTWRITEBYTECODE=1`：
 * review 会 spawn vendored 树里的 Python，不设它就会在 `vendor/kicad-happy/` 下
 * 生成 `__pycache__` —— 那会让 vendor-drift 闸门变红（等于闸门自己制造失败）。
 *
 * @param {string[]} args
 * @param {Record<string,string>} [extraEnv]
 * @returns {{code: number, stdout: string, stderr: string, spawnError: string}}
 */
function runCli(args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
    windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...extraEnv },
  });
  return {
    code: typeof r.status === 'number' ? r.status : 2,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    spawnError: r.error ? String(r.error.message || r.error) : '',
  };
}

/** 取 stdout 的最后一行非空内容并 JSON.parse（CLI 输出约定是单行 JSON）。 */
function lastJson(stdout) {
  const line = String(stdout || '').split(/\r?\n/).filter((l) => l.trim()).pop() || '';
  try { return JSON.parse(line); } catch { return null; }
}

/** `list` / `describe` 打的是**多行**缩进 JSON（给人看的），整段解析。 */
function wholeJson(stdout) {
  try { return JSON.parse(String(stdout || '').trim()); } catch { return null; }
}

/**
 * ③ 的判断函数：同一命令两次 stdout 必须逐字节相同。
 * 拆成函数是为了让 `--selftest` 能给**同一条代码路径**喂会漂的输出（而不是另写一份断言）。
 *
 * @param {() => {stdout: string}} runFn
 * @returns {{ok: boolean, reason: string}}
 */
function stableOutput(runFn) {
  const a = runFn();
  const b = runFn();
  if (a.stdout === b.stdout) return { ok: true, reason: `${a.stdout.length} 字节相同` };
  let i = 0;
  while (i < Math.min(a.stdout.length, b.stdout.length) && a.stdout[i] === b.stdout[i]) i++;
  return {
    ok: false,
    reason: `两次 stdout 不同（首个差异在第 ${i} 字符）：`
      + `A「${a.stdout.slice(i, i + 80)}」/ B「${b.stdout.slice(i, i + 80)}」`,
  };
}

/**
 * ⑥ 的判断函数：坏解释器覆盖必须退 2 且 error.code=ENV_MISSING。
 * @param {() => {code: number, stdout: string}} runFn
 * @returns {{ok: boolean, reason: string}}
 */
function envFailureGate(runFn) {
  const r = runFn();
  const j = lastJson(r.stdout);
  const code = j && j.error && j.error.code;
  if (r.code === 2 && code === 'ENV_MISSING') return { ok: true, reason: `exit 2 / code=${code}` };
  return { ok: false, reason: `期望 exit 2 + code=ENV_MISSING，实得 exit ${r.code} / code=${JSON.stringify(code)}` };
}

// ─────────────────────────────────────────────────────────────────────────────
// --selftest：证明 ③ / ⑥ 的判断函数会红（不是恒真）
// ─────────────────────────────────────────────────────────────────────────────
function selftest() {
  let sp = 0;
  let sf = 0;
  const sok = (cond, name, extra) => {
    if (cond) { sp++; console.log(`  [ok] ${name}`); }
    else { sf++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
  };

  // ③ 的正/负样本
  sok(stableOutput(() => ({ stdout: '{"a":1}' })).ok, '自检 ③ 正样本：两次相同 ⇒ 判通过');
  let n = 0;
  const drifting = stableOutput(() => ({ stdout: JSON.stringify({ n: n++ }) }));
  sok(!drifting.ok, '自检 ③ 负样本：两次差一个字段 ⇒ 判失败（证明它不是恒真）', drifting.reason);

  // ⑥ 的正/负样本
  sok(envFailureGate(() => ({ code: 2, stdout: '{"error":{"code":"ENV_MISSING"}}' })).ok,
    '自检 ⑥ 正样本：exit 2 + ENV_MISSING ⇒ 判通过');
  sok(!envFailureGate(() => ({ code: 0, stdout: '{"ok":true}' })).ok,
    '自检 ⑥ 负样本：exit 0 ⇒ 判失败（证明它不是恒真）');
  sok(!envFailureGate(() => ({ code: 2, stdout: '{"error":{"code":"BAD_ARGS"}}' })).ok,
    '自检 ⑥ 负样本：exit 2 但 code 不是 ENV_MISSING ⇒ 判失败');

  console.log(`\n  REVIEW-GATE-SELFTEST: ${sf === 0 ? 'PASS' : 'FAIL'}（${sp} 通过 / ${sf} 失败；分母 = 5 个注入样本）`);
  return sf === 0 ? 0 : 1;
}

if (process.argv.includes('--selftest')) {
  try { process.exit(selftest()); } catch (e) {
    console.error(`  REVIEW-GATE-SELFTEST=ERROR：${e && e.stack ? e.stack : e}`);
    process.exit(2);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 环境前提：CLI 与样例必须在，否则这是「测不了」（2），不是「没通过」（1）
// ─────────────────────────────────────────────────────────────────────────────
if (!fs.existsSync(CLI)) {
  console.log(`  REVIEW-GATE=ENVSKIP  缺 ${path.relative(ROOT, CLI)}`);
  process.exit(2);
}
if (!fs.existsSync(path.join(ROOT, SAMPLE))) {
  console.log(`  REVIEW-GATE=ENVSKIP  缺样例目录 ${SAMPLE}`);
  process.exit(2);
}

console.log(`\n  1 · 操作目录（${'list'} / describe review）`);
{
  const list = runCli(['list']);
  const lj = wholeJson(list.stdout);
  const names = (lj && Array.isArray(lj.ops) ? lj.ops.map((o) => o.name) : []);
  ok(list.code === 0, 'pcb list 退出 0', `exit=${list.code} ${list.spawnError}`);
  ok(names.includes('review'), 'pcb list 里有 review', `实得 [${names}]`);

  const d = runCli(['describe', 'review']);
  const dj = wholeJson(d.stdout);
  ok(d.code === 0 && dj && dj.name === 'review', 'pcb describe review 退出 0 且 name=review', `exit=${d.code}`);
  const acc = dj && dj.access;
  ok(acc && acc.effect === 'read', `review.access.effect=read（只读）`, `实得 ${JSON.stringify(acc && acc.effect)}`);
  ok(acc && acc.needsEda === false, 'review.access.needsEda=false');
  ok(acc && acc.idempotent === true, 'review.access.idempotent=true');
  ok(acc && Array.isArray(acc.needs) && acc.needs.some((x) => x.startsWith('python')),
    'review.access.needs 里点名 python（硬依赖）', `实得 ${JSON.stringify(acc && acc.needs)}`);
  ok(acc && acc.exitCodes && ['0', '1', '2'].every((k) => typeof acc.exitCodes[k] === 'string' && acc.exitCodes[k]),
    'review.access.exitCodes 0/1/2 都有说明');
  const dirArg = dj && dj.args && dj.args.dir;
  ok(dirArg && dirArg.required === true && dirArg.type === 'string', 'review.args.dir 是必填 string');
  const argNames = Object.keys((dj && dj.args) || {});
  ok(['stages', 'strict', 'online'].every((k) => argNames.includes(k)),
    'review.args 有 stages / strict / online', `实得 [${argNames}]`);
}

console.log('\n  2 · 样例评审（exit 0 + GR-003 + 至少一个 skipped stage）');
let baseline = null;
{
  const r = runCli(['review', SAMPLE]);
  const j = lastJson(r.stdout);
  baseline = r;
  ok(r.code === 0, 'review examples/d1 退出 0（只有 warning 级发现）', `exit=${r.code}`);
  ok(Boolean(j) && j.op === 'review' && j.schemaVersion === '1.0', 'stdout 是 review 信封（op/schemaVersion）');
  ok(Boolean(j) && j.target === SAMPLE, `target=${JSON.stringify(j && j.target)} 期望 ${SAMPLE}`);
  const codes = (j && Array.isArray(j.findings) ? j.findings.map((f) => f.code) : []);
  ok(codes.includes('GR-003'), 'findings 里有 GR-003（Gerber 缺钻孔文件）', `实得 [${codes}]`);
  const stages = (j && j.stages) || {};
  const skipped = Object.keys(stages).filter((k) => stages[k] && stages[k].status === 'skipped');
  ok(skipped.length >= 1, '至少一个 stage 是 skipped（样例没有原理图/布局）', `实得 [${skipped}]`);
  const completed = Object.keys(stages).filter((k) => stages[k] && stages[k].status === 'completed');
  ok(completed.includes('gerbers'), 'gerbers stage 是 completed（否则上面的 GR-003 无从谈起）', `实得 [${completed}]`);
  ok(j && j.summary && j.summary.stagesRun === completed.length,
    'summary.stagesRun 与 stages 里 completed 的条数一致');
  ok(Array.isArray(j && j.normalized) && j.normalized.includes('gerbers.data.inputs.run_id'),
    'normalized 里点名了被抹掉的 run_id（不许静默丢字段）', `实得 ${JSON.stringify(j && j.normalized)}`);
}

console.log('\n  3 · 确定性（同一命令两次 stdout 逐字节相同）');
{
  const st = stableOutput(() => runCli(['review', SAMPLE]));
  ok(st.ok, 'review examples/d1 两次 stdout 逐字节相同', st.reason);
}

console.log('\n  4 · --strict（warning>0 ⇒ exit 1）');
{
  const r = runCli(['review', SAMPLE, '--strict']);
  ok(r.code === 1, 'review examples/d1 --strict 退出 1', `exit=${r.code}`);
  const j = lastJson(r.stdout);
  ok(j && j.status === 'fail' && j.exitCode === 1, 'status=fail / exitCode=1', `实得 ${JSON.stringify(j && j.status)}`);
}

console.log('\n  5 · 输入错误（不存在的路径 ⇒ exit 2，不是「评审不通过」）');
{
  const r = runCli(['review', '__definitely_not_here__']);
  const j = lastJson(r.stdout);
  ok(r.code === 2, '不存在的目录退出 2', `exit=${r.code}`);
  ok(j && j.error && j.error.code === 'MISSING_INPUT', `error.code=MISSING_INPUT（实得 ${JSON.stringify(j && j.error && j.error.code)}）`);

  // 未知 stage 名：`--stages nope` 绝不能退 0（否则是「0 个 stage 跑了 = 通过」的沉默量具）。
  const u = runCli(['review', SAMPLE, '--stages', 'nope']);
  const uj = lastJson(u.stdout);
  ok(u.code === 2, '未知 stage 名退回 2（不许「跑了 0 个 stage」还退 0）', `exit=${u.code}`);
  ok(uj && uj.error && uj.error.code === 'BAD_ARGS', `未知 stage 的 error.code=BAD_ARGS（实得 ${JSON.stringify(uj && uj.error && uj.error.code)}）`);
}

console.log('\n  6 · 环境错误（坏 Python ⇒ exit 2 / ENV_MISSING）');
{
  const g = envFailureGate(() => runCli(['review', SAMPLE], { PCB_AUTO_PYTHON_BIN: '__nope__' }));
  ok(g.ok, 'PCB_AUTO_PYTHON_BIN=__nope__ ⇒ exit 2 + ENV_MISSING', g.reason);
}

console.log('\n  7 · 显式点名 stage 的依赖（spice + 坏模拟器 ⇒ exit 2）');
{
  const r = runCli(['review', SAMPLE, '--stages', 'spice'], { PCB_AUTO_SPICE_BIN: '__nope__' });
  const j = lastJson(r.stdout);
  ok(r.code === 2, '--stages spice + PCB_AUTO_SPICE_BIN=__nope__ 退出 2', `exit=${r.code}`);
  ok(j && j.error && j.error.code === 'ENV_MISSING', `error.code=ENV_MISSING（实得 ${JSON.stringify(j && j.error && j.error.code)}）`);
  ok(Boolean(j) && /spice/i.test(String((j.error && j.error.message) || '')), '错误信息点名 spice 与模拟器缺失',
    String(j && j.error && j.error.message));
}

console.log('\n  8 · fabcheck --review（附加信息，不改变 fabcheck 的结论）');
{
  const plain = runCli(['fabcheck', SAMPLE]);
  const withReview = runCli(['fabcheck', SAMPLE, '--review']);
  const pj = lastJson(plain.stdout);
  const rj = lastJson(withReview.stdout);
  ok(plain.code === withReview.code, '带/不带 --review 的退出码相同', `plain=${plain.code} review=${withReview.code}`);
  ok(plain.code === 1, '样例是「不可下单」（exit 1，已知 1 条阻断）', `exit=${plain.code}`);
  ok(Boolean(pj) && pj.review === undefined, '不带 --review 时信封里没有 review 字段');
  ok(Boolean(rj) && rj.review && rj.review.op === 'review', '带 --review 时信封里有 review 对象');
  ok(Boolean(rj) && typeof rj.review.status === 'string' && typeof rj.review.exitCode === 'number',
    'review 字段自带 status / exitCode（调用方能判它是跑成了还是没跑成）');
  ok(Boolean(pj) && Boolean(rj) && pj.orderable === rj.orderable && pj.blockerCount === rj.blockerCount,
    'orderable / blockerCount 与不带时一致（review 没有改写 fabcheck 的结论）');
}

// ─────────────────────────────────────────────────────────────────────────────
// 汇总
// ─────────────────────────────────────────────────────────────────────────────
const total = pass + fail;
const envMissingInBaseline = baseline
  && lastJson(baseline.stdout)
  && lastJson(baseline.stdout).error
  && lastJson(baseline.stdout).error.code === 'ENV_MISSING';
if (envMissingInBaseline) {
  // 基线结论其实是「这台机器没有 Python」—— 那么 ②③④ 的失败不是代码问题，是环境问题。
  console.log('\n  REVIEW-GATE=ENVSKIP  基线 review 报 ENV_MISSING：这台机器缺 Python ≥3.10，本闸门测不了');
  process.exit(2);
}
console.log(`\n  REVIEW-GATE=${fail === 0 ? 'PASS' : 'FAIL'}（${pass} 通过 / ${fail} 失败；分母 = ${total} 条断言）`);
process.exit(fail === 0 ? 0 : 1);
