#!/usr/bin/env node
// eda-lock.test.mjs —— 证明 `core/eda-lock.mjs` 的互斥与接管是**真的**，不是写着好看。
//
// ── 这道闸门要防的具体事故 ────────────────────────────────────────
//
// EDA 专业版是单客户端程序：两个进程同时驱动它 → 导出挂死 + EDA 未响应。
// 而 `.pipeline.lock` 的旧 `Release-Lock` 是「Test-Path 就删」，**不校验所有权**：
//
//   A 崩溃 → B 判定陈旧并接管 → A 的 finally 醒来，把 **B 的锁**删掉
//   → 第三个进程立刻抢到 → B 和 C 同时驱动 EDA。
//
// 所以本测试的重点不是「能抢到锁」，而是下面四件坏事都**不会**发生：
//   ① 两个进程同时抢到；
//   ② 别人的锁被自己删掉；
//   ③ 陈旧锁无法接管（一次崩溃就永久锁死）；
//   ④ 心跳停了还判活的（卡死进程霸占 EDA）。
//
// 退出码：0 全部通过 / 1 自证失败（锁行为与预期不符） / 2 环境问题（写不了临时目录）
//
// ── 为什么要临时 root 而不是用仓库根 ──────────────────────────────
// 用仓库根会踩到正在跑的真实流水线（另有一轮 overnight 构建在跑）。
// 每个用例都 `mkdtemp` 一个新的空目录当 root，锁文件落在里面，互不干扰。

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

let fails = 0
const ok = (name) => console.log(`  ok   ${name}`)
const bad = (name, detail) => { console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); fails++ }
/*
 * 条件必须是**已求值**的布尔（或能当布尔的表达式），不能是回调。
 *
 * 守卫的理由（实测踩过）：把断言写成 `check(name, () => {...})` 时，
 * 函数对象本身恒真 ⇒ 断言恒绿，而函数体一行都不执行。
 * 里面哪怕有未定义的变量、哪怕什么都没测，闸门也报通过。
 * 同一个仓库里 smoke.mjs 的 check 接受回调，这个文件不接受——
 * 两种签名混用不会报错，只会静默恒绿。所以这里把「静默」变成「立刻红」。
 */
const check = (name, cond, detail) => {
  if (typeof cond === 'function') {
    bad(name, '传进来的是回调（函数对象恒真）—— 断言会永远通过。请传已求值的条件')
    return
  }
  return cond ? ok(name) : bad(name, detail)
}

let m
try {
  // Windows 上动态 import 绝对路径必须是 file:// URL，否则报 'd:' 协议不支持。
  m = await import(pathToFileURL(join(ROOT, 'core', 'eda-lock.mjs')).href)
} catch (e) {
  console.error(`  环境问题：import core/eda-lock.mjs 失败（${e && e.message}）`)
  process.exit(2)
}

/** 建一个隔离的临时仓库根。 */
function mkRoot() {
  try {
    return mkdtempSync(join(tmpdir(), 'edalock-'))
  } catch (e) {
    console.error(`  环境问题：建不了临时目录（${e && e.code}）`)
    process.exit(2)
  }
}
const cleanup = []
const newRoot = () => { const d = mkRoot(); cleanup.push(d); return d }
process.on('exit', () => { for (const d of cleanup) { try { rmSync(d, { recursive: true, force: true }) } catch { /* 尽力 */ } } })

const writeLockFile = (root, obj) => {
  const lines = Object.entries(obj).map(([k, v]) => `${k}=${v}`)
  writeFileSync(join(root, '.pipeline.lock'), lines.join('\n') + '\n', 'utf8')
}

console.log('\n=== EDA 锁（core/eda-lock.mjs）自证 ===\n')

