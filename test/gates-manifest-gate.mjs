#!/usr/bin/env node
// gates-manifest-gate.mjs —— 证明「输入被中途换掉 ⇒ 退 2；没换 ⇒ 闸门自己的结论一分不改」。
//
// ── 为什么这条判据必须存在 ────────────────────────────────────────
//
// 本仓库反复踩过同一个坑：闸门跑到一半，它的**输入**被另一个进程换掉了。
//
// | 时刻 | 输入 | 闸门结论 |
// |---|---|---|
// | 2026-12-07 21:07 | `out/_probe/fab-census.json` n=237 | numbers-consistency **PASS 16/16** |
// | 21:16 | 同一文件被某轮普查覆盖成 n=243 | **FAIL 9/16** |
// | 21:41 | 还原回 237 | **PASS 16/16** |
// | 23:1x | 又被覆盖成 253 | **FAIL** |
//
// 同一份**一个字都没改**的文档，28 分钟内四个相反结论。红的不是「内容错了」，
// 是「量的时候对象在动」。把它报成「发现了失败」（1）是**归因错误**——
// 读者会去改文档/改锚点，而那是把正确的文档改错。正确说法是「这一次没量成」（2）。
//
// ── 免罪符防护：这道闸门自己必须是双向的 ──────────────────────────
//
// 「输入变了 ⇒ 2」最容易腐化成「凡是红的都说输入变了」。
// 所以这里**两个方向都验**，缺一不可：
//
//   A 改输入 + 闸门自述 0  → 必须 2，且输出点名那个文件（发现得到）
//   B 不改输入 + 闸门自述 0 → 必须 0（**防免罪符**：不许把干净的测量也说成没量成）
//   C 不改输入 + 闸门自述 1 → 必须 1（真失败不被输入机制掩盖）
//   D 改输入 + 闸门自述 1  → 必须 2（结论不可采信压过它自己的 1）
//
// 没有 B 和 C，这套机制就是一张「什么都能解释」的免罪符；有了它们，
// 「2」才只表示「输入确实变了」这一件具体的事。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（跑不起 run-gates）

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RUN_GATES = join(ROOT, 'scripts', 'run-gates.mjs')
const PROBE = 'test/_manifest-probe-gate.mjs'
// 探针输入文件：放在 out/ 下（已被 /out/* 忽略），只通过 --manifest-watch 注册。
// 刻意**不用**默认监视集里的任何文件 —— 那会把「测试自己改坏仓库证据」变成
// 一个真实风险（测试绝不该碰 out/_probe/fab-census.json 这类发布证据）。
const PROBE_FILE = 'out/_manifest-probe.json'
// 夹具用来证明「它真的被执行过」。run-gates 在 PASS 时不回显闸门 stdout，
// 所以不能靠输出判断执行 —— 第一版就是这么假绿的。
const PROBE_RAN = 'out/_manifest-probe-ran.txt'

let fails = 0
/*
 * --selftest-red：把「改输入 + 闸门自述 0 ⇒ 退 2」这条判据**取反**，期望观察到红。
 * 这条是本机制的核心 —— 它一旦恒真，整套「输入漂移 ⇒ 2」就是一句空话。
 */
const SELFTEST_RED = process.argv.includes('--selftest-red')
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
/*
 * 条件必须是**已求值**的布尔，不能是回调。
 * 理由（实测踩过）：`check(n, () => {...})` 传进来的是函数对象，恒真 ⇒
 * 断言永远通过，而函数体一行都不执行。仓里 smoke.mjs 的 check 接受回调，
 * 这个文件不接受；两种签名混用不报错，只会静默恒绿。
 */
