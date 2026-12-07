#!/usr/bin/env node
// eda-lock-singleton-gate.mjs —— **单例**与**并发抢占**：N 个进程同时抢，恰一个成功。
//
// ── 为什么这条必须用真进程，不能用同进程 Promise ─────────────────
//
// 「两个会话同时驱动 EDA」是两个**操作系统进程**在抢一个文件。
// 同一进程里的 `Promise.all([acquire(), acquire()])` 共享同一个事件循环和同一个
// `process.pid`，测出来的是「我的代码里有没有 await 竞态」，**不是**
// 「两个独立进程会不会同时持锁」—— 而后者才是要防的事故。
//
// 所以这里起真子进程（`spawn` 各自的 node），让它们真的并发 `fs.openSync(p,'wx')`。
// `'wx'` 的原子性由内核保证：N 个进程里只有一个能创建成功。
//
// ── 断言 ──────────────────────────────────────────────────────────
//   ① 5 个进程同时抢 ⇒ **恰好 1 个**成功（不是 0，也不是 ≥2）
//   ② 失败的进程给出的原因是「等锁超时」，不是崩溃
//   ③ 抢到的那个写进锁里的 pid 就是它自己的 pid
//   ④ 崩溃接管：把持锁者强杀 ⇒ 另一个进程能接管，且锁里记 `took_over_from=<旧pid>`
//   ⑤ 死 pid 的锁不需要等 90 分钟就能接管（陈旧判据真的在起作用）
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题。
// `--selftest-red`：把「恰好 1 个成功」改成「必须 0 个成功」，期望观察到红；
//   观察到红 ⇒ 自证成功退 0；仍绿 ⇒ 闸门恒真，退 2。

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const SELFTEST_RED = process.argv.includes('--selftest-red')
const LOCK_MOD = join(ROOT, 'core', 'eda-lock.mjs')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, cond, d) => {
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

const tmpRoots = []
const newRoot = () => { const d = mkdtempSync(join(tmpdir(), 'singleton-')); tmpRoots.push(d); return d }

/**
 * 起一个子进程去抢锁。`holdMs` 决定抢到后持多久（0 = 抢到立刻放）。
 * 子进程用 node -e 内联脚本，因为它需要**独立的 pid**。
 */
function spawnAcquirer(root, { label, holdMs = 0, waitMs = 0, crashInsteadOfRelease = false }) {
  const script = `
    const m = await import(${JSON.stringify(pathToFileURL(LOCK_MOD).href)})
    const got = await m.acquire({
      root: ${JSON.stringify(root)},
      label: ${JSON.stringify(label)},
      waitMs: ${waitMs},
      pollMs: 200,
    })
    const lock = m.readLock(${JSON.stringify(root)})
    if (got.ok) {
      // 'holdMs' 只表示「持锁多久」，**不**表示「要不要放锁」。
      // 「持锁后崩溃」是另一个场景，由 crashInsteadOfRelease 显式表达 ——
      // 第一版靠 holdMs>0 去暗示「崩溃」，结果正常释放路径测不到，假红了一条。
      if (${holdMs} > 0) await new Promise((r) => setTimeout(r, ${holdMs}))
      if (!${crashInsteadOfRelease}) m.release({ root: ${JSON.stringify(root)} })
    }
    console.log(JSON.stringify({
      ok: got.ok,
      reason: got.reason || '',
      waitedMs: got.waitedMs ?? null,
      myPid: process.pid,
      lockPid: lock ? lock.pid : null,
      tookOverFrom: lock ? lock.tookOverFrom : null,
      exitedAt: Date.now(),
    }))
  `
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { err += d })
    p.on('close', (code) => {
      let parsed = null
      try { parsed = JSON.parse(out.trim().split('\n').filter(Boolean).pop()) } catch { }
      resolve({ code, parsed, stdout: out, stderr: err })
    })
    p.on('error', (e) => resolve({ code: null, parsed: null, stdout: '', stderr: String(e) }))
  })
}

console.log('\n=== EDA 锁单例 / 并发抢占 ===\n')

if (!existsSync(LOCK_MOD)) {
  console.error('core/eda-lock.mjs 不存在 —— 工作树不完整')
  process.exit(2)
}