// ── 1. 空仓库：没有锁 ────────────────────────────────────────────
{
  const root = newRoot()
  const a = m.assess(root)
  check('空目录 → state=none', a.state === 'none', `实际 ${a.state}`)
  check('空目录 → readLock 返回 null', m.readLock(root) === null)
  check('空目录 → status 说「没有人在驱动 EDA」', /没有人在驱动 EDA/.test(m.status(root).text))

// ── 可观测性：goal 要求锁能读出六项，人读摘要里必须逐项出现 ──────────
// 单独立一条的理由：`cmd` 曾经只在文件里、不在摘要里，于是第二个会话
// 只能知道「谁在占着」，不知道「在跑什么」—— 而这两件事的处置完全不同。
/*
 * 六项可观测字段（goal 的硬指标）：pid / 进程命令行 / 开始时间 / 心跳 / 标签 / 预计时长。
 *
 * 单独立一条的理由：`cmd` 曾经只在锁文件与 JSON 里、**不在人读摘要里**，
 * 于是第二个会话只能知道「谁在占着」，不知道「在跑什么」——
 * 而「等它」和「它卡死了」的处置完全不同。
 *
 * ⚠ 这个文件的 check 第二参是**已求值的条件**，不是回调。
 *   第一版写成 check(name, () => {...}) —— 函数对象恒真，断言恒绿，函数体一行没跑。
 *   已给 check 加类型守卫，同类再犯会立刻红。
 */
{
const obsRoot = newRoot()
mkdirSync(obsRoot, { recursive: true })
// 修好后要插入的断言块（不含反引号，避免多层引用被解释掉）
// 关键：eda-lock.test.mjs 的 check 签名的第二参是**已求值的条件**，不是回调。
// 传箭头函数会让它恒真（函数对象 truthy），函数体一行都不执行 —— 断言等于没有。
const LOCK_BODY = [
  'pid=' + process.pid,
  'start=' + new Date(Date.now() - 5 * 60000).toISOString(),
  'design=designs/x.json',
  'host=TESTHOST',
  'label=obs-label',
  'cmd=node scripts/build-board.mjs --design designs/x.json',
  'expect_min=37',
  'heartbeat=' + new Date().toISOString(),
].join(String.fromCharCode(10)) + String.fromCharCode(10)

writeFileSync(join(obsRoot, m.LOCK_NAME), LOCK_BODY)
const obsText = m.status(obsRoot).text
const OBS = [
  ['pid', /pid=\d+/],
  ['进程命令行 cmd', /cmd=node scripts\/build-board\.mjs/],
  ['已持有时长（来自 start）', /已持有 \d+ 分钟/],
  ['任务标签 label', /label=obs-label/],
  ['预计时长 expect_min', /预计 37 分钟/],
  ['心跳（新鲜度结论）', /心跳 \d+s 前|心跳 [\d.]+ 分钟前/],
]
for (const [what, re] of OBS) {
  check('status 摘要含「' + what + '」', re.test(obsText), '摘要里没有 ' + what + '：' + obsText)
}
rmSync(join(obsRoot, m.LOCK_NAME), { force: true })
}

}

// ── 2. 抢锁与放锁（正常路径）────────────────────────────────────
{
  const root = newRoot()
  const r = await m.acquire({ root, label: 'unit-test', design: 'designs/x.json', waitMs: 500, pollMs: 20 })
  check('空仓库 → 抢到锁', r.ok === true, r.reason)
  const l = m.readLock(root)
  check('锁里有 pid=', l && l.pid === process.pid, `pid=${l && l.pid}`)
  check('锁里有 start=（ISO-8601）', l && /^\d{4}-\d{2}-\d{2}T/.test(l.start), l && l.start)
  check('锁里有 label=', l && l.label === 'unit-test')
  check('锁里有 host=', l && l.host && l.host.length > 0)
  check('锁里有 heartbeat=', l && /^\d{4}-\d{2}-\d{2}T/.test(l.heartbeat || ''))
  check('assess → live', m.assess(root).state === 'live')
  const rel = m.release({ root })
  check('自己放锁 → released=true', rel.released === true, rel.reason)
  check('放锁后 → state=none', m.assess(root).state === 'none')
}

// ── 3. 关键：两个并发抢锁，恰一个成功 ────────────────────────────
{
  const root = newRoot()
  const [a, b] = await Promise.all([
    m.acquire({ root, label: 'A', waitMs: 400, pollMs: 15 }),
    m.acquire({ root, label: 'B', waitMs: 400, pollMs: 15 }),
  ])
  const winners = [a, b].filter((r) => r.ok).length
  check('并发抢锁 → 恰好一个成功', winners === 1, `成功 ${winners} 个：A=${a.ok} B=${b.ok}`)
  const loser = a.ok ? b : a
  check('输的那个带 holder 说明（不是静默失败）', !loser.ok && loser.holder != null && /超时/.test(loser.reason), loser.reason)
}

// ── 4. 关键：**不许删别人的锁**（这正是旧实现的事故）──────────────
{
  const root = newRoot()
  // 造一把「别人的」活锁：用一个确实存在的、但不是本进程的 pid
  const otherPid = process.ppid || 1
  writeLockFile(root, {
    pid: otherPid,
    start: new Date().toISOString(),
    design: 'designs/other.json',
    heartbeat: new Date().toISOString(),
  })
  const rel = m.release({ root })
  check('★ 放别人的锁 → 拒绝', rel.released === false, rel.reason)
  check('★ 拒绝时说清了「锁属于谁、我不是谁」', /锁属于 pid=/.test(rel.reason), rel.reason)
  check('★ 别人的锁仍在（没被删）', m.readLock(root) !== null)

  // 反证：如果旧实现那样「Test-Path 就删」，这里锁就没了。
  // 本用例的存在意义就是把这个差异钉死。
  const hb = m.heartbeat({ root })
  check('★ 给别人的锁打心跳 → 拒绝（否则会把别人的锁续命）', hb.updated === false, hb.reason)
}

