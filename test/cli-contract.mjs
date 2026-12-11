#!/usr/bin/env node
/**
 * pcb-auto · 入口契约测试（typed action 层）
 *
 * 测什么：**入口契约**，不是业务。
 *   1. `pcb list` 的每个操作都带 access 元数据（effect / needsEda / needs / exitCodes / idempotent）
 *   2. `pcb describe <op>` 是**表驱动**的：同一张 OPS 表驱动 list 与 describe
 *   3. 未知操作 / 缺参数 / 路径不对 ⇒ exit 2 + 结构化信封（稳定 error.code）
 *   4. exit 三态互不冒充：1 = 有结论且结论为否，2 = 没能测
 *   5. 版本号只有一个真源（根 package.json），CLI 与 MCP 都读它
 *   6. 这道闸门**自己会红**：故意用大小写不同的操作名、以及 `__proto__` / `constructor`
 *      这类原型链上的名字，都必须退 2 而不是 0。
 *
 * 为什么这些断言值要**硬编码**（不从 core.OPS 推导）：
 * 期望值如果从被测对象推导，`delete OPS.verify` 也照样绿 —— 断言恒真等于没断言。
 * 改契约时必须同时改这里，这才是「对外承诺」。
 *
 * 全程零依赖、零网络、不碰 EDA / build / census（不写盘、不占进程）。
 *
 *   node test/cli-contract.mjs
 *
 * 退出码：0 = 全过；1 = 有断言失败；2 = 环境问题（读不到 package.json / 起不了 node）。
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(join(HERE, '..'))
const NODE = process.execPath
const CLI = join(ROOT, 'cli', 'pcb.mjs')

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[90m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m',
}

// ── 环境问题必须归 2，不能归 1 ────────────────────────────────────────
// 同 AGENTS.md 的三态约定：0 通过 / 1 发现了失败 / 2 环境问题。
// 「读不到 package.json」不是「契约错了」，把它记成 1 会让人去改代码。
function envFail(why) {
  console.log(`  ${C.yellow}CONTRACT=ENVSKIP${C.reset}  ${why}`)
  console.log('  （退出码 2 = 没能测量。不要把它读成「契约失败」，那是 1。）')
  process.exit(2)
}

let pkg
try {
  pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
} catch (e) {
  envFail(`读不到根 package.json：${e && e.message}`)
}
if (typeof pkg.version !== 'string' || !pkg.version) envFail('package.json 没有 version 字段')

let pass = 0
const failures = []
const check = (name, fn) => {
  try {
    const detail = fn()
    pass += 1
    console.log(`  ${C.green}PASS${C.reset}  ${name}${detail ? `  ${C.dim}${detail}${C.reset}` : ''}`)
  } catch (e) {
    failures.push({ name, message: e.message })
    console.log(`  ${C.red}FAIL${C.reset}  ${name}`)
    console.log(`        ${String(e.message).split('\n').join('\n        ')}`)
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

/** 跑一条 CLI，绝不抛；返回 {code, stdout, stderr, json}。 */
const run = (args, opts = {}) => {
  const r = spawnSync(NODE, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: opts.timeout ?? 180_000,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', ...(opts.env ?? {}) },
  })
  if (r.error) envFail(`起不了 node 子进程：${r.error.message}`)
  // 两种输出形状都要能读：`list` / `describe` 是缩进 JSON，退出码信封是单行 JSON。
  // 只取最后一行会把缩进 JSON 读成 null —— 那会让「缺字段」和「解析方式错」长得一样。
  const text = (r.stdout || '').trim()
  const last = text.split('\n').pop() || ''
  let json = null
  for (const cand of [text, last]) {
    if (!cand) continue
    try { json = JSON.parse(cand); break } catch { /* 试下一种 */ }
  }
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json }
}

