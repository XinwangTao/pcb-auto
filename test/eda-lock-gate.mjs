#!/usr/bin/env node
// eda-lock-gate.mjs —— 证明「两个会话不会同时驱动 EDA」这条不变式**真的有机制在守**。
//
// ── 为什么需要这道闸门 ────────────────────────────────────────────
//
// 用户的原话：「不要让两个会话同时驱动 EDA」。EDA 专业版是**单客户端**程序，
// 两个进程同时驱动它 → 导出挂死 + EDA 未响应（仓库里记过同类事故：
// 一夜跑出 28 个 lceda-pro 进程把端点打挂）。
//
// 互斥靠仓库根的 `.pipeline.lock`。但一个**语法正确、语义错误**的锁比没有锁更危险 ——
// 它会让人以为有保护。所以这道闸门同时验三层：
//
//   ① **结构层**：run-all.ps1 的锁函数必须仍含四项保护（心跳 / 所有权校验 /
//      原子接管 / 可重入令牌）。这一层防的是「后人把它们删回去」——
//      删掉任何一项都不会报语法错误，而会悄悄恢复成「两个会话同时驱动 EDA」。
//   ② **行为层**：把锁函数**原样抽取**到隔离临时目录跑一遍，验抢锁/放锁/接管/心跳
//      真的按预期工作（`test/eda-lock-runall.ps1`）。
//   ③ **模块层**：`core/eda-lock.mjs` 的自证（互斥 / 所有权 / 接管 / 心跳 / 兼容）。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（缺 pwsh 等）

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, c, d) => (c ? ok(n) : bad(n, d))

/** 跑一个子脚本，返回 {code, out}；把「跑不起来」和「跑出来是红的」分开。 */
function run(cmd, args, timeout = 180000) {
  try {
    const out = execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 })
    return { code: 0, out }
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'EPERM')) return { code: null, out: '', env: e.code }
    const code = e.status == null ? -1 : e.status
    return { code, out: String(e.stdout || '') + String(e.stderr || '') }
  }
}

console.log('\n=== EDA 互斥闸门 ===\n')

// ─────────────────────────────────────────────────────────────────
// ① 结构层：run-all.ps1 必须仍含四项保护
// ─────────────────────────────────────────────────────────────────
const RUNALL = join(ROOT, 'run-all.ps1')
if (!existsSync(RUNALL)) {
  console.error('  run-all.ps1 不存在 —— 工作树不完整')
  process.exit(2)
}
const ps = readFileSync(RUNALL, 'utf8')

// 抽出锁函数区，避免「别处恰好有同名注释」造成假绿
const lockRegionStart = ps.indexOf('$script:LockOwnerPid')
const lockRegionEnd = ps.indexOf('跳过放锁：锁已属于')
const lockRegion = lockRegionStart >= 0 && lockRegionEnd > lockRegionStart
  ? ps.slice(lockRegionStart, lockRegionEnd)
  : ''

check('run-all.ps1 有独立可定位的锁函数区', lockRegion.length > 500, `长度 ${lockRegion.length}`)

