#!/usr/bin/env node
/**
 * pcb-auto · `charm` 闸门（一张角色图 → PCB 挂件的入口契约）
 *
 * 测什么：**入口契约 + 一处会静默腐化的镜像表**，不测几何算法、不测那家第三方技能。
 *   1. `pcb list` 里有 `charm`；`describe charm` 的 access 五字段齐、值对
 *      （needsEda=false / effect=write / idempotent=false / needs 含 uv / exitCodes 恰 0·1·2）。
 *   2. 参数表：`image` 是**唯一** required；键名全是 kebab-case（`gold-dense` 不是 `goldDense`）。
 *   3. CLI 真的接受 kebab 并把它透传成计划里的命令：`--gold-dense 0.65` / `--line-mode skeleton`；
 *      同时钉住「干跑不落盘」（计划里那个 `out/charm-*` 目录不许被创建）。
 *   4. **显式路径不许静默回退**：`PCB_CHARM_DIR` 指向一个存在但不是技能目录的路径时，
 *      即使 vendor 里有一份好副本，也必须退 2 + ENV_MISSING。因为「静默忽略你明确说的那句话、
 *      然后看起来一切正常」正是本仓库最反对的一类宽容（参见 `--dry` 被吞进 `allowPartial` 那次）。
 *   5. 缺输入 → exit 2 + MISSING_INPUT（**不是** exit 1：这道操作没有「结论为否」这回事）。
 *   6. **错误码镜像漂移守卫**：`core/charm.mjs` 为避开循环依赖自己抄了一份 `LOCAL_CODES`，
 *      真源是 `core/ops.mjs` 的 `ERROR_CODES`。抄的那份漂开时，CLI / MCP 按 code 分支会失灵，
 *      而且**不会有人发现**（没有任何程序会因此报错）。所以要求 LOCAL_CODES 的键 ⊆ ERROR_CODES 的键。
 *      「判据自己会红」由 `subsetViolations()` 的**纯函数单测**承担，与真实数据、与整道闸门
 *      是否 FAIL 都无关 —— 这样真发生漂移时，红的是漂移那条，且它会点名是哪个码、哪个方向。
 *   7. **外部命令依赖回归守卫**：`core/charm.mjs` 里不许再出现 `cmd: 'python'` / `cmd: 'zip'`
 *      （空钢网层补包正在改成纯 Node）。命中即 FAIL 并打印行号。
 *   8. `--e2e`（可选）：真跑一次完整流水线（约 60–120 秒），断言 exit 0 + Gerber.zip + 可下单。
 *      **默认绝不跑**：这道闸门进 `npm test`，不能每次改一行文档就占两分钟机器。
 *
 * 为什么断言值硬编码（不从 core.OPS 推导）：
 *   期望值从被测对象推导的话，`delete OPS.charm` 也照样绿 —— 断言恒真等于没断言。
 *   改契约时必须同时改这里，这才是「对外承诺」。
 *
 * 退出码（与仓库其它闸门一致）：
 *   0 = 全过；1 = 发现了失败；2 = 没能测（缺 node / 读不到源码 / `--e2e` 时缺 uv 或技能目录）。
 *
 *   node test/charm-gate.mjs          # 契约 + 干跑 + 漂移守卫，零网络、不写盘
 *   node test/charm-gate.mjs --e2e    # 另跑一次真实构建
 *
 * 零依赖、零网络；默认路径**不需要** uv、也**不需要**技能目录（缺的时候按 2 而不是 1）。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(join(HERE, '..'))
const NODE = process.execPath
const CLI = join(ROOT, 'cli', 'pcb.mjs')

const WANT_E2E = process.argv.slice(2).includes('--e2e')
const E2E_OUT = join(ROOT, '_tmp', 'charm-gate-e2e')

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[90m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m',
}

// ── 环境问题必须归 2，不能归 1 ────────────────────────────────────────
// 「起不了 node」「读不到源码」不是「契约坏了」。记成 1 会让读者去改代码。
function envFail(why) {
  console.log(`  ${C.yellow}CHARM=ENVSKIP${C.reset}  ${why}`)
  console.log('  （退出码 2 = 没能测量。不要把它读成「契约失败」，那是 1。）')
  process.exit(2)
}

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

/** 跑一条 CLI，绝不抛；返回 {code, stdout, stderr, json}（json 取最后一行）。 */
const run = (args, opts = {}) => {
  const r = spawnSync(NODE, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: opts.timeout ?? 180_000,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', ...(opts.env ?? {}) },
  })
  if (r.error) envFail(`起不了 node 子进程：${r.error.message}`)
  // `list` / `describe` 是缩进 JSON，结果信封是单行 JSON：两种都要能读。
  const text = (r.stdout || '').trim()
  const last = text.split('\n').pop() || ''
  let json = null
  for (const cand of [text, last]) {
    if (!cand) continue
    try { json = JSON.parse(cand); break } catch { /* 试下一种 */ }
  }
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json }
}

