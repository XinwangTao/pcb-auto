#!/usr/bin/env node
// remediation-command-gate.mjs —— 印出来的「修法命令」必须真的存在。
//
// ── 这道闸门是被我自己的 bug 逼出来的 ──────────────────────────────
//
// 我在 `scripts/design-lint.js` 与 `scripts/audit-design.js` 的「未验证」提示里写：
//
//     node cli/pcb.mjs resolve-parts <LCSC...>
//
// 而**这个命令当时根本不存在**。实测：
//
//     $ node cli/pcb.mjs resolve-parts C14663
//     {"ok":false,"exitCode":2,"error":{"code":"UNKNOWN_OP"}}
//
// 这比不给提示更糟：读者照着做，拿到「未知操作」，然后合理地怀疑整个工具。
// 本仓库记过同类问题 —— 「指向错的东西」是最难查的错误（审计报 ENOENT 时
// 指向的是临时文件名、而不是「目录不存在」）。
//
// ── 判据 ──────────────────────────────────────────────────────────
//
// ① 扫源码里所有 `node cli/pcb.mjs <op>` 形式的**可复制命令**，
//    每个 `<op>` 必须真的在 `core/ops.mjs` 的 OPS 表里。
// ② 每种「因为某项没验证/缺失而给出的修法」，都要指向一个**可执行**的下一步
//    （不能是「请补上」这种无动作的祈使句）。
// ③ 反向证明：塞一个假命令进去，这条断言必须红（`--selftest-red` 亦可用）。
//
// 退出码：0 通过 / 1 发现不存在的命令 / 2 环境问题。

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

// ── 拿到真实 op 集合（权威源：cli 自己，不读源码正则）─────────────────
let OPS = []
try {
  const out = execFileSync(process.execPath, [join(ROOT, 'cli', 'pcb.mjs'), 'list'], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  })
  const j = JSON.parse(out.replace(/^\uFEFF/, ''))
  OPS = (Array.isArray(j) ? j : j.ops).map((o) => o.name)
} catch (e) {
  console.error(`  环境问题：跑不通 cli/pcb.mjs list（${e && e.message}）`)
  process.exit(2)
}
if (!OPS.length) { console.error('  环境问题：op 列表为空'); process.exit(2) }

console.log(`\n=== 修法命令可达性闸门（${OPS.length} 个操作）===\n`)

/**
 * CLI 里的**维护性子命令**：真实可执行，但**有意**不登记进 `OPS`。
 *
 * 为什么它们不在 OPS 里：`core/ops.mjs` 的 OPS 表是「对外操作契约」，
 * 条数被 `cli-contract` / `plugin-harness` / `smoke` / 文档多处钉住；
 * 而 `eda-lock`（看谁在驱动 EDA、抢/放锁）与 `census publish` 是运维动作，
 * 塞进去会让「操作数」这个数字同时承担两种语义。`cli/pcb.mjs:271` 的注释写明了这一点。
 *
 * ★ 这份名单必须**可验证**：下面会真的执行 `cli/pcb.mjs <名字> --help` 之外的最轻子命令，
 * 确认它不是 UNKNOWN_OP。名单本身不能成为「被扫到就放过」的免罪符。
 */
const MAINTENANCE_SUBCOMMANDS = ['eda-lock']

/**
 * 在源码里找所有 `cli/pcb.mjs <op>` 引用。
 * 只认「后面跟一个裸标识符」的形式 —— 那是可复制命令；
 * `cli/pcb.mjs <操作>` / `cli/pcb.mjs list`（内建）不算。
 */
function scanForCommands(text) {
  const found = new Map()   // op -> [所在文件:行]
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // cli/pcb.mjs 后面跟一个 op 名（允许 ${...} 插值后再跟一个已知 op）
    const re = /cli\/pcb\.mjs[\\/ ]+([A-Za-z][A-Za-z0-9-]*)/g
    let m
    while ((m = re.exec(line))) {
      const op = m[1]
      if (op === 'mjs' || op === 'list' || op === 'describe' || op === 'help') continue   // CLI 内建
      const where = `L${i + 1}`
      if (!found.has(op)) found.set(op, [])
      if (!found.get(op).includes(where)) found.get(op).push(where)
    }
  }
  return found
}

