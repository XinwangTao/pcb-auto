/**
 * 并发闸门与「杀整棵进程树」的可复现测试。
 *
 * 为什么必须有一个真跑进程的测试：
 *   - 并发上限如果只写成「取一个计数器的值」，它永远不会红；
 *   - 杀树如果只写成「调了 killTree」，它也不会红。
 * 所以这里真起 pwsh、真数同时存活的构建进程、真去 `tasklist` 查孙进程还活着没有。
 *
 * 用 stub 仓库（`PCB_AUTO_ROOT` 指向临时目录 + 一个假 run-all.ps1），
 * 不碰真实流水线、不占 EDA session。
 *
 * 退出码：0 = 通过；1 = 断言失败；2 = 环境问题（缺 node/pwsh，或 stub 起不来）。
 *
 * 用法：
 *   node test/concurrency.mjs
 *   PCB_AUTO_BUILD_LIMIT=2 node test/concurrency.mjs   # 改上限再验一次
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LIMIT = Math.max(1, Number(process.env.PCB_AUTO_BUILD_LIMIT || 3))
const BUILDS = 8
const SLOT_MS = 1200

// 必须在 import core 之前设：闸门上限是模块加载时读的环境变量。
process.env.PCB_AUTO_MAX_BUILDS = String(LIMIT)
const noPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
  encoding: 'utf8', timeout: 20000,
})
if (noPwsh.error || noPwsh.status !== 0) {
  console.error(`[concurrency] 环境问题：找不到可用的 pwsh（${noPwsh.error?.code || noPwsh.status}）`)
  process.exit(2)
}
const PWSH = process.env.PCB_AUTO_PWSH || 'pwsh'

const core = await import('../core/ops.mjs')
const { isAlive } = await import('../core/proc-utils.mjs')

const root = mkdtempSync(join(tmpdir(), 'pcb-concurrency-'))
const logPath = join(root, 'events.log')
const childPidPath = join(root, 'grandchild.pid')
writeFileSync(logPath, '', 'utf8')

/**
 * stub run-all.ps1：
 *   - 记录 start/end（带毫秒时间戳）→ 用来数真实的并发重叠；
 *   - 起一个孙进程并记下它的 pid → 用来验证「杀的是整棵树」；
 *   - 睡 STUB_SLEEP_MS。
 * STUB_MODE=slow 时睡很久，给超时测试用。
 */
function writeStub(dir, { sleepMs, withGrandchild }) {
  const script = [
    'param([string]$Design)',
    `$log = '${logPath.replace(/'/g, "''")}'`,
    `$sleepMs = ${sleepMs}`,
    'function Note($s) { Add-Content -LiteralPath $log -Value $s -Encoding utf8 }',
    'Note ("start " + $PID + " " + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())',
    withGrandchild
      ? [
        `$c = Start-Process -FilePath '${PWSH.replace(/'/g, "''")}' -ArgumentList '-NoProfile','-Command','Start-Sleep 120' -PassThru -WindowStyle Hidden`,
        `Set-Content -LiteralPath '${childPidPath.replace(/'/g, "''")}' -Value $c.Id -Encoding ascii`,
      ].join('\n')
      : '',
    'Start-Sleep -Milliseconds $sleepMs',
    'Note ("end " + $PID + " " + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())',
    'exit 0',
  ].filter(Boolean).join('\n')
  writeFileSync(join(dir, 'run-all.ps1'), script, 'utf8')
}

function writeDesign(dir, name) {
  const p = join(dir, name)
  writeFileSync(p, JSON.stringify({ name }), 'utf8')
  return p
}

/** 从 events.log 算真实并发峰值（start/end 配对，按 pid 计）。 */
function peakFromLog(text) {
  const events = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^(start|end)\s+(\d+)\s+(\d+)$/.exec(line.trim())
    if (m) events.push({ kind: m[1], pid: m[2], t: Number(m[3]) })
  }
  events.sort((a, b) => a.t - b.t)
  let cur = 0
  let peak = 0
  for (const e of events) {
    if (e.kind === 'start') { cur += 1; peak = Math.max(peak, cur) } else { cur -= 1 }
  }
  return { peak, started: events.filter((e) => e.kind === 'start').length }
}

const results = []
const check = (name, ok, detail) => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