/**
 * 默认路径下要**清掉** `PCB_CHARM_DIR`：这台机器上它可能被用户设成真技能目录，
 * 那样测出来的就不是「默认发现路径」，而是别人的环境。空串是 falsy，
 * `discoverSkill` 会当成「没设」—— 这是刻意的：断言要测代码，不测环境。
 */
const CLEAN_ENV = { PCB_CHARM_DIR: '' }

/** `out/` 下的挂件产物目录。`out/` 不存在（全新 clone）时返回 []，不是炸掉。 */
const charmDirs = () => {
  try { return readdirSync(join(ROOT, 'out')).filter((n) => /^charm-/.test(n)).sort() }
  catch { return [] }
}

/** 与 `core/charm.mjs` 的 `looksLikeSkillDir` 同一判据（两个文件同时在场才算装对）。 */
const looksLikeSkillDir = (dir) => existsSync(join(dir, 'scripts', 'pcb_charm.py'))
  && existsSync(join(dir, 'pyproject.toml'))

const readSource = (rel) => {
  try { return readFileSync(join(ROOT, rel), 'utf8') }
  catch (e) { envFail(`读不到 ${rel}：${e && e.message}`) }
}

// ── 1 · 契约表 ─────────────────────────────────────────────────────
console.log(`\n${C.bold}1 · 契约表（list / describe 的 access 元数据）${C.reset}`)

let listCache = null
const list = () => {
  if (!listCache) listCache = run(['list'], { env: CLEAN_ENV })
  return listCache
}

check('pcb list 退出 0，且操作集合里有 charm', () => {
  const r = list()
  assert(r.code === 0, `exit ${r.code}\n${r.stderr.slice(0, 300)}`)
  assert(r.json && Array.isArray(r.json.ops), 'stdout 最后一行不是带 ops 数组的 JSON')
  const names = r.json.ops.map((o) => o.name)
  assert(names.includes('charm'), `list 里没有 charm：${names.join(',')}`)
  return `${names.length} 个操作，含 charm`
})

check('describe charm 的 access 五字段齐全且值正确', () => {
  const r = run(['describe', 'charm'], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}\n${r.stderr.slice(0, 300)}`)
  const j = r.json
  assert(j && j.name === 'charm', `name=${JSON.stringify(j && j.name)}`)
  const a = j.access
  assert(a && typeof a === 'object', '缺 access')
  // 值硬编码：这不是「从被测对象推导」，这是对外承诺。
  assert(a.effect === 'write', `effect 应该是 write，得到 ${JSON.stringify(a.effect)}`)
  assert(a.needsEda === false, `needsEda 应该是 false（push 是可选路径，不是硬依赖），得到 ${JSON.stringify(a.needsEda)}`)
  assert(a.idempotent === false, `idempotent 应该是 false，得到 ${JSON.stringify(a.idempotent)}`)
  assert(Array.isArray(a.needs) && a.needs.includes('uv'), `needs 里必须有 uv：${JSON.stringify(a.needs)}`)
  assert(a.needs.includes('node'), `needs 里必须有 node：${JSON.stringify(a.needs)}`)
  assert(a.needs.includes('eda') === false, `needs 里不该有 eda（会拉 EDA 是可选 --push）：${JSON.stringify(a.needs)}`)
  const codes = Object.keys(a.exitCodes || {}).sort()
  assert(JSON.stringify(codes) === JSON.stringify(['0', '1', '2']),
    `exitCodes 必须恰有 0/1/2，得到 ${JSON.stringify(codes)}`)
  for (const k of codes) {
    assert(typeof a.exitCodes[k] === 'string' && a.exitCodes[k].trim().length > 0,
      `exitCodes['${k}'] 为空 —— 三态必须各有一句人读得懂的话`)
  }
  return 'effect=write needsEda=false idempotent=false needs=node,uv exitCodes=0/1/2'
})

// ── 2 · 参数表 ─────────────────────────────────────────────────────
console.log(`\n${C.bold}2 · 参数表（必填项与键名风格）${C.reset}`)

check('image 是唯一 required 参数', () => {
  const r = run(['describe', 'charm'], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}`)
  const req = r.json?.inputSchema?.required
  assert(Array.isArray(req), `inputSchema.required 不是数组：${JSON.stringify(req)}`)
  assert(JSON.stringify(req) === JSON.stringify(['image']), `required 必须恰是 ["image"]，得到 ${JSON.stringify(req)}`)
  assert(r.json.inputSchema.properties?.image?.type === 'string', 'inputSchema 里 image 不是 string')
  return 'required = ["image"]'
})