// ── ① 扫「会印给人看」的源码 ──────────────────────────────────────
{
  /*
   * ★ 先验证维护性子命令名单本身：每一条都真的能被 CLI 执行（不是 UNKNOWN_OP）。
   * 不做这一步，MAINTENANCE_SUBCOMMANDS 就成了「写进名单就放过」的免罪符 ——
   * 而免罪符正是本仓库反复禁止的东西。
   */
  for (const sub of MAINTENANCE_SUBCOMMANDS) {
    let out = ''
    let known = false
    try {
      // `eda-lock status` 在任何状态下都退 0（见 AGENTS.md）
      out = execFileSync(process.execPath, [join(ROOT, 'cli', 'pcb.mjs'), sub, 'status'], {
        cwd: ROOT, encoding: 'utf8', timeout: 60000,
      })
      known = true
    } catch (e) {
      out = String((e && e.stdout) || '') + String((e && e.stderr) || '')
      // UNKNOWN_OP 会退 2 并在输出里写明；其它失败（比如 status 自身报错）说明命令是认识的
      known = !/UNKNOWN_OP|未知操作/.test(out)
    }
    check(`维护性子命令 \`${sub}\` 真的可执行（不是凭名单放过）`, known,
      `UNKNOWN_OP —— 名单里写了但 CLI 不认：${out.slice(0, 120)}`)
  }

  const targets = []
  for (const f of readdirSync(join(ROOT, 'scripts'))) {
    if (/\.(js|mjs)$/.test(f)) targets.push(join(ROOT, 'scripts', f))
  }
  for (const f of readdirSync(join(ROOT, 'core'))) {
    if (/\.(js|mjs)$/.test(f)) targets.push(join(ROOT, 'core', f))
  }
  for (const f of readdirSync(join(ROOT, 'cli'))) {
    if (/\.mjs$/.test(f)) targets.push(join(ROOT, 'cli', f))
  }

  check(`扫到要检查的源码（${targets.length} 个文件）`, targets.length > 20, `只有 ${targets.length} 个`)

  const all = new Map()   // op -> ["file:L12", ...]
  for (const p of targets) {
    let txt
    try { txt = readFileSync(p, 'utf8') } catch { continue }
    const found = scanForCommands(txt)
    for (const [op, wheres] of found) {
      if (!all.has(op)) all.set(op, [])
      for (const w of wheres) all.get(op).push(`${p.split(/[\\/]/).pop()}:${w}`)
    }
  }

  const knownOps = new Set([...OPS, ...MAINTENANCE_SUBCOMMANDS])
  const ghost = [...all.entries()].filter(([op]) => !knownOps.has(op))

  /*
   * ★ 核心断言：印出来的每个 `cli/pcb.mjs <op>` 都必须是真操作。
   * 这正是我自己犯的错（resolve-parts 当时不存在）。
   */
  check('★ 源码里印出的每个 `cli/pcb.mjs <op>` 都是真实操作（不是 UNKNOWN_OP）',
    SELFTEST_RED ? ghost.length > 0 : ghost.length === 0,
    ghost.map(([op, where]) => `${op}（${where.join(', ')}）`).join('；'))

  const realOnes = [...all.keys()].filter((op) => knownOps.has(op))
  check(`   └ 并且确实扫到了真实命令（否则上面的断言是空转）`,
    realOnes.length > 0,
    '一个真实命令都没扫到 —— 扫描规则可能失效了')
  console.log(`       （扫到 ${realOnes.length} 种真实命令：${realOnes.sort().join(', ')}）`)
}

// ── ② 未验证/缺失的「修法」必须给出可执行下一步 ─────────────────
{
  // design-lint.js 与 audit-design.js 是给出「未验证」修法的两处
  for (const [file, label] of [
    [join(ROOT, 'scripts', 'design-lint.js'), 'design-lint'],
    [join(ROOT, 'scripts', 'audit-design.js'), 'audit-design'],
    [join(ROOT, 'scripts', 'pin-derive.js'), 'pin-derive'],
  ]) {
    let txt
    try { txt = readFileSync(file, 'utf8') } catch { continue }
    // 提到「未验证」的地方，必须同时给出一个具体动作
    const mentionsUnverified = /UNVERIFIED|未验证|未执行/.test(txt)
    if (!mentionsUnverified) { check(`${label} 里有「未验证」概念可查`, false, '没有 —— 契约变了？'); continue }
    const hasAction = /node cli\/pcb\.mjs \w|resolve-parts|_catalog\.json|--allow-unverified/.test(txt)
    check(`${label} 在说「未验证」时给出了可执行的下一步（不是祈使句）`,
      hasAction, '只说「请补上」而不给命令，读者无法照做')
  }
}

// ── ③ 反向证明：假命令必须被抓到 ──────────────────────────────────
{
  const tmp = mkdtempSync(join(tmpdir(), 'remcmd-'))
  try {
    // 用真实的扫描逻辑去扫一个含假命令的样本
    const fake = 'console.log("跑 node cli/pcb.mjs definitely-not-an-op X 试试")'
    const found = scanForCommands(fake)
    check('★ 扫描逻辑能认出样本里的命令（否则③是空转）',
      found.has('definitely-not-an-op'), `found=${[...found.keys()]}`)
    check('★ 且该命令不在真实操作表里（说明上面的核心断言真的能拦）',
      !OPS.includes('definitely-not-an-op'))
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { }
  }
}

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据取反后仍绿 —— 闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 可能印出了不存在的修法命令`)
  process.exit(1)
}
console.log('修法命令可达性闸门：印出的每个 cli/pcb.mjs <op> 都真实存在；未验证提示都给了可执行下一步')
process.exit(0)