/** 单行 JSON 输入 → 多行 JSON-RPC 输出。 */
const mcpSession = (messages, env = {}) => {
  const input = messages.map((m) => JSON.stringify(m)).join('\n') + '\n'
  const r = spawnSync(NODE, [join(ROOT, 'mcp', 'server.mjs')], {
    cwd: ROOT, input, encoding: 'utf8', timeout: 120_000, windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', ...env },
  })
  if (r.error) envFail(`起不了 MCP 服务器：${r.error.message}`)
  const lines = (r.stdout || '').split('\n').filter((l) => l.trim())
  return {
    code: r.status,
    stderr: r.stderr || '',
    replies: lines.map((l, i) => {
      try { return JSON.parse(l) } catch { throw new Error(`第 ${i + 1} 行不是合法 JSON：${l.slice(0, 200)}`) }
    }),
  }
}

/** 断言一个 exit 2 的结构化信封。 */
const assertEnvelope = (r, code, label) => {
  const j = r.json
  assert(j, `${label}：stdout 最后一行不是 JSON：${JSON.stringify((r.stdout || '').slice(-300))}`)
  assert(j.ok === false, `${label}：ok 应该是 false，得到 ${JSON.stringify(j.ok)}`)
  assert(j.exitCode === 2, `${label}：exitCode 应该是 2（没能测），得到 ${j.exitCode}`)
  assert(r.code === 2, `${label}：进程退出码应该是 2，得到 ${r.code}`)
  assert(j.error && typeof j.error === 'object', `${label}：缺 error 对象`)
  assert(j.error.code === code, `${label}：error.code 期望 ${code}，得到 ${JSON.stringify(j.error.code)}`)
  assert(typeof j.error.message === 'string' && j.error.message.length > 0, `${label}：error.message 为空`)
  assert(j.error.detail && typeof j.error.detail === 'object', `${label}：error.detail 不是对象`)
  assert(typeof j.nextAction === 'string' && j.nextAction.length > 0, `${label}：缺可执行的 nextAction`)
  assert(typeof j.at === 'string' && !Number.isNaN(Date.parse(j.at)), `${label}：at 不是 ISO 时间：${j.at}`)
  return j
}

// 对外承诺的操作集合。**硬编码**，不从 core.OPS 推导（否则删掉一个操作也是绿的）。
//
// build-board 是 2026-12-07 新增的：`build` 只跑 pipeline3.js，产出的目录
// 没有 3.2mm NPTH 安装孔、也没有 3D 外壳 —— 而 enclosure.mjs 按安装孔规划螺柱，
// 于是拿 build 的产物跑外壳闸门会红在「螺柱 4 个 / 钻孔 0 个」。
// 完整链（流水线 → 安装孔 → 外壳 → 外壳闸门）本来就存在于 scripts/build-board.mjs，
// 只是没暴露成 op，所以主入口给的是半份交付物。
const CONTRACT_OPS = ['idea-to-design', 'charm', 'build', 'build-board', 'fabcheck', 'review', 'place-audit', 'census', 'verify', 'doctor', 'design-lint', 'resolve-parts', 'board-verdict']
const EFFECTS = ['read', 'write', 'spawn']

// ── 1 · 操作目录：typed action 元数据 ────────────────────────────────
console.log(`\n${C.bold}1 · 操作目录（access 元数据）${C.reset}`)

let listCache = null
const list = () => {
  if (!listCache) listCache = run(['list'])
  return listCache
}

check(`pcb list 退出 0 且 ${CONTRACT_OPS.length} 个操作都在`, () => {
  const r = list()
  assert(r.code === 0, `exit ${r.code}\n${r.stderr}`)
  assert(r.json && Array.isArray(r.json.ops), 'stdout 最后一行不是带 ops 数组的 JSON')
  const names = r.json.ops.map((o) => o.name).sort()
  assert(JSON.stringify(names) === JSON.stringify([...CONTRACT_OPS].sort()),
    `操作集合不符：实际 [${names}] 期望 [${[...CONTRACT_OPS].sort()}]`)
  return names.join(' ')
})