check('参数键名是 kebab-case（且没有 camelCase 镜像）', () => {
  const r = run(['describe', 'charm'], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}`)
  const keys = Object.keys(r.json?.args || {})
  for (const k of ['image', 'gold-dense', 'line-mode', 'back-image', 'dry-run', 'charm-dir', 'cli-path', 'no-skin-silk',
    'preprocess', 'tab-xy']) {
    assert(keys.includes(k), `参数表里缺 --${k}：${keys.join(',')}`)
  }
  // CLI 的 parseArgs 用参数键名逐字查表，所以名字一旦写成 camelCase，
  // 用户敲 `--gold-dense` 会变成「不认识的参数」退 2（或者更糟：被当成位置参数）。
  const bad = keys.filter((k) => /[A-Z]/.test(k))
  assert(bad.length === 0, `参数键名里出现了 camelCase：${bad.join(',')}（应全为 kebab-case）`)
  for (const k of ['goldDense', 'lineMode', 'backImage', 'dryRun', 'charmDir', 'tabXy']) {
    assert(!keys.includes(k), `参数表里出现了 camelCase 镜像键 ${k}（同一个参数两种名字 = 两种行为）`)
  }
  // `preprocess` 全小写，没有「camelCase 版本」这种东西（上面那条 [A-Z] 全量扫描已经涵盖
  // `preProcess` 之类的变形）。真正有镜像风险的是 `tab-xy` → `tabXy`，上面已显式点名。
  // 为什么两个方向都写：只声明 `tabXy` 而漏掉 `tab-xy` 时，用户敲 `--tab-xy` 会变成
  // 「不认识的参数」退 2；两个名字并存时同一个参数有两种行为。两种都是静默腐化。
  return `${keys.length} 个参数，全 kebab-case`
})

// ── 3 · CLI 真的接受 kebab，且干跑不落盘 ────────────────────────────
console.log(`\n${C.bold}3 · 干跑（--dry-run：零写盘、零子进程）${C.reset}`)

check('pcb charm <图> --dry-run → exit 0，计划含 --gold-dense 0.65', () => {
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run'], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}\n${r.stderr.slice(0, 500)}`)
  const j = r.json
  assert(j && j.ok === true && j.exitCode === 0, `信封不对：ok=${j && j.ok} exitCode=${j && j.exitCode}`)
  assert(j.plan && typeof j.plan === 'object', '干跑必须返回 plan（不是运行结果）')
  assert(Array.isArray(j.plan.commands) && j.plan.commands.length >= 4,
    `plan.commands 至少要有 4 条（sync/design/export/gerber/fabcheck），得到 ${JSON.stringify(j.plan.commands)}`)
  const all = j.plan.commands.join('\n')
  // 默认 0.65 是文档里写明的默认值；这条把「默认值被改了」变成一次红灯，
  // 而不是等某天有人拿 `--gold-dense` 的旧笔记复算时才发现。
  assert(all.includes('--gold-dense 0.65'), `计划里没有 --gold-dense 0.65：\n${all.slice(0, 800)}`)
  assert(all.includes('pcb_charm.py design'), '计划里没有 design 阶段')
  assert(all.includes('export_eda.py'), '计划里没有 export 阶段')
  assert(/pcb\.mjs\s+fabcheck/.test(all), '计划里没有 fabcheck 阶段（可下单判定的唯一权威）')
  return `${j.plan.commands.length} 条命令，含 --gold-dense 0.65`
})

/*
 * `--no-skin-silk` 是「开关型」参数：它只会**追加**一个上游开关，默认必须不出现。
 * 两个方向都断言，是因为只测「开了会出现」的话，一个恒真追加（无条件 push）也能绿 ——
 * 而那种 bug 会让默认路线悄悄改掉，用户看到的白油肚子突然没了。
 */
check('--no-skin-silk 只在显式给时才进计划（默认真不出现）', () => {
  const off = run(['charm', 'test/fixtures/charm-face.png', '--dry-run'], { env: CLEAN_ENV })
  assert(off.code === 0, `默认干跑 exit ${off.code}`)
  const offAll = off.json.plan.commands.join('\n')
  assert(!offAll.includes('--no-skin-silk'), '没给 --no-skin-silk 时计划里却出现了它（默认被改了）')

  const on = run(['charm', 'test/fixtures/charm-face.png', '--dry-run', '--no-skin-silk'], { env: CLEAN_ENV })
  assert(on.code === 0, `带 --no-skin-silk 干跑 exit ${on.code}\n${on.stderr.slice(0, 400)}`)
  const designCmd = on.json.plan.commands.find((c) => c.includes('pcb_charm.py design'))
  assert(designCmd, '计划里找不到 design 命令')
  assert(designCmd.includes('--no-skin-silk'), `design 命令没带 --no-skin-silk：${designCmd}`)
  return '默认不带、显式带'
})