// ── ① 5 个进程同时抢：恰好 1 个成功 ────────────────────────────────
let firstWinner = null
{
  const root = newRoot()
  const N = 5
  const results = await Promise.all(
    Array.from({ length: N }, (_, i) => spawnAcquirer(root, { label: `racer-${i}`, holdMs: 1200, waitMs: 0 })),
  )
  const parsed = results.map((r) => r.parsed).filter(Boolean)
  check(`${N} 个抢锁进程都正常退出并给出结果（不许崩）`, parsed.length === N,
    `只有 ${parsed.length}/${N} 个给出了可解析的输出；stderr 示例：${(results.find((r) => !r.parsed) || {}).stderr || ''}`.slice(0, 200))

  const winners = parsed.filter((x) => x.ok)
  // ★ 这条在 --selftest-red 下被故意取反
  const expectOne = SELFTEST_RED ? winners.length === 0 : winners.length === 1
  check('★ 并发抢锁恰有 **1** 个成功（不是 0，也不是 ≥2）', expectOne,
    `成功 ${winners.length} 个 —— ≥2 就是两个会话同时驱动 EDA；0 就是锁坏了没人能用`)

  const losers = parsed.filter((x) => !x.ok)
  check('失败者的原因是「等锁」而不是崩溃', losers.every((x) => /超时|等/.test(x.reason || '')),
    `有失败者给出的 reason 不是等锁超时：${JSON.stringify(losers.map((x) => x.reason).slice(0, 2))}`)

  if (winners.length >= 1) {
    firstWinner = winners[0]
    check('抢到者写进锁里的 pid 就是它自己的 pid（锁确实属于它）',
      winners[0].lockPid === winners[0].myPid,
      `lockPid=${winners[0].lockPid} myPid=${winners[0].myPid}`)
  }
  // 等持锁者到时间自己释放（holdMs=1200，留 800ms 余量）
  await new Promise((r) => setTimeout(r, 2000))
  check('持锁者释放后锁文件消失（失败者自己不会乱删）',
    !existsSync(join(root, '.pipeline.lock')), '锁还在 —— 可能是失败者删了别人的锁')
}

// ── ② 崩溃接管：强杀持锁者 ⇒ 能接管并记 took_over_from ─────────────
{
  const root = newRoot()
  const holder = spawnAcquirer(root, { label: 'holder', holdMs: 60000, waitMs: 0, crashInsteadOfRelease: true })
  // 等它抢到并写出锁
  let locked = false
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100))
    if (existsSync(join(root, '.pipeline.lock'))) { locked = true; break }
  }
  check('持锁者已写出锁（后面两条断言的前提）', locked, '等了 10 秒仍没有锁文件')

  let holderPid = null
  if (locked) {
    const raw = readFileSync(join(root, '.pipeline.lock'), 'utf8')
    const mm = raw.match(/^pid=(\d+)/m)
    holderPid = mm ? Number(mm[1]) : null
  }

  // 强杀（模拟崩溃，不留 finally）
  if (holderPid) {
    try { process.kill(holderPid, 'SIGKILL') } catch { }
    // Windows 上 SIGKILL 会立刻终止；等进程真的消失
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 100))
      try { process.kill(holderPid, 0) } catch { break }
    }
  }
  check('持锁者已被强杀（锁文件故意留着，模拟崩溃现场）',
    holderPid != null && existsSync(join(root, '.pipeline.lock')),
    `holderPid=${holderPid}`)

  // 接管者：waitMs 给 15 秒（远小于 90 分钟）—— 靠陈旧判据，不靠等
  const taker = await spawnAcquirer(root, { label: 'taker', holdMs: 0, waitMs: 15000 })
  check('★ 崩溃后另一个进程能接管（死 pid 的锁不必等 90 分钟）',
    taker.parsed && taker.parsed.ok === true,
    `接管失败：${(taker.parsed && taker.parsed.reason) || taker.stderr.slice(0, 160)}`)
  check('★ 接管留痕：锁里记录了 took_over_from=<旧 pid>',
    Boolean(taker.parsed && taker.parsed.tookOverFrom),
    `tookOverFrom=${taker.parsed && taker.parsed.tookOverFrom}（没有留痕就无法追查「谁接管了谁」）`)
  check('接管记录的就是被强杀的那个 pid',
    Boolean(taker.parsed && taker.parsed.tookOverFrom === holderPid),
    `tookOverFrom=${taker.parsed && taker.parsed.tookOverFrom} holderPid=${holderPid}`)

  try { holder.kill?.('SIGKILL') } catch { }
  try { if (holderPid) process.kill(holderPid, 'SIGKILL') } catch { }
}

// ── ③ 活锁 + 有界等待 ⇒ 明确拒绝（不静默插进去）────────────────────
{
  const root = newRoot()
  const holder = spawnAcquirer(root, { label: 'live-holder', holdMs: 8000, waitMs: 0, crashInsteadOfRelease: true })
  let locked = false
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100))
    if (existsSync(join(root, '.pipeline.lock'))) { locked = true; break }
  }
  check('活锁已建立（第三条断言的前提）', locked)
  const t0 = Date.now()
  const second = await spawnAcquirer(root, { label: 'second', holdMs: 0, waitMs: 2000 })
  const tookMs = Date.now() - t0
  check('★ 活锁存在时，第二个进程**等不到就明确失败**（不静默插进去）',
    second.parsed && second.parsed.ok === false,
    `第二个进程竟然抢到了：${JSON.stringify(second.parsed)}`)
  check('等待有界：2 秒超时后 5 秒内返回（不是挂死）', tookMs < 8000, `用了 ${tookMs}ms`)
  check('失败原因点名了持有者（可据实退让）',
    Boolean(second.parsed && /pid=\d+/.test(second.parsed.reason || '')),
    `reason=${second.parsed && second.parsed.reason}`)
  try { holder.kill?.('SIGKILL') } catch { }
}

for (const d of tmpRoots) { try { rmSync(d, { recursive: true, force: true }) } catch { } }

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（单例判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「两个会话不同时驱动 EDA」在进程层面没有机制在守`)
  process.exit(1)
}
console.log('单例闸门：并发抢占恰一成功 / 崩溃可接管且留痕 / 活锁有界拒绝 全部符合预期')
process.exit(0)