check('每个操作都有 effect / needsEda / needs / exitCodes / idempotent', () => {
  const problems = []
  for (const op of list().json.ops) {
    const a = op.access
    if (!a) { problems.push(`${op.name}: 缺 access`); continue }
    if (!EFFECTS.includes(a.effect)) problems.push(`${op.name}: effect=${JSON.stringify(a.effect)} 不在 ${EFFECTS}`)
    if (typeof a.needsEda !== 'boolean') problems.push(`${op.name}: needsEda 不是布尔`)
    if (!Array.isArray(a.needs) || a.needs.length === 0 || !a.needs.every((n) => typeof n === 'string' && n)) {
      problems.push(`${op.name}: needs=${JSON.stringify(a.needs)} 不是非空字符串数组`)
    }
    if (typeof a.idempotent !== 'boolean') problems.push(`${op.name}: idempotent 不是布尔`)
    for (const k of ['0', '1', '2']) {
      if (typeof a.exitCodes?.[k] !== 'string' || !a.exitCodes[k].trim()) {
        problems.push(`${op.name}: exitCodes['${k}'] 缺失或为空`)
      }
    }
    if (typeof op.example !== 'string' || !op.example.includes('cli/pcb.mjs')) {
      problems.push(`${op.name}: 缺可复制的 example（应含 cli/pcb.mjs）`)
    }
    if (!op.inputSchema || op.inputSchema.type !== 'object') problems.push(`${op.name}: 缺 JSON Schema 形状的 inputSchema`)
  }
  assert(problems.length === 0, problems.join('\n'))
  return `${list().json.ops.length} 个操作 × 8 个字段`
})

check('effect / needsEda / needs 与「会不会写盘、要不要 EDA」一致', () => {
  const by = Object.fromEntries(list().json.ops.map((o) => [o.name, o.access]))
  // build 与 build-board 都拉 EDA（后者内部先跑同一条流水线）；
  // idea-to-design 与 charm 写盘（charm 的 push 是可选的 EDA 路径，不是硬依赖）；其余只读。
  assert(by.build.needsEda === true, 'build.needsEda 应该是 true')
  assert(by.build.effect === 'spawn', `build.effect 应该是 spawn，得到 ${by.build.effect}`)
  // build-board 是 build 的超集：它必须先跑流水线（要 EDA），再注入安装孔、出外壳。
  assert(by['build-board'].needsEda === true, 'build-board.needsEda 应该是 true（内部先跑 pipeline3.js）')
  assert(by['build-board'].effect === 'spawn', `build-board.effect 应该是 spawn，得到 ${by['build-board'].effect}`)
  assert(by['idea-to-design'].effect === 'write', `idea-to-design.effect 应该是 write，得到 ${by['idea-to-design'].effect}`)
  // charm 是第二条「写盘」入口：它产出 design.json / 预览 / eda_payload。
  // needsEda 必须是 false —— push 到嘉立创 EDA 是可选路径（--push），不是硬依赖；
  // 把它标成需要 EDA 会让整条离线出图路径被误报成「环境不满足」。
  assert(by.charm.effect === 'write', `charm.effect 应该是 write，得到 ${by.charm.effect}`)
  assert(by.charm.needsEda === false, `charm.needsEda 应该是 false（push 是可选路径），得到 ${by.charm.needsEda}`)
  assert(by.charm.idempotent === false, `charm.idempotent 应该是 false，得到 ${by.charm.idempotent}`)
  for (const n of ['fabcheck', 'review', 'census', 'verify', 'doctor']) {
    assert(by[n].needsEda === false, `${n}.needsEda 应该是 false`)
    assert(by[n].effect === 'read', `${n}.effect 应该是 read，得到 ${by[n].effect}`)
  }
  // 声明了 eda 的必须真的会拉 EDA —— 这个集合是**硬编码**的，
  // 新增一个会拉 EDA 的操作而不改这里，就是没把契约当回事。
  const EDA_OPS = new Set(['build', 'build-board', 'resolve-parts'])
  for (const n of EDA_OPS) {
    assert(by[n].needs.includes('eda'), `${n}.needs 里应该有 eda`)
  }
  for (const n of CONTRACT_OPS) {
    if (!EDA_OPS.has(n)) assert(!by[n].needs.includes('eda'), `${n}.needs 不该有 eda`)
  }
  assert(by.census.needs.includes('python'), 'census.needs 里应该有 python')
  // review 的 Python 是**版本敏感**依赖（>=3.10）：只写 'python' 会把「装了 3.9」读成可用。
  assert(by.review.needs.some((x) => typeof x === 'string' && x.startsWith('python>=')),
    `review.needs 里应该带 Python 版本下界（实得 ${JSON.stringify(by.review.needs)}）`)
  assert(by.verify.needs.includes('pwsh'), 'verify.needs 里应该有 pwsh')
  assert(by.doctor.needs.includes('node'), 'doctor.needs 里应该有 node')
  return 'build=spawn/eda，idea-to-design 与 charm=write，其余 read'
})