check('kebab 参数的值真的透传进计划（--line-mode skeleton --gold-dense 0.8）', () => {
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run', '--line-mode', 'skeleton', '--gold-dense', '0.8'],
    { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}\n${r.stderr.slice(0, 500)}`)
  const all = (r.json?.plan?.commands || []).join('\n')
  // 只「接受」不够：参数被解析成 kebab key 之后必须真的进了上游命令，
  // 否则 `--line-mode` 会变成一个被接受但什么也不做的开关。
  assert(all.includes('--line-mode skeleton'), `--line-mode 没进计划：\n${all.slice(0, 800)}`)
  assert(all.includes('--gold-dense 0.8'), `--gold-dense 0.8 没进计划：\n${all.slice(0, 800)}`)
  return '--line-mode skeleton / --gold-dense 0.8 均在计划里'
})

check('干跑真的不落盘：out/ 下没有新建 charm-* 目录', () => {
  const before = charmDirs()
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run'], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}`)
  const after = charmDirs()
  assert(JSON.stringify(before) === JSON.stringify(after),
    `干跑新建了产物目录：${JSON.stringify(before)} → ${JSON.stringify(after)}`)
  const planned = r.json?.plan?.out
  assert(typeof planned === 'string' && planned, 'plan.out 缺失')
  assert(!existsSync(planned), `干跑把计划输出目录真的创建了：${planned}`)
  return `out/ 仍是 ${after.length} 个 charm-* 目录，计划目录未创建`
})

// ── 3b · 预处理与挂孔（--preprocess / --tab-xy）──────────────────────
console.log(`\n${C.bold}3b · 预处理与挂孔（--preprocess / --tab-xy）${C.reset}`)

/*
 * 这两条参数各有一次「静默腐化」的机会，所以每条都**双向**断言：
 *   · `--preprocess` 默认开、`--preprocess=false` 关：只测「开了会出现」的话，
 *     一个无条件追加 preprocess.py 的 bug 也能绿 —— 而那种 bug 会让 `--preprocess=false`
 *     这个逃逸口变成摆设，误裁时用户没有任何退路。
 *   · `--tab-xy` 不许与独立的 `--tab` 开关并存：只测「给了 tab-xy 就出现」的话，
 *     一个同时传两者的实现也能绿 —— 而上游会静默忽略其中一个（挂孔还是猜的）。
 *     所以另一向也钉：`--tab left` 必须照旧透传，默认则一个 `--tab*` 参数都不该出现。
 */
const dryPlan = (extra) => {
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run', ...extra], { env: CLEAN_ENV })
  assert(r.code === 0, `exit ${r.code}\n${r.stderr.slice(0, 400)}`)
  const cmds = r.json?.plan?.commands
  assert(Array.isArray(cmds) && cmds.length > 0, `plan.commands 缺失或为空：${r.stdout.slice(0, 400)}`)
  return {
    all: cmds.join('\n'),
    design: cmds.find((c) => c.includes('pcb_charm.py design')) || '',
  }
}

check('默认干跑：计划里有 preprocess.py，且 design 用的是 preprocessed.png', () => {
  const p = dryPlan([])
  assert(p.all.includes('preprocess.py'), `默认计划里没有 preprocess.py：\n${p.all.slice(0, 800)}`)
  assert(p.design, '计划里找不到 design 命令')
  assert(p.design.includes('preprocessed.png'),
    `默认 design 没有用 preprocessed.png（预处理白跑了）：${p.design}`)
  return 'preprocess.py + preprocessed.png 都在默认计划里'
})

check('--preprocess=false：计划里没有 preprocess.py（双向钉住逃逸口）', () => {
  const p = dryPlan(['--preprocess=false'])
  assert(!p.all.includes('preprocess.py'),
    `--preprocess=false 时计划里仍有 preprocess.py（开关没生效，误裁时无退路）：\n${p.all.slice(0, 800)}`)
  assert(p.design, '计划里找不到 design 命令')
  assert(!p.design.includes('preprocessed.png'),
    `--preprocess=false 时 design 仍指着 preprocessed.png：${p.design}`)
  return '关闭后 preprocess.py / preprocessed.png 均不出现'
})

check('--tab-xy 32.9,7：design 含 --tab-xy 32.9,7，且不含 --tab auto', () => {
  const p = dryPlan(['--tab-xy', '32.9,7'])
  assert(p.design, '计划里找不到 design 命令')
  // 值与空格都必须原样透传：上游按 "x,y" 解析，被格式化成 "32.9, 7" 或 32.90 都可能被拒。
  assert(p.design.includes('--tab-xy 32.9,7'),
    `design 没有透传 --tab-xy 32.9,7：${p.design}`)
  // `--tab-xy` 里含 `--tab` 这个子串，所以不能用 includes('--tab')；按「独立 flag 边界」判。
  assert(!/(^|\s)--tab(\s|=|$)/.test(p.design),
    `给了 --tab-xy 却还传了独立的 --tab 开关（与 tab-xy 语义冲突）：${p.design}`)
  return '--tab-xy 32.9,7 原样透传，无 --tab 开关'
})

