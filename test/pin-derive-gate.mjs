#!/usr/bin/env node
// pin-derive-gate.mjs —— 「目录里没有引脚表的器件」不许静默逃过引脚检查。
//
// ── 这道闸门守的是什么 ────────────────────────────────────────────
//
// `scripts/audit-design.js` 有一条检查：「引脚号必须在器件真实引脚集合内」。
// 它靠 `designs/_catalog.json` 的 `pins`。而实测（2026-12-08）：
//
//     全部设计里的元件条目          847
//       料号在目录且有 pins         410   ← 48%
//       料号在目录但**无 pins**     437   ← 52%  这条检查从来没跑过，且不报错
//       料号不在目录                  0
//
// 52% 的元件**没有被检查过引脚**，而审计打印的是「静态电气审计通过」。
// 这是仓库自己写在 AGENTS.md 里的禁条：「一个在读不到输入时保持沉默的检查，不是检查。」
//
// 现在有三条出路，闸门逐条钉住：
//   ① 目录里补了 pins               → source='catalog'，检查真跑
//   ② 两脚无源件 / 排针，可确定性推导 → source='derived'，检查真跑，且**必须说明依据**
//   ③ 推导不出（IC）                → 必须报 [UNVERIFIED]，**不许算通过**
//
// ── 为什么必须验「推导正确」而不只是「推导有结果」─────────────────
//
// 推导器写错一个正则，就会给 IC 造出 `{1:1, 2:2}` 这种假引脚表 ——
// 于是「引脚合法性」对一颗 32 脚芯片只放行 1、2 两脚，其余全判错，
// 或者更糟：IC 的引脚本该被查，却被一张 2 脚的假表「查过了」。
// 后者是**假通过**，比不查更危险。
//
// 所以断言分三层：推导结果的**引脚集合**准确、**非无源件一律返回 null**、
// 以及「未知料号必须让审计报 UNVERIFIED 而不是 PASS」。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（模块加载不了）。
// `--selftest-red`：把「未知料号必须报未验证」这条判据取反，期望观察到红。

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const SELFTEST_RED = process.argv.includes('--selftest-red')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, cond, d) => {
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

let derive
let pinsOfText
try {
  const mod = await import(pathToFileURL(join(ROOT, 'scripts', 'pin-derive.js')).href).catch(() => null)
  // pin-derive.js 是 CommonJS，用 createRequire 取
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  derive = req(join(ROOT, 'scripts', 'pin-derive.js'))
} catch (e) {
  console.error(`  环境问题：加载 scripts/pin-derive.js 失败（${e && e.message}）`)
  process.exit(2)
}
if (!derive || typeof derive.derivePins !== 'function') {
  console.error('  环境问题：scripts/pin-derive.js 没有导出 derivePins —— 契约变了')
  process.exit(2)
}

console.log('\n=== 引脚推导 / 未验证 闸门 ===\n')

// ── ① 推导结果的引脚集合必须准确 ─────────────────────────────────
{
  // 两脚无源件：物理上恒为 2 个焊盘。用真实目录里的角色字符串（不是编造的）
  for (const [role, tags, expect] of [
    ['电阻 1k', ['resistor', 'res', '电阻'], 2],
    ['电容 100nF', ['capacitor', 'cap', '电容'], 2],
    ['TVS 二极管 5V', ['tvs', 'esd', 'protection'], 2],
  ]) {
    const r = derive.derivePins({ lcsc: 'X', role, tags })
    check(`★ 两脚无源件「${role}」⇒ ${expect} 脚`,
      r && Object.keys(r.pins).length === expect
      && Object.keys(r.pins).sort().join(',') === '1,2',
      JSON.stringify(r && Object.keys(r.pins)))
    check(`   └ 且说明了推导依据（静默推导 = 静默跳过）`,
      Boolean(r && r.basis && r.basis.length > 8), r && r.basis)
  }

  // 排针：脚数必须从角色里取准，不能默认
  for (const [role, n] of [['排针 8P 2.54mm（社区件）', 8], ['排针 22P 2.54mm', 22], ['header 4P', 4]]) {
    const r = derive.derivePins({ lcsc: 'X', role, tags: ['header'] })
    const got = r ? Object.keys(r.pins).length : 0
    check(`★ 排针「${role}」⇒ ${n} 脚（脚数必须取自角色，不许默认）`, got === n, `got=${got}`)
    if (got === n) {
      check(`   └ 且脚号连续 1..${n}`,
        Object.keys(r.pins).every((k, i) => k === String(i + 1)), Object.keys(r.pins).join(','))
    }
  }

  // ★ 关键：IC 一律返回 null。给 IC 造假引脚表 = 假通过
  for (const [role, tags] of [
    ['ESP32-C3 无线模组', ['mcu', 'wifi']],
    ['LDO 稳压器 3.3V', ['ldo', 'regulator']],
    ['晶振 12MHz', ['crystal']],
    ['MPU6050 六轴', ['imu', 'i2c']],
  ]) {
    check(`★ 非无源件「${role}」必须返回 null（不许猜引脚表）`,
      derive.derivePins({ lcsc: 'X', role, tags }) === null,
      '推导出了引脚表 —— 那会让 32 脚芯片只被查 2 个脚，或让该查的 IC 显示「查过了」')
  }

  check('空条目返回 null（不是崩）', derive.derivePins(null) === null)
}

// ── ② 真实目录：可推导 / 不可推导 的分布必须说清 ─────────────────
{
  const CAT = JSON.parse(readFileSync(join(ROOT, 'designs', '_catalog.json'), 'utf8'))
  const lack = CAT.parts.filter((p) => !p.pins || !Object.keys(p.pins).length)
  const derived = lack.filter((p) => derive.derivePins(p))
  const not = lack.filter((p) => !derive.derivePins(p))
  check(`目录里缺引脚表的器件已从「全部静默」变成「可推导 ${derived.length} / 不可推导 ${not.length}」`,
    derived.length > 0, `可推导 0 个 —— 推导器没生效`)
  // 不可推导的必须是 IC 一类，不能是无源件（那说明正则漏了）
  const badMiss = not.filter((p) => /电阻|电容|排针|TVS/.test(String(p.role || '')))
  check('★ 不可推导的里面没有无源件（有的话说明正则漏了，检查会静默跳过它们）',
    badMiss.length === 0, badMiss.map((p) => `${p.lcsc}:${p.role}`).join('、'))
  console.log(`       （可推导 ${derived.length} 个，不可推导 ${not.length} 个：${not.map((p) => p.role).join('、') || '无'}）`)
}

// ── ③ 端到端：未知料号必须让审计报 [UNVERIFIED]，而不是「通过」──
{
  const tmp = mkdtempSync(join(tmpdir(), 'pinderive-'))
  try {
    const designPath = join(tmp, 'probe.json')
    writeFileSync(designPath, JSON.stringify({
      name: 'probe', friendly: '探针',
      boardWidthMil: 1000, boardHeightMil: 800,
      components: [
        // 这个料号既不在目录、也推导不出 ⇒ 必须未验证
        { des: 'U1', lcsc: 'C_NOT_A_REAL_PART_9999' },
        { des: 'R1', lcsc: 'C11702', value: '1k' },
      ],
      connections: [['R1', '1', '3V3'], ['R1', '2', 'GND'], ['U1', 'VCC', '3V3'], ['U1', 'GND', 'GND']],
    }, null, 2), 'utf8')

    let out = ''
    let code = 0
    try {
      out = execFileSync(process.execPath, [join(ROOT, 'scripts', 'audit-design.js'), designPath], {
        cwd: ROOT, encoding: 'utf8', timeout: 120000,
      })
    } catch (e) {
      out = String((e && e.stdout) || '') + String((e && e.stderr) || '')
      code = (e && e.status) == null ? 2 : e.status
    }

    if (code === 2) {
      bad('审计脚本能跑（否则下面的断言都是在测崩溃）', '退出码 2 = 环境问题')
    } else {
      // ★ 这条在 --selftest-red 下被故意取反
      const reported = /\[UNVERIFIED\]/.test(out)
      check('★ 未知料号必须打出 [UNVERIFIED]（不是沉默，也不是 PASS）',
        SELFTEST_RED ? !reported : reported,
        reported ? '期望没有 UNVERIFIED，但它有了' : '未知料号被静默放过了 —— 正是这道闸门要防的')

      check('★ 且点名了那个料号（不点名就无法照做）',
        out.includes('C_NOT_A_REAL_PART_9999'),
        '输出里没有料号')

      check('★ 且说明了「未验证 ≠ 通过」（读者会把它当通过）',
        /未验证/.test(out) && /不是通过|不能/.test(out),
        '没有明确说这不是通过')

      check('可推导的料号（1k 电阻）不应被报未验证',
        !/\[UNVERIFIED\][^\n]*C11702/.test(out),
        '把可推导的两脚无源件也报了未验证 —— 会刷屏，最后没人看')
    }
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { }
  }
}

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（未验证判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「没有引脚表」的器件会静默逃过引脚检查`)
  process.exit(1)
}
console.log('引脚推导闸门：无源件/排针可确定性推导且说明依据；IC 一律不猜；未知料号报未验证不算通过')
process.exit(0)