// ── 2 · describe（表驱动 + 未知操作）────────────────────────────────
console.log(`\n${C.bold}2 · describe（单个操作的完整契约）${C.reset}`)

check('pcb describe build 退出 0 且 needsEda=true', () => {
  const r = run(['describe', 'build'])
  assert(r.code === 0, `exit ${r.code}\n${r.stderr}`)
  assert(r.json, 'stdout 不是 JSON')
  assert(r.json.name === 'build', `name=${r.json.name}`)
  assert(r.json.access?.needsEda === true, `needsEda=${r.json.access?.needsEda}`)
  assert(r.json.inputSchema?.properties?.design?.type === 'string', 'inputSchema 里没有 design:string')
  assert(Array.isArray(r.json.inputSchema.required) && r.json.inputSchema.required.includes('design'),
    `required 里没有 design：${JSON.stringify(r.json.inputSchema.required)}`)
  assert(typeof r.json.example === 'string' && r.json.example.includes('describe build') === false
    && r.json.example.includes('build'), `example 不像命令：${r.json.example}`)
  return `${r.json.name} effect=${r.json.access.effect} needsEda=${r.json.access.needsEda}`
})

check('pcb describe doctor 退出 0 且无参数', () => {
  const r = run(['describe', 'doctor'])
  assert(r.code === 0, `exit ${r.code}\n${r.stderr}`)
  assert(r.json?.name === 'doctor', `name=${r.json?.name}`)
  assert(Object.keys(r.json.args || {}).length === 0, `doctor 应该没有参数：${JSON.stringify(r.json.args)}`)
  assert(r.json.access?.effect === 'read', `doctor.effect=${r.json.access?.effect}`)
  return 'doctor 无参数 / read'
})

check('pcb describe --human 打出可复制的示例', () => {
  const r = run(['describe', 'fabcheck', '--human'])
  assert(r.code === 0, `exit ${r.code}\n${r.stderr}`)
  assert(r.stdout.includes('示例'), '没有「示例」段')
  assert(r.stdout.includes('node cli/pcb.mjs fabcheck'), `示例里没有可复制命令：${r.stdout.slice(0, 300)}`)
  return '有示例段'
})

check('未知操作 → 退出 2 且 code=UNKNOWN_OP，并列出合法 op', () => {
  const r = run(['describe', 'nope'])
  const j = assertEnvelope(r, 'UNKNOWN_OP', 'describe nope')
  assert(Array.isArray(j.error.detail.available) && j.error.detail.available.length === CONTRACT_OPS.length,
    `available 应该是 ${CONTRACT_OPS.length} 个：${JSON.stringify(j.error.detail.available)}`)
  return `code=${j.error.code} available=${j.error.detail.available.length}`
})