check('不给 --tab-xy / --tab 时 design 不传任何独立 --tab 开关（默认路线没被改掉）', () => {
  const p = dryPlan([])
  assert(p.design, '计划里找不到 design 命令')
  // 这里原本按 brief 写成「必须含 --tab auto」。实测（2026-12-12，peer 实现确认）：默认
  // **不传** `--tab` —— 上游 auto 本来就是默认，多传一个默认值会把「用户没提挂孔」
  // 伪装成「用户选了 auto」。所以这里钉的是更强的反向判据：默认既没有 `--tab` 开关
  // 也没有 `--tab-xy`，即「用户没提挂孔 ⇒ 命令里就不该出现挂孔参数」。
  assert(!/(^|\s)--tab(\s|=|$)/.test(p.design),
    `默认 design 传了独立 --tab 开关（默认路线被改了）：${p.design}`)
  assert(!p.design.includes('--tab-xy'),
    `没给 --tab-xy 时 design 却出现了它：${p.design}`)
  return '默认不含 --tab* 任何挂孔参数'
})

check('--tab left 仍原样透传（别为了 tab-xy 把 tab 整体关掉）', () => {
  const p = dryPlan(['--tab', 'left'])
  assert(p.design, '计划里找不到 design 命令')
  assert(/--tab\s+left(?!\S)/.test(p.design), `--tab left 没透传进 design：${p.design}`)
  return '--tab left 透传'
})

check('非法 --tab-xy abc ⇒ exit 2 BAD_ARGS', () => {
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run', '--tab-xy', 'abc'], { env: CLEAN_ENV })
  // 必须是 2（调用错误），不能是 1（结论为否）：坐标格式错不是「这张图做不出板」。
  assert(r.code === 2, `exit ${r.code}（期望 2 = 调用错误）\n${r.stdout.slice(0, 300)}`)
  assert(r.json && r.json.error && r.json.error.code === 'BAD_ARGS',
    `error.code 期望 BAD_ARGS，得到 ${JSON.stringify(r.json && r.json.error && r.json.error.code)}`)
  return 'exit 2 code=BAD_ARGS'
})

check('--tab-xy 1,2 与 --tab left 同时给 ⇒ exit 2 BAD_ARGS（互斥）', () => {
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run', '--tab-xy', '1,2', '--tab', 'left'],
    { env: CLEAN_ENV })
  assert(r.code === 2, `exit ${r.code}（期望 2；两个都传时上游只会听一个，必须拒绝而不是挑一个执行）\n${r.stdout.slice(0, 300)}`)
  assert(r.json && r.json.error && r.json.error.code === 'BAD_ARGS',
    `error.code 期望 BAD_ARGS，得到 ${JSON.stringify(r.json && r.json.error && r.json.error.code)}`)
  return 'exit 2 code=BAD_ARGS'
})

// ── 4 · 显式路径不许静默回退 ───────────────────────────────────────
console.log(`\n${C.bold}4 · 显式路径不回退（Lead 拍板的行为）${C.reset}`)

check('PCB_CHARM_DIR=<存在但非技能目录> + 不加 --install ⇒ exit 2 ENV_MISSING', () => {
  // 用一个**存在**、但不是技能目录的路径：这样测的就不是「路径不存在」，
  // 而是「显式给了一个坏路径时，会不会偷偷去用别处的副本」。
  const badDir = join(ROOT, 'test', 'fixtures')
  assert(existsSync(badDir), `夹具目录不存在，本用例没有输入：${badDir}`)
  assert(!looksLikeSkillDir(badDir), `test/fixtures 居然像技能目录，夹具选错了`)
  const r = run(['charm', 'test/fixtures/charm-face.png', '--dry-run'], { env: { PCB_CHARM_DIR: badDir } })
  assert(r.code === 2, `exit ${r.code}（期望 2 = 没能测；退 0 就是静默回退了）\n${r.stdout.slice(0, 300)}`)
  const j = r.json
  assert(j && j.ok === false, '信封 ok 应该是 false')
  assert(j.exitCode === 2, `exitCode=${j && j.exitCode}`)
  assert(j.error && j.error.code === 'ENV_MISSING',
    `error.code 期望 ENV_MISSING，得到 ${JSON.stringify(j.error && j.error.code)}`)
  assert(j.error.detail && j.error.detail.explicit && j.error.detail.explicit.dir === badDir,
    `error.detail 必须点名那个显式路径：${JSON.stringify(j.error.detail)}`)
  assert(typeof j.nextAction === 'string' && j.nextAction.length > 0, '缺可执行的 nextAction')

  // 「不回退」这件事只有在**确实存在一份好回退**时才是被验证过的。
  // 没有 vendor / home 副本时，这个用例仍然成立（显式坏路径必须报错），
  // 但它证明不了「有好副本也不采用」—— 这种情况必须**说出来**，不能沉默。
  const vendor = join(ROOT, 'vendor', 'anime-pcb-charm')
  const home = join(homedir(), '.dsh', 'skills', 'anime-pcb-charm')
  const fallbacks = [vendor, home].filter(looksLikeSkillDir)
  if (fallbacks.length === 0) {
    console.log(`        ${C.yellow}⚠ 本机没有可用的 vendor/home 技能副本：本用例只证了「显式坏路径必报 ENV_MISSING」，`
      + `没证「有好回退时仍不回退」${C.reset}`)
  } else {
    assert(Array.isArray(j.error.detail.searched) && j.error.detail.searched.includes(fallbacks[0]),
      `报错的 searched 里应包含被拒绝采用的好副本 ${fallbacks[0]}：${JSON.stringify(j.error.detail.searched)}`)
  }
  return `exit 2 code=ENV_MISSING（可用的回退副本 ${fallbacks.length} 份，均未被静默采用）`
})