const check = (n, c, d) => {
  if (typeof c === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return c ? ok(n) : bad(n, d)
}

if (!existsSync(RUN_GATES)) {
  console.error('scripts/run-gates.mjs 不存在 —— 工作树不完整')
  process.exit(2)
}

/** 跑一次 run-gates，只选探针闸门。 */
function runGates({ mutate, exit }) {
  // 每次跑之前清掉执行痕迹与探针输入，否则上一条用例的痕迹会被当成这一条的
  rmSync(join(ROOT, PROBE_RAN), { force: true })
  const env = { ...process.env, PROBE_EXIT: String(exit) }
  if (mutate) env.PROBE_MUTATE = PROBE_FILE
  else delete env.PROBE_MUTATE
  const r = spawnSync(process.execPath, [
    RUN_GATES, '--only', '__probe_only__', '--append-gate', PROBE, '--manifest-watch', PROBE_FILE,
  ], { cwd: ROOT, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'], env })
  return { code: r.status === null ? -1 : r.status, out: `${r.stdout || ''}${r.stderr || ''}` }
}

console.log('\n=== 闸门输入清单闸门（中途换输入 ⇒ 2；不换 ⇒ 结论不变）===\n')

// 先确认探针闸门真的被 run-gates 选中了 —— 否则下面四条全部「因为没跑而通过」，
// 那是最典型的假绿：测的是空集。
{
  const r = runGates({ mutate: false, exit: 0 })
  const ranTxt = existsSync(join(ROOT, PROBE_RAN)) ? readFileSync(join(ROOT, PROBE_RAN), 'utf8') : ''
  check('探针闸门真的被执行过（按执行痕迹判断，不靠 stdout —— PASS 时 run-gates 不回显）',
    ranTxt.length > 0,
    `run-gates exit=${r.code}，但 ${PROBE_RAN} 不存在 —— 夹具根本没跑，下面几条断言全部是空转`)
  check('B 不改输入 + 闸门自述 0 → 通过（0）', r.code === 0, `exit=${r.code}，期望 0`)
  // 锚**警告行前缀**，不要锚「输入在运行期间被改写」这个子串本身：
  // 第一版就是这么假红的 —— 汇总里那句「没有任何输入在运行期间被改写」是否定句，
  // 却命中了同一个正则。凡是信号短语，都要锚到它**出现的位置**，不是它的字面。
  check('B 输出里不应出现「⚠ 输入在运行期间被改写」这条警告', !/⚠ 输入在运行期间被改写/.test(r.out),
    '干净的一轮里报了输入被改写 —— 这是免罪符，会让人不再相信这个信号')
}

// A：运行期间改输入 ⇒ 必须 2
{
  rmSync(join(ROOT, PROBE_FILE), { force: true })
  const r = runGates({ mutate: true, exit: 0 })
  check('★ A 改输入 + 闸门自述 0 → 退 2（没量成，不是通过）',
    SELFTEST_RED ? !(r.code === 2) : (r.code === 2), `exit=${r.code}，期望 2`)
  check('★ A 输出点名了那个被改的文件', r.out.includes(PROBE_FILE.replace(/^out\//, '')) || r.out.includes(PROBE_FILE),
    `输出里找不到 ${PROBE_FILE}`)
  check('★ A 输出明确说「结论不可采信」', /⚠ 输入在运行期间被改写，本次结论不可采信/.test(r.out),
    '没有告诉读者这个结论不能用')
  check('A 汇总行是 INCOMPLETE 而不是 PASS/FAIL', /GATES=INCOMPLETE/.test(r.out),
    '没报 INCOMPLETE —— 退出码与文字不一致会误导读日志的人')
}

// C：不改输入 + 真失败 ⇒ 必须 1（真失败不能被输入机制掩盖）
{
  rmSync(join(ROOT, PROBE_FILE), { force: true })
  const r = runGates({ mutate: false, exit: 1 })
  check('★ C 不改输入 + 闸门自述 1 → 退 1（真失败不被掩盖）', r.code === 1, `exit=${r.code}，期望 1`)
  check('C 汇总行是 FAIL', /GATES=FAIL/.test(r.out), '没报 FAIL')
  check('C 不应把真失败说成「输入被改写」', !/⚠ 输入在运行期间被改写/.test(r.out),
    '把真失败归因成输入漂移 —— 这正是免罪符的典型样子')
}

// D：改输入 + 闸门自述 1 ⇒ 必须 2（结论不可采信压过它自己的 1）
{
  rmSync(join(ROOT, PROBE_FILE), { force: true })
  const r = runGates({ mutate: true, exit: 1 })
  check('★ D 改输入 + 闸门自述 1 → 退 2（它那个 1 也不可信）', r.code === 2, `exit=${r.code}，期望 2`)
}

// E：环境问题 2 与输入漂移 2 必须可区分（同码不同因，输出要能分辨）
{
  rmSync(join(ROOT, PROBE_FILE), { force: true })
  const r = runGates({ mutate: false, exit: 2 })
  check('E 闸门自述 2（环境问题）→ 退 2', r.code === 2, `exit=${r.code}，期望 2`)
  check('E 环境问题不应被说成「输入被改写」', !/⚠ 输入在运行期间被改写/.test(r.out),
    '两种 2 混为一谈 —— 处置不同（备环境 vs 等它别动），不能同一种说法')
}

rmSync(join(ROOT, PROBE_FILE), { force: true })
rmSync(join(ROOT, 'out', 'run', 'gates-input-manifest.json'), { force: true })

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「输入被中途换掉 ⇒ 2」这条判据没有机制在守`)
  process.exit(1)
}
console.log('输入清单闸门：四象限（改/不改 × 自述 0/1）全部符合预期 —— 该红的红、该绿的不误伤')
process.exit(0)