// 【负样本 · 闸门必须能失败】
// 如果 lookup 用了大小写不敏感匹配（或 `OPS[name]` 直接取），`Build` 会被静默当成 `build`
// 并退 0 —— 调用方的拼写错误被修好，而契约（操作名是稳定枚举）就没人遵守了。
check('负样本：大小写不同的 Build 必须退 2，不能退 0', () => {
  const r = run(['describe', 'Build'])
  assert(r.code === 2, `大小写不同的 Build 居然退出 ${r.code}（退 0 = 大小写不敏感匹配，契约破了）`)
  const j = assertEnvelope(r, 'UNKNOWN_OP', 'describe Build')
  return `exit=2 code=${j.error.code}`
})

// 【负样本 · 原型链】
// `OPS['constructor']` / `OPS['toString']` / `OPS['__proto__']` 都能从 Object.prototype
// 上取到一个真值。若用 `if (!OPS[name])` 判断，这三个名字会被当成合法操作并退 0。
check('负样本：__proto__ / constructor / toString 都不是操作（必须 own property 判断）', () => {
  const bad = []
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const r = run(['describe', name])
    if (r.code !== 2) bad.push(`${name} → exit ${r.code}（应 2）`)
    else if (r.json?.error?.code !== 'UNKNOWN_OP') bad.push(`${name} → code ${JSON.stringify(r.json?.error?.code)}（应 UNKNOWN_OP）`)
  }
  assert(bad.length === 0, bad.join('\n'))
  return '4 个原型链名字全部 UNKNOWN_OP'
})

check('describe 缺操作名 / 多给参数 → 退出 2 且 code=BAD_ARGS', () => {
  const a = run(['describe'])
  assertEnvelope(a, 'BAD_ARGS', 'describe（无参数）')
  const b = run(['describe', 'build', 'fabcheck'])
  assertEnvelope(b, 'BAD_ARGS', 'describe（两个操作名）')
  return 'BAD_ARGS ×2'
})

// ── 3 · exit 2 的结构化信封 ────────────────────────────────────────
console.log(`\n${C.bold}3 · exit 2 的结构化信封${C.reset}`)

check('缺参数（pcb fabcheck 无 dir）→ exit 2 BAD_ARGS', () => {
  const j = assertEnvelope(run(['fabcheck']), 'BAD_ARGS', 'fabcheck（无 dir）')
  return `code=${j.error.code} nextAction=${j.nextAction.slice(0, 40)}…`
})

check('目录不存在 → exit 2 MISSING_INPUT', () => {
  const j = assertEnvelope(run(['fabcheck', '__definitely_not_here__']), 'MISSING_INPUT', 'fabcheck 不存在的目录')
  return `code=${j.error.code}`
})

check('给了一个文件 → exit 2 NOT_A_DIR（不是「不可下单」）', () => {
  const j = assertEnvelope(run(['fabcheck', 'package.json']), 'NOT_A_DIR', 'fabcheck package.json')
  return `code=${j.error.code}`
})

check('pcb build 缺 design / pcb idea-to-design 缺 idea → exit 2 BAD_ARGS', () => {
  assertEnvelope(run(['build']), 'BAD_ARGS', 'build（无 design）')
  assertEnvelope(run(['idea-to-design']), 'BAD_ARGS', 'idea-to-design（无 idea）')
  return 'BAD_ARGS ×2'
})

check('未知操作 → exit 2 UNKNOWN_OP', () => {
  const j = assertEnvelope(run(['__nope__']), 'UNKNOWN_OP', 'pcb __nope__')
  return `code=${j.error.code}`
})