async function testCap() {
  const dir = join(root, 'cap')
  mkdirSync(dir, { recursive: true })
  writeStub(dir, { sleepMs: SLOT_MS, withGrandchild: false })
  const design = writeDesign(dir, 'd.json')
  writeFileSync(logPath, '', 'utf8')

  const t0 = Date.now()
  const calls = []
  for (let i = 0; i < BUILDS; i++) {
    calls.push(core.dispatch('build', { design }, { root: dir, timeoutMs: 60000 }))
  }
  const out = await Promise.all(calls)
  const elapsed = Date.now() - t0

  const { peak, started } = peakFromLog(readFileSync(logPath, 'utf8'))
  const stats = core.concurrencyStats().build
  check(`8 个并发 build 全部跑完（${started}/8）`, started === BUILDS, `elapsed ${elapsed}ms`)
  check(`真实进程并发峰值 = ${peak} ≤ 上限 ${LIMIT}`, peak <= LIMIT, `peak=${peak}`)
  check(`闸门统计 peak = ${stats.peak} ≤ 上限 ${stats.limit}`, stats.peak <= stats.limit, `stats=${JSON.stringify(stats)}`)
  check('闸门确实被用满（否则这条只能证明「没并发」）', peak === LIMIT, `peak=${peak} limit=${LIMIT}`)
  check('全部返回 queueMs 字段（排队可观测）', out.every((r) => typeof r.queueMs === 'number'), '')
  check('结束时没有占用名额', core.concurrencyStats().build.active === 0, JSON.stringify(core.concurrencyStats().build))
}

async function testTimeoutKillsTree() {
  const dir = join(root, 'timeout')
  mkdirSync(dir, { recursive: true })
  writeStub(dir, { sleepMs: 60000, withGrandchild: true })
  const design = writeDesign(dir, 'd.json')
  try { rmSync(childPidPath, { force: true }) } catch { /* 忽略 */ }

  const r = await core.dispatch('build', { design }, { root: dir, timeoutMs: 2500 })
  const grandchild = Number((() => { try { return readFileSync(childPidPath, 'utf8').trim() } catch { return '' } })())
  check('超时被如实标记 timedOut', r.timedOut === true, `exit=${r.exitCode} detail=${String(r.detail).split('\n')[0]}`)
  check('超时没有冒充「结论为否」（退出码必须是 2，不是 1）', r.exitCode === 2, `exit=${r.exitCode}`)
  check('超时结果里写明「已杀整棵进程树」', /杀整棵进程树/.test(String(r.detail)), '')

  if (!Number.isFinite(grandchild) || grandchild <= 0) {
    check('孙进程 pid 被记录下来（否则杀树无法验证）', false, '没读到 grandchild.pid')
    return
  }
  // 进程退出是异步的：最多等 5 s 再断言，避免把「正在死」误判成「还活着」。
  let alive = true
  for (let i = 0; i < 50 && alive; i++) {
    await new Promise((res) => setTimeout(res, 100))
    alive = isAlive(grandchild) !== false
  }
  check(`孙进程 ${grandchild} 已随整棵树被杀`, !alive, `isAlive=${alive}`)
}

/**
 * census 也必须被串起来：多份普查并发跑只会互相抢磁盘与 node 进程。
 * 用假 python 顶替量具（睡一会儿再写一份最小报告），不碰真实语料。
 */
async function testCensusSerialized() {
  const dir = join(root, 'census')
  mkdirSync(join(dir, 'out', '_probe'), { recursive: true })
  writeFileSync(join(dir, 'out', '_probe', 'fab-census.py'),
    ['import json, os, time', 'time.sleep(0.8)',
      'p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fab-census.json")',
      'json.dump({"all": {"n": 0, "fab_ok": 0, "fab_blocked": 0, "fab_error": 0}, "in_flight": []}, open(p, "w"))',
      'print("ok")'].join('\n'), 'utf8')

  // 假量具脚本：睡 0.8s 再写一份最小报告。用**真** python 解释器跑它，
  // 这样测的是 censusLimiter 的串行化，而不是别的什么东西。
  const prevPy = process.env.PCB_AUTO_PYTHON
  const realPy = prevPy || core.pythonBin()
  process.env.PCB_AUTO_PYTHON = realPy

  const pyProbe = spawnSync(realPy, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 20000 })
  if (pyProbe.error || pyProbe.status !== 0) {
    if (prevPy === undefined) delete process.env.PCB_AUTO_PYTHON
    check('census 串行化（需要 python 3）', true, `SKIP：找不到可用的 python（${realPy}），这条没测`)
    return
  }

  // 直接用真 python 解释器跑那段脚本；并发断言看的是 censusLimiter。
  const t0 = Date.now()
  const runs = await Promise.all([0, 1, 2].map(() =>
    core.dispatch('census', { settle: 0 }, { root: dir })))
  const elapsed = Date.now() - t0
  const stats = core.concurrencyStats().census
  // 三次各 0.8s：串行下必然 > 2.4s；并发下只要 ~0.8s。这个时间差才是证据。
  check(`3 个并发 census 被串行化（${elapsed}ms > 2400ms）`, elapsed > 2400, `elapsed=${elapsed}ms`)
  check('census 闸门 limit=1 且峰值=1', stats.limit === 1 && stats.peak === 1, JSON.stringify(stats))
  check('census 全部返回且没有占用名额', runs.every(Boolean) && stats.active === 0, '')
  // 假报告里 all.n=0：必须如实说「没有样本」，不能把 0/0 读成全部通过。
  check('0 样本时给出 emptyNote（不许把 0/0 读成全通过）',
    runs.every((r) => !r.ok || r.dirs !== 0 || Boolean(r.emptyNote)),
    runs.map((r) => `${r.ok}/${r.dirs}`).join(' '))

  if (prevPy === undefined) delete process.env.PCB_AUTO_PYTHON
}