// ── 5 · 缺输入 ─────────────────────────────────────────────────────
console.log(`\n${C.bold}5 · 缺输入（exit 2，不是 exit 1）${C.reset}`)

check('图不存在 ⇒ exit 2 MISSING_INPUT（不是「结论为否」）', () => {
  const r = run(['charm', '_tmp/definitely-missing-charm.png', '--dry-run'], { env: CLEAN_ENV })
  assert(r.code === 2, `exit ${r.code}（期望 2：这道操作没有「图不好」这种结论，缺输入就是没能测）`)
  const j = r.json
  assert(j && j.exitCode === 2 && j.ok === false, `信封不对：${r.stdout.slice(0, 300)}`)
  assert(j.error && j.error.code === 'MISSING_INPUT',
    `error.code 期望 MISSING_INPUT，得到 ${JSON.stringify(j.error && j.error.code)}`)
  assert(j.error.detail && typeof j.error.detail.image === 'string' && j.error.detail.image,
    `detail.image 应给出被查的绝对路径：${JSON.stringify(j.error.detail)}`)
  return 'exit 2 code=MISSING_INPUT'
})

// ── 6 · 错误码镜像漂移守卫 ─────────────────────────────────────────
console.log(`\n${C.bold}6 · 错误码镜像（LOCAL_CODES ⊆ ERROR_CODES）${C.reset}`)

/** 从 `const X = Object.freeze({...})` 块里取键名（2 空格缩进的 `KEY:` 行）。 */
function codesFrom(source, headerRe) {
  const m = source.match(headerRe)
  if (!m) return null
  return [...m[1].matchAll(/\n {2}([A-Z][A-Z0-9_]*):/g)].map((x) => x[1])
}

// 硬编码：charm 只会返回这 7 个 code。加一个而不改这里，就是没把契约当回事。
const EXPECTED_LOCAL_CODES = [
  'BAD_ARGS', 'MISSING_INPUT', 'ENV_MISSING', 'NOT_A_DIR',
  'TIMEOUT', 'ABORTED', 'MEASUREMENT_FAILED',
]
const charmCodes = codesFrom(readSource('core/charm.mjs'),
  /const LOCAL_CODES = Object\.freeze\(\{([\s\S]*?)\n\}\)/)
const opsCodes = codesFrom(readSource('core/ops.mjs'),
  /export const ERROR_CODES = Object\.freeze\(\{([\s\S]*?)\n\}\)/)

/**
 * 两张表的差集，两个方向都给。
 *
 * 判据是「charm 抄的那份 ⊆ 真源」：`onlyInCharm` 非空 = 漂移（会出现 CLI / MCP
 * 都不认识的 code）。反过来 `onlyInReal` 非空是**正常的** —— charm 只用真源的一个子集
 * （`UNKNOWN_OP` 就只属于 CLI 层）。把它也当失败，这道守卫会永远红，
 * 而永远红的守卫只教会人忽略它。
 *
 * 它是**纯函数**：这是「判据自己会红」那条断言能独立成立的前提。
 * 早先那版自证拿「整道闸门是否 FAIL」当证据，一旦真的发生漂移、且有人同步更新了
 * 下方 EXPECTED 列表，自证先红、真正的「漂移」分支永远走不到 —— 指向了错误的方向。
 */
function subsetViolations(charmCodes, realCodes) {
  return {
    onlyInCharm: charmCodes.filter((c) => !realCodes.includes(c)),
    onlyInReal: realCodes.filter((c) => !charmCodes.includes(c)),
  }
}

check('从源码里解析出的两张表都是真的（不是空集合造成的「假通过」）', () => {
  assert(Array.isArray(charmCodes), 'core/charm.mjs 里找不到 `const LOCAL_CODES = Object.freeze({` 块')
  assert(Array.isArray(opsCodes), 'core/ops.mjs 里找不到 `export const ERROR_CODES = Object.freeze({` 块')
  assert(charmCodes.length === EXPECTED_LOCAL_CODES.length,
    `LOCAL_CODES 条数 ${charmCodes.length} ≠ 期望 ${EXPECTED_LOCAL_CODES.length}：${charmCodes.join(',')}`)
  assert(JSON.stringify([...charmCodes].sort()) === JSON.stringify([...EXPECTED_LOCAL_CODES].sort()),
    `LOCAL_CODES 键集合变了：${charmCodes.join(',')}（期望 ${EXPECTED_LOCAL_CODES.join(',')}）`)
  // 真源至少要有 8 个：这条挡住「正则漏抓 ⇒ 集合为空 ⇒ 子集恒真」这种假通过。
  assert(opsCodes.length >= 8, `ERROR_CODES 只解析到 ${opsCodes.length} 个键，正则漏抓了：${opsCodes.join(',')}`)
  assert(opsCodes.includes('UNKNOWN_OP'), `ERROR_CODES 里应有 UNKNOWN_OP：${opsCodes.join(',')}`)
  return `LOCAL_CODES=${charmCodes.length} / ERROR_CODES=${opsCodes.length}`
})

