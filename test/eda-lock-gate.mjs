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

console.log('')
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「两个会话不同时驱动 EDA」这条不变式没有机制在守`)
  process.exit(1)
}
console.log('EDA 互斥闸门：结构 / 行为 / 模块 / 判据一致性 四层全部通过')
process.exit(0)