check('未知参数 → exit 2 BAD_ARGS，且点名它属于哪个操作', () => {
  const r = run(['fabcheck', 'examples/d1', '--nirvana'])
  const j = assertEnvelope(r, 'BAD_ARGS', 'fabcheck --nirvana')
  assert(Array.isArray(j.error.detail.unknownArgs) && j.error.detail.unknownArgs.includes('--nirvana'),
    `detail.unknownArgs 没点名 --nirvana：${JSON.stringify(j.error.detail.unknownArgs)}`)
  // 旧字段也要保留：已有闸门按它断言「--dry 没被吞成参数值」。
  assert(Array.isArray(j.unknownArgs) && j.unknownArgs.includes('--nirvana'), '顶层 unknownArgs 丢了（旧契约）')
  assert(r.stderr.includes('不认识的参数：--nirvana'), `stderr 没点名：${r.stderr.slice(0, 200)}`)
  return 'detail.unknownArgs + 顶层 unknownArgs 都在'
})

// ── 4 · 三态退出码互不冒充 ─────────────────────────────────────────
console.log(`\n${C.bold}4 · 退出码三态（0 通过 / 1 结论为否 / 2 没能测）${C.reset}`)

check('pcb fabcheck examples/d1 → 退出 1（有结论，不是调用错误）', () => {
  const r = run(['fabcheck', 'examples/d1'])
  assert(r.code === 1, `exit ${r.code}（期望 1）\n${r.stderr.slice(0, 300)}`)
  assert(r.json, 'stdout 不是 JSON')
  assert(r.json.exitCode === 1, `exitCode=${r.json.exitCode}`)
  assert(r.json.orderable === false, `orderable=${r.json.orderable}`)
  assert(r.json.blockerCount === 1, `blockerCount=${r.json.blockerCount}`)
  assert(Array.isArray(r.json.blockerIds) && r.json.blockerIds.includes('gerber.copper.thin'),
    `blockerIds=${JSON.stringify(r.json.blockerIds)}`)
  // 铁律：exit 1 不是调用错误，所以**不能**带 error 信封。
  assert(r.json.error === undefined, `exit 1 的结果不该有 error 信封：${JSON.stringify(r.json.error)}`)
  return 'exit 1 / orderable false / 1 阻断 gerber.copper.thin'
})

// 「无 EDA 的机器」用不存在的 PCB_AUTO_LCEDA 稳定复现（preflight 会直接按 EDA 不可用处理）。
// 这条同时钉住铁律：**ENV_MISSING 是 2，不是 1**；而「有阻塞项」才是 1。
//
// 【为什么不断言「恰好 1 个阻塞项」】第一版就是这么写的，然后在**干净 clone** 上红了：
// 没有 `npm install` 的 clone 里没有 devDependencies（acorn / eslint-scope），
// doctor 会**正确地**多报一条「缺 acorn ⇒ scripts/staticcheck.js 退 2 ⇒ 那道闸门静默关闭」。
// 于是 blockerCount = 2，「恰好 1」把这个**真实且必要**的阻塞项判成了失败。
// 一条「只在装过 node_modules 的机器上通过」的断言，正是本仓库明确反对的那种测试
// （README 的「在一台干净的机器上复算」）。
//
// 所以要钉的是**契约本身**，不是环境快照：
//   1. 退出 1（有阻塞项）而不是 2（没能测）—— 这是铁律；
//   2. blockerCount ≥ 1 且 EDA 在阻塞项里 —— 这才是本用例要证明的东西；
//   3. 顺带要求「非 EDA 的阻塞项必须自带修法」，这样多出来的那条不可能是噪音。
check('pcb doctor（无 EDA）→ 退出 1，且 EDA 在阻塞项里', () => {
  const r = run(['doctor'], { env: { PCB_AUTO_LCEDA: 'C:\\__nope__\\lceda-pro.exe' } })
  assert(r.code === 1, `exit ${r.code}（期望 1 = 有阻塞项）\n${r.stderr.slice(0, 300)}`)
  assert(r.json, 'stdout 不是 JSON')
  assert(r.json.exitCode === 1, `exitCode=${r.json.exitCode}`)
  assert(r.json.ok === false, `ok 应该是 false，得到 ${r.json.ok}`)
  assert(
    Number.isInteger(r.json.blockerCount) && r.json.blockerCount >= 1,
    `blockerCount 期望 ≥1，得到 ${r.json.blockerCount}：${r.json.blockers}`,
  )
  assert(/EDA/.test(r.json.blockers), `阻塞项里没提 EDA：${r.json.blockers}`)
  assert(typeof r.json.nextAction === 'string' && r.json.nextAction, '缺 nextAction（有阻塞项时要给可执行的下一步）')
  // 多出来的阻塞项（例如缺 acorn）也必须是「能读懂并能行动」的：
  // 有说明、且说明里给了做法（跑 npm install / 装 EDA）。不许出现只有一句
  // 「某项不可用」却不告诉你该干什么的阻塞项 —— 那种阻塞项等于把排查成本转给人。
  const checks = Array.isArray(r.json.checks) ? r.json.checks : []
  const blockers = checks.filter((c) => c && c.status === 'blocker')
  assert(blockers.length === r.json.blockerCount,
    `checks 里 status=blocker 的有 ${blockers.length} 条，但 blockerCount=${r.json.blockerCount}`)
  for (const b of blockers) {
    assert(typeof b.message === 'string' && b.message.length > 0, `阻塞项没有说明：${JSON.stringify(b)}`)
    assert(/npm install|安装|装 |EDA|PCB_AUTO_|pwsh|python/i.test(b.message),
      `阻塞项没给做法（不可行动）：${b.message}`)
  }
  return `exit 1 / ${r.json.blockerCount} 阻塞项（含 EDA）/ ${r.json.okCount} 项通过`
})