/**
 * 量具卡住时必须「说测不了」，而不是读上一次的报告当成本次结果。
 * 这是 census 最危险的一类错：旧数字看起来完全正常。
 */
async function testCensusTimeoutDoesNotReadStaleReport() {
  const dir = join(root, 'census-timeout')
  mkdirSync(join(dir, 'out', '_probe'), { recursive: true })
  // 先放一份「上次的漂亮报告」，再让量具卡死。
  writeFileSync(join(dir, 'out', '_probe', 'fab-census.json'),
    JSON.stringify({ all: { n: 56, fab_ok: 53, fab_blocked: 3, fab_error: 0 }, in_flight: [] }), 'utf8')
  writeFileSync(join(dir, 'out', '_probe', 'fab-census.py'),
    ['import time', 'time.sleep(120)'].join('\n'), 'utf8')

  const prevPy = process.env.PCB_AUTO_PYTHON
  const realPy = prevPy || core.pythonBin()
  process.env.PCB_AUTO_PYTHON = realPy
  const probe = spawnSync(realPy, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 20000 })
  if (probe.error || probe.status !== 0) {
    if (prevPy === undefined) delete process.env.PCB_AUTO_PYTHON
    check('census 超时不读旧报告（需要 python 3）', true, `SKIP：找不到可用的 python（${realPy}）`)
    return
  }

  const t0 = Date.now()
  const r = await core.dispatch('census', { settle: 0 }, { root: dir, timeoutMs: 2000 })
  const elapsed = Date.now() - t0
  if (prevPy === undefined) delete process.env.PCB_AUTO_PYTHON

  check('量具卡住时 census 按超时返回（不是挂住）', elapsed < 30000 && r.timedOut === true,
    `elapsed=${elapsed}ms timedOut=${r.timedOut}`)
  check('超时归类为「测不了」exitCode=2', r.exitCode === 2, `exit=${r.exitCode}`)
  check('超时后绝不读旧报告（dirs 必须是 0，不是 56）', r.dirs === 0 && r.fabOk === 0,
    `dirs=${r.dirs} fabOk=${r.fabOk} reason=${r.reason}`)
  check('超时理由写明「杀整棵进程树」', /杀整棵进程树/.test(String(r.reason)), String(r.reason))
  check('超时后没有占用 census 名额', core.concurrencyStats().census.active === 0, '')
}

async function testAbortKillsTree() {  const dir = join(root, 'abort')
  mkdirSync(dir, { recursive: true })
  writeStub(dir, { sleepMs: 60000, withGrandchild: false })
  const design = writeDesign(dir, 'd.json')
  const ac = new AbortController()
  const p = core.dispatch('build', { design }, { root: dir, signal: ac.signal, timeoutMs: 60000 })
  await new Promise((res) => setTimeout(res, 1500))
  ac.abort()
  const r = await p
  check('取消被如实标记 aborted', r.aborted === true, `exit=${r.exitCode}`)
  check('取消路径没有占用并发名额', core.concurrencyStats().build.active === 0,
    JSON.stringify(core.concurrencyStats().build))
}

try {
  await testCap()
  await testTimeoutKillsTree()
  await testCensusSerialized()
  await testCensusTimeoutDoesNotReadStaleReport()
  await testAbortKillsTree()
} catch (e) {
  console.error('[concurrency] 测试自身抛异常：', e)
  results.push({ name: 'harness', ok: false, detail: String(e && e.message) })
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${failed.length ? 'FAIL' : 'PASS'}  ${results.length - failed.length}/${results.length} 条断言通过`)
console.log(`stub 仓库：${root}（保留供复查；删掉不影响结论）`)
process.exit(failed.length ? 1 : 0)