// 每一项都写清「删了会怎样」，因为这个失败信息就是给删它的人看的
const PROTECTIONS = [
  {
    name: '① 心跳：抢到锁后会启动心跳',
    needle: /Start-LockHeartbeat/,
    why: '删掉它，锁的 mtime 只写一次，90 分钟陈旧阈值会在长构建跑到一半时把活锁判死并被第二个 run-all 接管 —— 两个进程同时驱动 EDA。',
  },
  {
    /*
     * 这一条与①分开是刻意的：第一版把两者合成一个探针
     * `/LastWriteTime\s*=\s*Get-Date/`，结果反向证明时「把心跳 job 的 touch 删掉」
     * **没有被抓住** —— 因为 `Set-LockHeartbeat` 函数体里也有同样的语句，探针仍然命中。
     * 也就是说闸门亮着绿灯，而真正保命的那段已经被删了。
     * **一个能被别处同名语句满足的断言，等于没有断言。** 所以要精确锚到 job 体里的 `$f`。
     */
    name: '①b 心跳 job 真的会刷新 mtime（不是只定义了函数）',
    needle: /\(Get-Item \$f\)\.LastWriteTime = Get-Date/,
    why: '删掉它，心跳 job 空转：函数被调用、锁的 mtime 却永不更新，活锁照样被判陈旧并接管。',
  },
  {
    name: '② 所有权校验：只删自己的锁',
    needle: /Test-LockIsMine/,
    why: '删掉它，A 崩溃→B 接管→A 的 finally 删掉 B 的锁，第三个进程又能抢到。放锁不校验所有权，锁就只是装饰。',
  },
  {
    name: '③ 原子接管：先 Move-Item 抢占再删',
    needle: /Move-Item[^\n]*\$LockFile[^\n]*\$quar/,
    why: '删掉它（改回「先判后删」），两个等待者可能都判陈旧、都删、都建 ⇒ 两个持有者。',
  },
  {
    name: '④ 可重入令牌：子进程继承 PCB_AUTO_EDA_LOCK_TOKEN',
    needle: /PCB_AUTO_EDA_LOCK_TOKEN/,
    why: '删掉它，run-all 内部调用的 scripts/verify-drc.js 等若去抢锁会与父进程自我死锁。',
  },
  {
    name: '⑤ 锁文件可观测：写 heartbeat= / label= / host=',
    needle: /heartbeat=\$\(Get-Date -Format o\)/,
    why: '删掉它，第二个会话只能靠猜「谁在驱动 EDA」，无法按证据退让。',
  },
]
for (const p of PROTECTIONS) {
  check(p.name, p.needle.test(lockRegion), p.needle.test(lockRegion) ? '' : `锁函数区里找不到。后果：${p.why}`)
}

/*
 * ①c 单独锚到**心跳 job 的体内**，不能在整个锁区里找。
 *
 * 这是反向证明 R1b 教出来的：第一版把 `heartbeat=$now` 的搜索范围设成整个锁函数区，
 * 于是「把 job 里那次字段更新删掉」仍然命中 `Set-LockHeartbeat` 里的同名语句 ——
 * 闸门亮绿灯，而真正维持长构建存活的那段（job 里，每 60s 跑一次）已经被删了。
 *
 * 这与之前那次 `LastWriteTime` 探针被 `Set-LockHeartbeat` 满足是**同一类错误**：
 * 一个能被别处同名语句满足的断言，等于没有断言。断言的作用域必须正好等于它要守的东西。
 *
 * 为什么这条重要（实测事故）：第一版心跳只 touch mtime、不重写 `heartbeat=` 字段，
 * 而 `core/eda-lock.mjs` 的 `assess()` 在存在该字段时**优先用它**判卡死。
 * 于是跑满 15 分钟以上的构建出现两个答案：pwsh 看 mtime 说活着，Node 看字段说卡死。
 * 实测 2026-12-07T22:56+08:00 起的 run-all（pid=36008）持有 5 分钟时
 * `eda-lock status` 报「心跳 320s 前」，而它活得好好的。
 */
const jobStart = lockRegion.indexOf('Start-Job -ScriptBlock')
let jobBody = ''
if (jobStart >= 0) {
  // 取 job 到 Stop-LockHeartbeat 之间的部分（job 内是唯一需要每 60s 跑一次的地方）
  const jobEnd = lockRegion.indexOf('function Stop-LockHeartbeat', jobStart)
  jobBody = lockRegion.slice(jobStart, jobEnd > jobStart ? jobEnd : jobStart + 2000)
}
check('能定位心跳 job 的体内（否则下面两条断言没有可信的作用域）', jobBody.length > 200, `长度 ${jobBody.length}`)
check('①c 心跳 job 体内重写了 heartbeat= 字段（Node 侧按它判卡死）',
  /heartbeat=\$now/.test(jobBody),
  'job 体内找不到 heartbeat=$now。后果：heartbeat 字段停在创建那一刻，跑超过 15 分钟的构建会被 Node 侧判成卡死并接管 —— 两个进程同时驱动 EDA。')