// ── 5. 陈旧锁可接管：pid 已不存在 ────────────────────────────────
{
  const root = newRoot()
  // 挑一个几乎不可能存在的 pid
  const deadPid = 999999
  writeLockFile(root, {
    pid: deadPid,
    start: new Date().toISOString(),
    design: 'designs/dead.json',
  })
  const a = m.assess(root)
  check('死 pid → 判陈旧', a.state === 'stale', `${a.state}: ${a.reason}`)
  const r = await m.acquire({ root, label: 'taker', waitMs: 500, pollMs: 20 })
  check('★ 死 pid 的锁 → 能接管（否则一次崩溃永久锁死）', r.ok === true, r.reason)
  check('★ 接管记录 took_over_from', r.tookOverFrom === deadPid, `tookOverFrom=${r.tookOverFrom}`)
  const l = m.readLock(root)
  check('★ 接管后锁属于本进程', l && l.pid === process.pid)
}

// ── 6. 陈旧锁可接管：mtime 太老（老格式，无心跳字段）────────────────
{
  const root = newRoot()
  writeLockFile(root, {
    pid: process.ppid || 1, // pid 活着，但锁很老
    start: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    design: 'designs/old.json',
  })
  const lockFile = join(root, '.pipeline.lock')
  const old = new Date(Date.now() - 3 * 3600 * 1000)
  utimesSync(lockFile, old, old)
  const a = m.assess(root)
  check('3 小时前的老锁（无心跳）→ 判陈旧', a.state === 'stale', `${a.state}: ${a.reason}`)
  const r = await m.acquire({ root, label: 'taker2', waitMs: 500, pollMs: 20 })
  check('老锁 → 能接管', r.ok === true, r.reason)
}

// ── 7. 关键：心跳停了 → 判卡死（否则卡死进程永远霸占 EDA）──────────
{
  const root = newRoot()
  // 必须用**活着的** pid，否则会先命中「pid 已不存在」分支，
  // 根本走不到心跳判据 —— 那样这个用例就没测到它声称要测的东西。
  // （本用例第一版就犯了这个错：用 999998 当 pid，断言「理由里点明心跳」失败。）
  const livePid = process.ppid || process.pid
  writeLockFile(root, {
    pid: livePid,
    start: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    design: 'designs/hung.json',
    // 心跳 20 分钟前（> DEFAULT_HUNG_MS 15 分钟）
    heartbeat: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
  })
  /*
   * **还要把 mtime 也做旧**。这是第二个版本才修对的：`assess()` 现在把「mtime 新鲜」
   * 也当作活动证据（纵深防御，防止别的实现只刷 mtime 就被误判卡死）。
   * 而「真的卡死」的定义就是：**没有任何东西在碰这个文件** ⇒ 字段和 mtime 都旧。
   * 只写旧字段、mtime 却是刚才 ⇒ 那是「有人在 touch 它」，本来就该判活的。
   * 测试夹具必须建模它声称要测的那个现实，否则测的是别的东西。
   */
  const lockFile = join(root, '.pipeline.lock')
  const old = new Date(Date.now() - 20 * 60 * 1000)
  utimesSync(lockFile, old, old)

  check('★ 心跳停 20 分钟（pid 仍活着、mtime 也旧）→ 判陈旧', m.assess(root).state === 'stale', m.assess(root).reason)
  check('★ 理由里点明「心跳」而不是笼统的「过期」', /心跳/.test(m.assess(root).reason), m.assess(root).reason)
  // 且真的能接管
  const r = await m.acquire({ root, label: 'taker-hung', waitMs: 500, pollMs: 20 })
  check('★ 卡死（心跳停）的锁 → 能接管', r.ok === true, r.reason)
}

// ── 7b. 纵深防御：heartbeat 字段旧但 mtime 新鲜 → 判活的 ─────────────
{
  const root = newRoot()
  const livePid = process.ppid || process.pid
  writeLockFile(root, {
    pid: livePid,
    start: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    design: 'designs/mtime-fresh.json',
    heartbeat: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
  })
  // 刻意**不动** mtime（就是刚才写的）⇒ 文件正被触碰，是活动证据
  const a = m.assess(root)
  check('★ 字段旧但 mtime 新鲜 → 判活的（纵深防御：别把在跑的构建判死）', a.state === 'live', a.reason)
  check('★ 且理由说明了这是「按活动证据」而非无声放行', /活动证据/.test(a.reason), a.reason)
}