check('pcb doctor（本机真实环境）→ 0 或 1，绝不能是 2', () => {
  const r = run(['doctor'])
  assert(r.code === 0 || r.code === 1, `exit ${r.code}（2 = 没能测；这条测的是本机自检必须能跑）\n${r.stderr.slice(0, 300)}`)
  assert(r.json && r.json.exitCode === r.code, `exitCode ${r.json?.exitCode} ≠ 进程退出码 ${r.code}`)
  assert(r.json.ok === (r.code === 0), `ok=${r.json.ok} 与退出码 ${r.code} 不一致`)
  return `exit ${r.code} / ${r.json.okCount} 项通过 / ${r.json.warnCount} 提醒 / ${r.json.blockerCount} 阻塞`
})

// ── 5 · 版本单一真源 ───────────────────────────────────────────────
console.log(`\n${C.bold}5 · 版本单一真源（根 package.json）${C.reset}`)

check('pcb --version 打印 package.json 的版本', () => {
  const r = run(['--version'])
  assert(r.code === 0, `exit ${r.code}`)
  assert(r.stdout.trim() === pkg.version, `--version 输出 ${JSON.stringify(r.stdout.trim())} ≠ package.json ${pkg.version}`)
  return pkg.version
})

check('pcb list 里的 version 与 package.json 一致', () => {
  const v = list().json.version
  assert(v === pkg.version, `list.version=${v} ≠ ${pkg.version}`)
  return v
})

check('MCP serverInfo.version 与 package.json 一致（握手）', () => {
  const s = mcpSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '0' } } },
  ])
  const r = s.replies.find((x) => x.id === 1)
  assert(r?.result, `没有 initialize 结果：${JSON.stringify(s.replies).slice(0, 300)}`)
  assert(r.result.serverInfo?.name === 'pcb-auto', `serverInfo.name=${r.result.serverInfo?.name}`)
  assert(r.result.serverInfo.version === pkg.version,
    `MCP 报的版本 ${JSON.stringify(r.result.serverInfo.version)} ≠ package.json ${pkg.version}（硬编码第二份版本号）`)
  return `serverInfo.version=${r.result.serverInfo.version}`
})

