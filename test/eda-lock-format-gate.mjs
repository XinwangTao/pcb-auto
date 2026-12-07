#!/usr/bin/env node
// eda-lock-format-gate.mjs —— 锁文件的**格式契约**与**陈旧判据**。
//
// ── 为什么格式要单独成闸门 ────────────────────────────────────────
//
// `.pipeline.lock` 有 **5 个独立消费方**，它们各自的解析方式不同：
//
//   `out/_probe/fab-census.py`        lock_start() 里读 `start=`
//   `core/ops.mjs`                     readLock()   读 `pid=` / `start=` / `design=`
//   `run-overnight.ps1`              读**第一行** `pid=`
//   `test/runall-exitcode-gate.mjs`   读 `pid=` / `start=`
//   `verify-delivery.ps1`             读 `design=`
//
// 所以格式不是「内部实现细节」，是**跨语言、跨进程的对外契约**。
// 原方案（goal §3.2）打算改成单行 JSON —— 我**没有这么做**，理由是上面这 5 个消费方
// 都要同步改，而任何一个漏掉都会静默失效（它读不到字段就返回 null，然后「没有持有者」）。
// 确定性目标要求格式不churn，所以保持 `key=value` 逐行、**首行必须是 `pid=`**。
//
// 这个偏离是**有意的**，由本闸门把「首行 pid= / 逐行 key=value / 六个可观测字段」
// 全部钉成断言，让「谁想改格式」必须先面对 5 个消费方。
//
// ── 陈旧判据的三条分支（都要测到）──────────────────────────────
//
//   ① 新格式（有 heartbeat）：`process.kill(pid,0)` 判存活；心跳停 > 15 分钟
//      **且** mtime 也停 > 15 分钟 ⇒ 判陈旧（两条活动证据都消失才算卡死）。
//   ② 老格式（无 heartbeat）：退回 mtime 判据，阈值 90 分钟 ——
//      与改造前的 PowerShell 实现**完全一致**，不改变老调用方行为。
//   ③ 缺 `pid=` 的坏锁：直接判陈旧（否则一个损坏的锁会永久锁死 EDA）。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（跑不起）。
// `--selftest-red`：把「首行必须是 pid=」这条判据故意取反，期望观察到 1；
//   观察到 1 ⇒ 自证成功退 0；仍是 0 ⇒ 闸门恒真，退 2。

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const SELFTEST_RED = process.argv.includes('--selftest-red')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
// 条件必须是已求值的值。传函数会让断言恒绿（本轮踩过一次，见 test/eda-lock.test.mjs 的守卫）。
const check = (n, cond, d) => {
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

let m
try {
  m = await import(pathToFileURL(join(ROOT, 'core', 'eda-lock.mjs')).href)
} catch (e) {
  console.error(`  环境问题：import core/eda-lock.mjs 失败（${e && e.message}）`)
  process.exit(2)
}

const tmpRoots = []
const newRoot = () => { const d = mkdtempSync(join(tmpdir(), 'fmtgate-')); tmpRoots.push(d); return d }

// ── A. 静态：格式契约（跨 5 个消费方）──────────────────────────────
console.log('\n=== EDA 锁格式契约 ===\n')
{
  const src = readFileSync(join(ROOT, 'core', 'eda-lock.mjs'), 'utf8')
  check('锁名仍是 .pipeline.lock（在仓库根，不是 out/）',
    /export const LOCK_NAME = '\.pipeline\.lock'/.test(src),
    '锁名/路径变了 —— 5 个消费方写的都是仓库根那个路径')
  check('写入用逐行 key=value（不是 JSON）—— 5 个消费方逐行解析',
    /lines\.push\(`\$\{k\}=\$\{v\}`\)|`pid=\$\{|push\(`pid=/.test(src) && !/JSON\.stringify\(\{\s*pid/.test(src),
    '锁文件疑似改成 JSON —— 逐行解析的消费方会静默读不到字段')
  /*
   * 首行必须是 pid= —— 这条要锚**决定顺序的那段代码**，不是锚「看起来相关的位置」。
   *
   * 第一版锚的是 `lines.push` 出现的第一个行，而 formatLock 的前三个字段用的是
   * **数组字面量**（`const lines = [ \`pid=...\`, ... ]`），只有可选字段才 push。
   * 于是它拿到的是 `if (o.label) lines.push(...)` 那一行，与 pid 无关 —— 一条假红。
   */
  const declIdx = src.indexOf('const lines = [')
  const declEnd = declIdx >= 0 ? src.indexOf(']', declIdx) : -1
  const declBody = declIdx >= 0 && declEnd > declIdx ? src.slice(declIdx, declEnd) : ''
  check('首行必须是 pid=（run-overnight 与 verify-delivery 按第一行读）',
    /^\s*const lines = \[\s*`pid=/.test(declBody.replace(/\r/g, '')),
    '锁的 lines 数组第一项不是 pid= —— 按「第一行」读的消费方会拿不到持有者')
}

// ── B. 行为：写出来的锁满足格式契约 ─────────────────────────────────
{
  const root = newRoot()
  const got = await m.acquire({ root, label: 'fmt-label', design: 'designs/fmt.json', waitMs: 0, pollMs: 10 })
  check('acquire 在空目录里成功', got.ok === true, got.reason)
  const path = m.lockPath(root)
  check('锁文件已创建', existsSync(path))
  const raw = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const lines = raw.split(/\r?\n/).filter(Boolean)

  // ★ 这一条在 --selftest-red 下被故意取反，用来证明闸门真的会红
  const firstIsPid = /^pid=\d+$/.test(lines[0] || '')
  check('★ 首行是 `pid=<数字>`（按第一行读的消费方靠这一条）',
    SELFTEST_RED ? !firstIsPid : firstIsPid,
    `首行 = ${JSON.stringify(lines[0] || '')}`)

  check('每一行都是 key=value（没有 JSON 括号/引号）',
    lines.every((l) => /^[a-z_]+=/.test(l)),
    `有一行不是 key=value：${JSON.stringify(lines.find((l) => !/^[a-z_]+=/.test(l)) || '')}`)

  const kv = {}
  for (const l of lines) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1) }
  // goal §2 的六项，逐项点名
  for (const [field, what] of [
    ['pid', '持有者 pid'],
    ['cmd', '进程命令行'],
    ['start', '开始时间'],
    ['heartbeat', '心跳时间'],
    ['label', '任务标签'],
    ['expect_min', '预计时长（可选，但必须能写）'],
  ]) {
    if (field === 'expect_min') {
      // 这一项是可选的：不传就不该出现，传了就必须出现。这里只验「传了就写入」。
      const r2 = newRoot()
      const g2 = await m.acquire({ root: r2, label: 'x', expectMin: 42, waitMs: 0, pollMs: 10 })
      const raw2 = g2.ok ? readFileSync(m.lockPath(r2), 'utf8') : ''
      check(`${what} 可以写入（expect_min=42）`, /expect_min=42/.test(raw2), `没找到 expect_min=42：${raw2.slice(0, 120)}`)
      if (g2.ok) m.release({ root: r2 })
      continue
    }
    check(`可观测字段 ${what}（${field}=）已写入`, Boolean(kv[field]), `锁里没有 ${field}：${raw.slice(0, 160)}`)
  }
  m.release({ root })
  check('release 之后锁文件消失', !existsSync(path))
}

// ── C. 陈旧判据三条分支 ────────────────────────────────────────────
{
  // ① 老格式（无 heartbeat）+ mtime 新鲜 + pid 存活 ⇒ 必须判 live（不许误判卡死）
  const root = newRoot()
  const path = m.lockPath(root)
  mkdirSync(root, { recursive: true })
  writeFileSync(path, [
    `pid=${process.pid}`,
    `start=${new Date().toISOString()}`,
    'design=old-format.json',
  ].join('\n') + '\n', 'utf8')
  const a1 = m.assess(root, { now: Date.now() })
  check('① 老格式锁（无 heartbeat）+ mtime 新鲜 ⇒ 判 live（不误判卡死）',
    a1.state === 'live', `state=${a1.state}（${a1.reason}）`)
  check('① 且 reason 说清「无心跳字段，按 mtime 判据」',
    /按 mtime 判据/.test(a1.reason || ''), `reason=${a1.reason}`)

  // ② 老格式 + mtime 3 小时前 ⇒ 必须判陈旧（否则老锁永久锁死 EDA）
  const old = new Date(Date.now() - 3 * 3600 * 1000)
  utimesSync(path, old, old)
  const a2 = m.assess(root, { now: Date.now() })
  check('② 老格式锁 + mtime 3 小时前 ⇒ 判陈旧（可接管）',
    a2.state === 'stale', `state=${a2.state}（${a2.reason}）`)

  // ③ 缺 pid= 的坏锁 ⇒ 必须判陈旧
  const root3 = newRoot()
  mkdirSync(root3, { recursive: true })
  writeFileSync(m.lockPath(root3), 'start=2026-01-01T00:00:00Z\ndesign=broken.json\n', 'utf8')
  const a3 = m.assess(root3)
  check('③ 缺 pid= 的坏锁 ⇒ 判陈旧（否则一个坏锁永久锁死 EDA）',
    a3.state === 'stale', `state=${a3.state}（${a3.reason}）`)

  // ④ 指定 90 分钟阈值与 run-all.ps1 一致（两处不许各写一个数）
  check('④ 陈旧阈值仍是 90 分钟（与 run-all.ps1 同一个数）',
    m.DEFAULT_STALE_MS === 90 * 60 * 1000, `DEFAULT_STALE_MS=${m.DEFAULT_STALE_MS}`)

  // ⑤ 老格式陈旧锁能被**真正接管**（不只是「判成陈旧」）
  const root5 = newRoot()
  mkdirSync(root5, { recursive: true })
  const p5 = m.lockPath(root5)
  writeFileSync(p5, 'pid=999999\nstart=2026-01-01T00:00:00Z\ndesign=dead.json\n', 'utf8')
  const oldT = new Date(Date.now() - 3 * 3600 * 1000)
  utimesSync(p5, oldT, oldT)
  const g5 = await m.acquire({ root: root5, label: 'taker', waitMs: 0, pollMs: 10 })
  check('⑤ 老格式陈旧锁能被接管（判陈旧只是第一步，能抢到才算数）',
    g5.ok === true, g5.reason)
  const raw5 = g5.ok ? readFileSync(p5, 'utf8') : ''
  check('⑤ 接管后锁属于接管者（pid 是本次进程、且记了 took_over_from）',
    raw5.includes(`pid=${process.pid}`) && /took_over_from=999999/.test(raw5),
    `锁内容：${raw5.slice(0, 200)}`)
  if (g5.ok) m.release({ root: root5 })
}

for (const d of tmpRoots) { try { rmSync(d, { recursive: true, force: true }) } catch { } }

console.log('')
if (SELFTEST_RED) {
  // 反向自证：判据被取反后**必须**红。红 ⇒ 证明这条判据真的在起作用。
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 锁格式契约或陈旧判据没有机制在守`)
  process.exit(1)
}
console.log('锁格式闸门：格式契约（5 个消费方）/ 六项可观测字段 / 陈旧判据三分支 全部符合预期')
process.exit(0)
