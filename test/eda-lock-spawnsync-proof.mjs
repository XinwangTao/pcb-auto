/**
 * 证明「用 spawnSync 包心跳 = 心跳永不触发」这个 bug 类别，以及「异步 spawn 修好它」。
 *
 * 事故背景：`eda-lock run` 第一版用 `spawnSync` 跑子命令，同时用 `setInterval` 打心跳。
 * 实测（2026-12-07T22:57:13+08:00，pid=38336，cmd=node scripts\build-board.mjs）：
 * 进程活着，但 heartbeat 连续采样三次纹丝不动。
 *
 * 本脚本把那个事故做成最小复现：同样的定时器 + 两种 spawn 方式，比对 tick 次数。
 * 只在临时目录跑，2 秒一个人，不碰真实锁。
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'spawnsync-proof-'))
const INTERVAL = 100
const CHILD_MS = 1200

function withSpawnSync() {
  let ticks = 0
  const t = setInterval(() => { ticks++ }, INTERVAL)
  spawnSync(process.execPath, ['-e', `setTimeout(()=>{}, ${CHILD_MS})`], { stdio: 'ignore' })
  clearInterval(t)
  return ticks
}

async function withAsyncSpawn() {
  let ticks = 0
  const t = setInterval(() => { ticks++ }, INTERVAL)
  await new Promise((res) => {
    const c = spawn(process.execPath, ['-e', `setTimeout(()=>{}, ${CHILD_MS})`], { stdio: 'ignore' })
    c.on('exit', res)
  })
  clearInterval(t)
  return ticks
}

try {
  const syncTicks = withSpawnSync()
  const asyncTicks = await withAsyncSpawn()

  console.log('\n=== spawnSync 会饿死定时器（心跳 bug 的最小复现）===\n')
  console.log(`  定时器间隔 ${INTERVAL}ms，子进程活 ${CHILD_MS}ms`)
  console.log(`  spawnSync  : tick ${syncTicks} 次`)
  console.log(`  异步 spawn : tick ${asyncTicks} 次`)
  console.log('')

  let bad = 0
  // 判据：spawnSync 期间定时器**完全**不跑（这是 Node 的确定性行为，不是概率）
  if (syncTicks !== 0) {
    console.log(`  FAIL 预期 spawnSync 期间 tick=0，实际 ${syncTicks} —— 这个复现没复现出问题`)
    bad++
  } else {
    console.log('  ok   spawnSync 期间 tick=0（事件循环被整个阻塞）⇒ 心跳永不触发')
  }
  // 异步 spawn 必须让定时器真的跑起来
  const expectAtLeast = Math.floor(CHILD_MS / INTERVAL) - 3 // 留余量给进程启动
  if (asyncTicks < expectAtLeast) {
    console.log(`  FAIL 异步 spawn 期间预期 tick>=${expectAtLeast}，实际 ${asyncTicks}`)
    bad++
  } else {
    console.log(`  ok   异步 spawn 期间 tick=${asyncTicks}（>=${expectAtLeast}）⇒ 心跳能真的推进`)
  }

  console.log('')
  if (bad) {
    console.error('✗ 复现失败 —— 这个证明本身没证明到东西')
    process.exit(1)
  }
  console.log('结论：用 spawnSync 实现「带心跳的安全包装」比不用更危险 —— 它让锁看起来在工作，实际只在启动瞬间是真的。')
  process.exit(0)
} finally {
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* 尽力 */ }
}