// ── 8. 活锁 + 新鲜心跳 → 必须判 live（不能为了好接管就乱判陈旧）────
{
  const root = newRoot()
  writeLockFile(root, {
    pid: process.ppid || 1,
    start: new Date().toISOString(),
    design: 'designs/live.json',
    heartbeat: new Date().toISOString(),
  })
  const a = m.assess(root)
  check('活 pid + 新鲜心跳 → state=live（不许误判陈旧）', a.state === 'live', `${a.state}: ${a.reason}`)
  // 且抢锁必须失败（在短等待内）
  const t0 = Date.now()
  const r = await m.acquire({ root, label: 'should-fail', waitMs: 200, pollMs: 20 })
  check('★ 活锁存在时抢锁失败（互斥生效）', r.ok === false, r.reason)
  check('★ 失败时给出持有者信息（可观测）', r.holder != null && r.holder.pid != null)
}

// ── 9. 心跳更新只对自己 ─────────────────────────────────────────
{
  const root = newRoot()
  await m.acquire({ root, label: 'hb' })
  const before = m.readLock(root).heartbeat
  await new Promise((r) => setTimeout(r, 30))
  const hb = m.heartbeat({ root })
  check('自己打心跳 → 成功', hb.updated === true, hb.reason)
  const after = m.readLock(root).heartbeat
  check('心跳时间确实前移', after !== before, `${before} → ${after}`)
}

// ── 10. 兼容性：只加键、不改既有键的语义（5 个消费方依赖）──────────
{
  const root = newRoot()
  await m.acquire({ root, label: 'compat', design: 'designs/compat.json' })
  const raw = readFileSync(join(root, '.pipeline.lock'), 'utf8')
  // 旧消费方的解析方式：逐行 IndexOf('=')，取 pid= / start= / design=
  const kv = {}
  for (const line of raw.split(/\r?\n/)) {
    const i = line.indexOf('=')
    if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  check('兼容：第一行是 pid=（run-overnight 读 TotalCount 1）', raw.split(/\r?\n/)[0].startsWith('pid='), raw.split(/\r?\n/)[0])
  check('兼容：有 start=（fab-census.py 解析）', typeof kv.start === 'string' && kv.start.length > 0)
  check('兼容：start 能被 Python fromisoformat 解析的形态', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.\d]*[+-]\d{2}:\d{2}$/.test(kv.start), kv.start)
  check('兼容：有 design=（ops.mjs / verify-delivery 读）', kv.design === 'designs/compat.json')
  check('兼容：仍是 key=value 多行文本（不是 JSON）', !raw.trim().startsWith('{'))
}

// ── 11. 真实仓库：status 是只读的，绝不改锁 ────────────────────────
{
  const before = m.readLock(ROOT)
  const s1 = m.status(ROOT)
  const s2 = m.status(ROOT)
  const after = m.readLock(ROOT)
  check('对真实仓库 status 不崩（可能正有人跑）', s1 && typeof s1.text === 'string' && s1.text.length > 0)
  check('status 是只读的：锁内容没被改', JSON.stringify(before && before.raw) === JSON.stringify(after && after.raw))
  check('两次 status 结论一致（无随机性）', s1.state === s2.state)
}

// ── 12. 可重入令牌：抢到锁必须广播，放锁必须撤掉 ──────────────────
{
  const root = newRoot()
  delete process.env[m.TOKEN_ENV]
  const r = await m.acquire({ root, label: 'token' })
  check('抢到锁 → 设置可重入令牌（子孙进程靠它避免自我死锁）',
    process.env[m.TOKEN_ENV] === String(process.pid),
    `${m.TOKEN_ENV}=${process.env[m.TOKEN_ENV]}（期望 ${process.pid}）`)
  const rel = m.release({ root })
  check('放锁 → 撤掉令牌（否则子进程会以为祖父还持锁而跳过抢锁）',
    process.env[m.TOKEN_ENV] === undefined,
    `${m.TOKEN_ENV}=${process.env[m.TOKEN_ENV]}`)
  check('放锁真的成功', rel.released === true, rel.reason)
}

console.log('')
if (fails) {
  console.error(`✗ 自证失败 ${fails} 项 —— 这把锁保证不了「两个会话不同时驱动 EDA」`)
  process.exit(1)
}
console.log('EDA 锁自证：全部符合预期（互斥 / 所有权 / 接管 / 心跳 / 兼容 五类都验过）')
process.exit(0)