check('①d 心跳 job 体内也刷新了 mtime（旧判据看它）',
  /\(Get-Item \$f\)\.LastWriteTime = Get-Date/.test(jobBody),
  'job 体内找不到 mtime 刷新。后果：只看 mtime 的消费方（fab-census.py 等）会把活锁当死锁。')

// ─────────────────────────────────────────────────────────────────
// ② 行为层：把锁函数抽到隔离目录跑一遍
// ─────────────────────────────────────────────────────────────────
const HARNESS = join(ROOT, 'test', 'eda-lock-runall.ps1')
if (!existsSync(HARNESS)) {
  console.error('  test/eda-lock-runall.ps1 不存在')
  process.exit(2)
}
const pwshProbe = run('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'])
if (pwshProbe.code === null) {
  // 没有 pwsh 是**环境问题**（2），不是「锁坏了」（1）。两者处置相反。
  console.log('  ENVSKIP 找不到 pwsh —— run-all.ps1 依赖 PowerShell 7，本机没装就量不了这一层')
  process.exit(2)
}
const beh = run('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HARNESS])
if (beh.code === null) {
  console.log('  ENVSKIP pwsh 起不来')
  process.exit(2)
}
const behFails = beh.out.split('\n').filter((l) => /^\s+FAIL/.test(l))
check('行为层：锁函数在隔离目录里按预期工作', beh.code === 0,
  beh.code !== 0 ? `harness exit=${beh.code}，${behFails.length} 条断言失败：${(behFails[0] || '').trim()}` : '')
for (const l of behFails.slice(0, 5)) console.log(`         ${l.trim()}`)

// ─────────────────────────────────────────────────────────────────
// ③ 模块层：core/eda-lock.mjs 自证（Node 侧唯一实现）
// ─────────────────────────────────────────────────────────────────
const mod = run(process.execPath, [join(ROOT, 'test', 'eda-lock.test.mjs')])
if (mod.code === null) {
  console.log('  ENVSKIP 跑不了 eda-lock.test.mjs')
  process.exit(2)
}
const modFails = mod.out.split('\n').filter((l) => /^\s+FAIL/.test(l))
check('模块层：core/eda-lock.mjs 自证通过', mod.code === 0,
  mod.code !== 0 ? `exit=${mod.code}，${modFails.length} 条失败` : '')
for (const l of modFails.slice(0, 5)) console.log(`         ${l.trim()}`)

// ─────────────────────────────────────────────────────────────────
// ④ 两个实现的判据不许漂移
// ─────────────────────────────────────────────────────────────────
// 同一个问题有两个答案，是这类基础设施最常见的腐坏方式。
const ew = readFileSync(join(ROOT, 'core', 'eda-lock.mjs'), 'utf8')
check('两处都认「90 分钟」这个既有的陈旧阈值（不各写一个数）',
  /90\s*\*\s*60\s*\*\s*1000/.test(ew) && /AddMinutes\(90\)/.test(lockRegion),
  'core/eda-lock.mjs 的 DEFAULT_STALE_MS 与 run-all.ps1 的 $deadline 必须一致')
check('两处都认 PID 存活作为陈旧判据', /isAlive|process\.kill/.test(ew) && /Get-Process -Id/.test(lockRegion))
check('core/eda-lock.mjs 保持 key=value 兼容（不改成 JSON）',
  !/JSON\.stringify\(payload\)/.test(ew),
  '五个既有消费方按 key=value 逐行解析，改成 JSON 会一次性打断它们')

// ─────────────────────────────────────────────────────────────────
// ⑤ `eda-lock run` 不许用 spawnSync（它会把心跳饿死）
// ─────────────────────────────────────────────────────────────────
/*
 * 实测 bug：`eda-lock run` 第一版用 `spawnSync` 跑子命令 + `setInterval` 打心跳。
 * `spawnSync` 把 Node 事件循环**整个阻塞**，定时器永不触发 ⇒ heartbeat 停在启动那一刻。
 * 证据：2026-12-07T22:57:13+08:00 起的 pid=38336（`cmd=node scripts\build-board.mjs`），
 * 进程活着，连续采样 heartbeat 三次纹丝不动。
 *
 * 后果：任何超过 15 分钟的 run 会被判「心跳停 ⇒ 卡死」并被接管
 * ⇒ **又变成两个进程同时驱动 EDA**。用 spawnSync 实现的「安全包装」比不用更危险。
 */
const CLI = join(ROOT, 'cli', 'pcb.mjs')
const cliSrc = readFileSync(CLI, 'utf8')
const runStart = cliSrc.indexOf("if (action === 'run')")
const runEnd = cliSrc.indexOf("if (action === 'heartbeat')")
const runBody = runStart >= 0 && runEnd > runStart ? cliSrc.slice(runStart, runEnd) : ''
check('能定位 cli/pcb.mjs 的 run 分支', runBody.length > 500, `长度 ${runBody.length}`)
check('⑤ run 分支用异步 spawn（不许 spawnSync —— 它会饿死心跳定时器）',
  /\bspawn\s*\(/.test(runBody) && !/\bspawnSync\s*\(/.test(runBody),
  '在 run 分支里发现了 spawnSync。后果：事件循环被阻塞，setInterval 永不触发，heartbeat 停在启动那一刻；超过 15 分钟的 run 会被判卡死并被接管。改用异步 spawn。')
check('⑤ run 分支真的起了心跳定时器', /setInterval\(/.test(runBody), '找不到 setInterval —— 没有心跳的长任务必然被判陈旧')
check('⑤ run 分支在 finally 里放锁（异常退出也不留死锁）', /finally\s*\{[\s\S]*release\(/.test(runBody), '找不到 finally { release() }')

// 运行时证明这个 bug 类别是真的（tick=0 vs tick>0）
const proof = run(process.execPath, [join(ROOT, 'test', 'eda-lock-spawnsync-proof.mjs')])
if (proof.code === null) {
  console.log('  ENVSKIP 跑不了 spawnSync 复现脚本')
} else {
  const pf = proof.out.split('\n').filter((l) => /^\s+FAIL/.test(l))
  check('⑤ 运行时复现：spawnSync 饿死定时器 / 异步 spawn 不饿死', proof.code === 0,
    proof.code !== 0 ? `${pf.length} 条失败` : '')
}

// ─────────────────────────────────────────────────────────────────
// ②b 行为层：PowerShell 侧公共 helper（给「绕开锁的入口」用的那一份）
// ─────────────────────────────────────────────────────────────────
/*
 * `scripts/eda-lock.ps1` 是给审计里那批「能直接驱动 EDA 但不持锁」的 `.ps1` 入口
 * 用的公共件。它错了，那些入口就会以为自己在锁内、实际没有 —— 比不加锁更危险，
 * 因为它让锁看起来覆盖了那些路径。所以它必须有独立的行为验证。
 */
const PSH = join(ROOT, 'test', 'eda-lock-ps-helper.ps1')
if (!existsSync(PSH)) {
  bad('②b 行为层：PowerShell 公共 helper 的测试存在', 'test/eda-lock-ps-helper.ps1 不存在')
} else {
  const psh = run('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PSH])
  if (psh.code === null) {
    console.log('  ENVSKIP 跑不了 PowerShell helper 测试')
  } else {
    const pf = psh.out.split('\n').filter((l) => /^\s+FAIL/.test(l))
    check('②b 行为层：scripts/eda-lock.ps1 按预期工作（抢锁/可重入/心跳/所有权/拒绝并发）', psh.code === 0,
      psh.code !== 0 ? `exit=${psh.code}，${pf.length} 条断言失败：${(pf[0] || '').trim()}` : '')
    for (const l of pf.slice(0, 5)) console.log(`         ${l.trim()}`)
  }
}

// ─────────────────────────────────────────────────────────────────
// ②c 接线层：那批「绕开锁」的入口真的接上了
// ─────────────────────────────────────────────────────────────────
/*
 * 一个 helper 写得再好，没人用就等于没有。审计（docs/EDA-LOCK-AUDIT.md）点名了
 * 13 个能直接驱动 EDA 而不持锁的入口，其中 `scripts/run.ps1` **最危险**
 * （它能把任意脚本送进 EDA）。
 *
 * 这里只断言「已经接上的那几个，接线还在」。没接上的那些在审计表里明确标着
 * 「未完成」—— 不把它们偷偷算进「已覆盖」，因为那是把没做记成做完了。
 */
const GUARDED = [
  { file: 'scripts/run.ps1', what: '通用 invoke 封装（可送任意代码进 EDA）' },
  { file: 'scripts/eda-parts.mjs', what: '料号查询（缓存未命中就打 CLI）' },
]
for (const g of GUARDED) {
  const p = join(ROOT, g.file)
  if (!existsSync(p)) { bad(`②c ${g.file} 存在`, '文件不见了'); continue }
  const txt = readFileSync(p, 'utf8')
  const wired = /eda-lock/.test(txt) && /(Enter-EdaLock|acquire\()/.test(txt)
  check(`②c ${g.file} 已接锁（${g.what}）`, wired,
    '找不到 eda-lock 接线。后果：这个入口能绕过锁直接驱动 EDA —— 正是用户要求消除的那件事。')
}

// ─────────────────────────────────────────────────────────────────
// ②d 第二份锁实现必须消失（run-overnight.ps1）
// ─────────────────────────────────────────────────────────────────
/*
 * `run-overnight.ps1` 原来有一份**自己的**锁实现（Get-ForeignLockHolder +
 * Try-Acquire-LockQuiet），有两个真洞：
 *   ① 放锁不校验所有权（`if (Test-Path $LockFile) { Remove-Item ... }`）
 *      ⇒ A 崩溃 → B 接管 → A 的 finally 删掉 B 的锁 ⇒ 第三个进程又能抢到；
 *   ② 判旧只看 pid 是否存活，缺 90 分钟 mtime 那条 ⇒ 卡死的锁永远不被接管。
 *
 * 断言两层：结构（旧的本地实现不许回来）+ 接线（必须点源共享实现、走非阻塞入口）。
 * 为什么必须是**非阻塞**入口：run-overnight 的注释写得很对 ——
 * 「本函数绝不排队：它只是顺手做卫生，等锁会把整晚的循环拖死」。
 */
{
  const P2 = join(ROOT, 'run-overnight.ps1')
  if (!existsSync(P2)) {
    bad('②d run-overnight.ps1 存在', '文件不见了')
  } else {
    const ov = readFileSync(P2, 'utf8')
    // 去掉注释再判「还有没有本地实现」—— 注释里会提到旧函数名（说明历史），
    // 那些不该算作「实现还在」。
    const codeOnly = ov.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n')
    check('②d run-overnight 不再定义自己的取锁函数（第二份实现必须消失）',
      !/function\s+(Get-ForeignLockHolder|Try-Acquire-LockQuiet)\b/.test(codeOnly),
      'run-overnight.ps1 里又出现了本地锁函数 —— 两套判据一漂移，「谁持有锁」就有两个答案')
    check('②d run-overnight 点源了共享实现 scripts/eda-lock.ps1',
      /\.\s*\(Join-Path \$PSScriptRoot "scripts\\eda-lock\.ps1"\)/.test(codeOnly),
      '找不到点源语句 —— 它又在自己判锁了')
    check('②d run-overnight 用非阻塞入口（它绝不能排队，否则整晚循环被拖死）',
      /Try-EnterEdaLock/.test(codeOnly) && !/Enter-EdaLock\b(?!.*Try-)/.test(codeOnly.replace(/Try-EnterEdaLock/g, '')),
      '要么没用 Try-EnterEdaLock（可能又变回会等的 Enter-EdaLock ⇒ 卫生清理会把整晚拖住），要么两者混用')
    check('②d run-overnight 放锁走 Exit-EdaLock（带所有权校验）',
      /Exit-EdaLock/.test(codeOnly),
      '找不到 Exit-EdaLock —— 放锁又没有所有权校验了，会把接管者的锁删掉')
  }
}

console.log('')
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「两个会话不同时驱动 EDA」这条不变式没有机制在守`)
  process.exit(1)
}
console.log('EDA 互斥闸门：结构 / 行为 / 模块 / 判据一致性 四层全部通过')
process.exit(0)