check('子集判据本身是对的（纯函数单测，独立于真实数据）', () => {
  // 自证**不**依赖真实表、也不依赖「整道闸门红了没有」：它直接断言函数的返回值。
  // 这样即使真的漂移（而 EXPECTED 被人同步改过），这条仍然绿 ——
  // 红的是下面的漂移分支，而且它必须指名道姓。
  const cases = [
    { charm: ['A', 'B'], real: ['A'], want: { onlyInCharm: ['B'], onlyInReal: [] }, why: '只多一个 charm 侧码' },
    { charm: ['A'], real: ['A', 'C'], want: { onlyInCharm: [], onlyInReal: ['C'] }, why: '真源多一个（正常子集）' },
    { charm: ['A'], real: ['A'], want: { onlyInCharm: [], onlyInReal: [] }, why: '完全相等' },
    { charm: [], real: ['A'], want: { onlyInCharm: [], onlyInReal: ['A'] }, why: '空集合不许炸' },
  ]
  const bad = []
  for (const c of cases) {
    const got = subsetViolations(c.charm, c.real)
    if (JSON.stringify(got) !== JSON.stringify(c.want)) {
      bad.push(`[${c.why}] subsetViolations(${JSON.stringify(c.charm)}, ${JSON.stringify(c.real)})`
        + ` = ${JSON.stringify(got)}，期望 ${JSON.stringify(c.want)}`)
    }
  }
  assert(bad.length === 0,
    `子集判据坏了（返回空数组就等于这道守卫永远绿）：\n        ${bad.join('\n        ')}`)
  return `${cases.length} 个用例两个方向都对`
})

check('LOCAL_CODES 的键 ⊆ ERROR_CODES 的键（漂移必须指名道姓）', () => {
  const v = subsetViolations(charmCodes, opsCodes)
  if (v.onlyInCharm.length) {
    // 这条消息是给人照着修的：点名是哪个码、哪个方向、两边各有什么。
    throw new Error(
      `core/charm.mjs 的 LOCAL_CODES 与 core/ops.mjs 的 ERROR_CODES 漂开了：\n`
      + `        charm 有、真源没有：${v.onlyInCharm.join(', ')}\n`
      + (v.onlyInReal.length ? `        真源有、charm 没有：${v.onlyInReal.join(', ')}（这一向是正常的子集，不是失败）\n` : '')
      + `        处置：要么删掉 charm.mjs 里那条（它现在能构造出 CLI/MCP 都不认识的 code），`
      + `\n              要么先在 core/ops.mjs 的 ERROR_CODES 登记它 —— 别两边各留一份。`,
    )
  }
  const info = v.onlyInReal.length ? `；真源另有 ${v.onlyInReal.length} 个 charm 未用到（${v.onlyInReal.join(',')}）` : ''
  return `${charmCodes.length} 个 code 全部在真源里${info}`
})

// ── 7 · 外部命令依赖回归守卫 ───────────────────────────────────────
console.log(`\n${C.bold}7 · 外部命令依赖（纯 Node zip 改造的回归守卫）${C.reset}`)

/*
 * 空钢网层补包原来走「系统 python 的 zipfile，失败退到 GNU zip」两条外部命令。
 * 改造目标是纯 Node（`node:zlib` 写 zip），因为：
 *   · 一台没有 python / zip 的机器会在**最后一步**（产物适配）失败，而 design/export/gerber
 *     已经跑完 —— 白烧几分钟，且报错看起来像「图有问题」；
 *   · 外部进程的代码页 / 换行 / 退出码是另一套语义，已经在 decodeText 那里踩过一次。
 *
 * 所以这里钉的是**源码里不许再出现**这两个 spawn 点。它不判断改造做得对不对，
 * 只保证「改回去了」会有人当场看到 —— 并给出命中行号，不用去翻 1300 行。
 */
const FORBIDDEN_CMDS = [
  { re: /cmd:\s*'python'/, name: "cmd: 'python'", why: '补钢网层不该再 spawn 系统 python（纯 Node zip 改造）' },
  { re: /cmd:\s*'zip'/, name: "cmd: 'zip'", why: '补钢网层不该再 spawn 外部 zip（纯 Node zip 改造）' },
]