check('MCP tools/list 有 7 个工具，annotations 由 access 驱动', () => {
  const s = mcpSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '0' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ])
  const tools = s.replies.find((x) => x.id === 2)?.result?.tools
  assert(Array.isArray(tools), '没有 tools 数组')
  assert(tools.length === CONTRACT_OPS.length, `工具数 ${tools.length} ≠ ${CONTRACT_OPS.length}`)
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  for (const n of CONTRACT_OPS) {
    const t = by[`pcb_${n.replace(/-/g, '_')}`]
    assert(t, `缺工具 pcb_${n.replace(/-/g, '_')}`)
    assert(t.inputSchema?.type === 'object', `${t.name}: inputSchema 不是 object`)
    assert(typeof t.annotations?.readOnlyHint === 'boolean', `${t.name}: 缺 readOnlyHint`)
    assert(typeof t.annotations?.idempotentHint === 'boolean', `${t.name}: 缺 idempotentHint`)
  }
  for (const n of ['pcb_fabcheck', 'pcb_review', 'pcb_census', 'pcb_verify', 'pcb_doctor']) {
    assert(by[n].annotations.readOnlyHint === true, `${n} 应该标只读`)
  }
  assert(by.pcb_build.annotations.readOnlyHint === false, 'pcb_build 不该标只读')
  assert(by.pcb_build.annotations.idempotentHint === false, 'pcb_build 不该标幂等')
  return `${tools.length} 个工具 / 5 个只读 / build 非幂等`
})

check('MCP tools/call 不存在的工具 → JSON-RPC -32602（不是 exit 2 的业务结果）', () => {
  const s = mcpSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '0' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pcb_nope', arguments: {} } },
  ])
  const r = s.replies.find((x) => x.id === 2)
  assert(r?.error, `期望 JSON-RPC error，得到 ${JSON.stringify(r).slice(0, 300)}`)
  assert(r.error.code === -32602, `error.code=${r.error.code}（期望 -32602）`)
  return 'code -32602'
})

check('MCP tools/call pcb_doctor（无 EDA）→ exitCode 1 且 isError=false', () => {
  const s = mcpSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '0' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pcb_doctor', arguments: {} } },
  ], { PCB_AUTO_LCEDA: 'C:\\__nope__\\lceda-pro.exe' })
  const r = s.replies.find((x) => x.id === 2)?.result
  assert(r, '没有 result')
  // 「有阻塞项」是**结论**，不是错误：isError 必须是 false。
  assert(r.isError === false, `isError 应该是 false，得到 ${r.isError}`)
  assert(r.structuredContent?.exitCode === 1, `exitCode=${r.structuredContent?.exitCode}`)
  // 同 CLI 那条：不钉「恰好 1 个」，因为阻塞项数量取决于本机是否装了 devDependencies。
  // 钉的是「有阻塞项、且 EDA 在其中」—— 那才是本用例要证明的契约。
  assert(
    Number.isInteger(r.structuredContent?.blockerCount) && r.structuredContent.blockerCount >= 1,
    `blockerCount=${r.structuredContent?.blockerCount}`,
  )
  assert(/EDA/.test(String(r.structuredContent?.blockers)), `阻塞项里没提 EDA：${r.structuredContent?.blockers}`)
  return `isError=false / exitCode 1 / ${r.structuredContent.blockerCount} 阻塞（含 EDA）`
})

// ── 汇总 ───────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(64))
if (failures.length === 0) {
  console.log(`  ${C.green}CONTRACT=PASS${C.reset}   ${pass} 项全过（0 跳过）`)
  console.log('─'.repeat(64) + '\n')
  process.exit(0)
} else {
  console.log(`  ${C.red}CONTRACT=FAIL${C.reset}   ${pass} 过 / ${failures.length} 失败`)
  for (const f of failures) console.log(`    ✗ ${f.name}`)
  console.log('─'.repeat(64) + '\n')
  process.exit(1)
}