check('core/charm.mjs 里没有 cmd: python / cmd: zip（命中即失败，带行号）', () => {
  const src = readSource('core/charm.mjs')
  const hits = []
  src.split('\n').forEach((line, i) => {
    for (const f of FORBIDDEN_CMDS) {
      if (f.re.test(line)) hits.push(`${i + 1}: ${line.trim()}   ← ${f.name}：${f.why}`)
    }
  })
  assert(hits.length === 0,
    `core/charm.mjs 仍然依赖外部命令（${hits.length} 处）：\n        ${hits.join('\n        ')}\n`
    + '        处置：把这条 spawn 换成纯 Node 实现（node:zlib 写 zip 条目 + 回读自证）；'
    + '\n              在改造落地前，本条会一直是红的 —— 它是改造是否真的完成的判据，不是噪音。')
  return `${FORBIDDEN_CMDS.length} 个模式 × 0 命中`
})

// ── 8 · 可选：真跑一次 ─────────────────────────────────────────────
if (!WANT_E2E) {
  console.log(`\n${C.bold}8 · 真实构建${C.reset}`)
  console.log(`  ${C.dim}跳过：没有 --e2e。默认绝不跑真流水线（这道闸门进 npm test）。${C.reset}`)
} else {
  console.log(`\n${C.bold}8 · 真实构建（--e2e：约 60–120 秒）${C.reset}`)

  // 前置条件不满足 = 没能测（2），不是失败（1）。缺什么就点名缺什么。
  const missing = []
  const uv = spawnSync('uv', ['--version'], { encoding: 'utf8', windowsHide: true })
  if (uv.error || uv.status !== 0) {
    missing.push('PATH 里没有可用的 `uv`（charm 的每一个阶段都经它调技能脚本）')
  }
  const candidates = []
  if (process.env.PCB_CHARM_DIR) candidates.push(resolve(ROOT, process.env.PCB_CHARM_DIR))
  candidates.push(join(ROOT, 'vendor', 'anime-pcb-charm'), join(homedir(), '.dsh', 'skills', 'anime-pcb-charm'))
  const skillDir = candidates.find(looksLikeSkillDir)
  if (!skillDir) {
    missing.push(`找不到技能目录（要同时含 scripts/pcb_charm.py 与 pyproject.toml）；找过：${candidates.join(' / ')}`)
  }
  if (missing.length) {
    envFail(`--e2e 的前置条件不满足：\n  - ${missing.join('\n  - ')}\n  （这不是「构建失败」，是这台机器没备好环境）`)
  }

  check('真跑一次：exit 0 + Gerber.zip + fabcheck.orderable===true', () => {
    // 只清自己的临时目录（gitignored 的 _tmp/），不碰 out/ 历史产物。
    rmSync(E2E_OUT, { recursive: true, force: true })
    const r = run(['charm', 'test/fixtures/charm-face.png', '--out', '_tmp/charm-gate-e2e'],
      { env: CLEAN_ENV, timeout: 600_000 })
    const j = r.json
    if (r.code !== 0 || !j) {
      // 把失败原因钉在输出里：只报一个非 0 退出码，等于把排查成本全转给人。
      const stages = Array.isArray(j && j.stages)
        ? j.stages.map((s) => `${s.name}=${s.exitCode}`).join(' ')
        : '(无 stages)'
      throw new Error(`exit ${r.code}（期望 0）\n        stages: ${stages}`
        + `\n        error: ${JSON.stringify(j && j.error && j.error.message) || (r.stderr || '').slice(0, 300)}`)
    }
    assert(j.exitCode === 0, `信封 exitCode=${j.exitCode}`)
    assert(j.ok === true, `ok=${j.ok}`)
    const zip = join(E2E_OUT, 'Gerber.zip')
    assert(existsSync(zip), `没有产出 ${zip}（fabcheck 只认这个文件名）`)
    assert(j.outputs && j.outputs.gerberZip, `outputs.gerberZip 为空：${JSON.stringify(j.outputs)}`)
    // 可下单性的唯一权威是 fabcheck；`ok:true` 只回答「产物齐了没有」。
    assert(j.fabcheck && j.fabcheck.exitCode === 0, `fabcheck.exitCode=${JSON.stringify(j.fabcheck && j.fabcheck.exitCode)}`)
    assert(j.fabcheck.orderable === true, `fabcheck.orderable=${JSON.stringify(j.fabcheck.orderable)}（不是可下单）`)
    return `exit 0 / Gerber.zip 在 / fabcheck orderable=true / ${j.stages.length} 个阶段`
  })
}

// ── 汇总 ───────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(64))
if (failures.length === 0) {
  console.log(`  ${C.green}CHARM=PASS${C.reset}   ${pass} 项全过（0 跳过）${WANT_E2E ? '，含一次真实构建' : ''}`)
  console.log('─'.repeat(64) + '\n')
  process.exit(0)
} else {
  console.log(`  ${C.red}CHARM=FAIL${C.reset}   ${pass} 过 / ${failures.length} 失败`)
  for (const f of failures) console.log(`    ✗ ${f.name}`)
  console.log('─'.repeat(64) + '\n')
  process.exit(1)
}
