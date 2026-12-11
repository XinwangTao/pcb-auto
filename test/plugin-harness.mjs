#!/usr/bin/env node
/**
 * pcb-auto · DSH 插件契约测试
 *
 * 测什么：`plugin/index.js` 被 `apply()` 之后，是否真的往工具注册表里放下了
 * 7 个工具，名字/参数/行为是否和 `core/ops.mjs` 的 OPS 表一致。
 *
 * 为什么需要单独一套：`test/smoke.mjs` 只做静态检查（文件在、能语法通过、
 * 动态 import 的是 core）。但「注册了哪些工具」是运行期事实，静态查不出来。
 * 而这两个宿主包只存在于 DSH 进程里，所以这里用加载器钩子把它们换成桩 ——
 * 被测的 `plugin/index.js` 一字不改。
 *
 * 不重启 DSH、不启动服务器。
 *
 * 会**写盘一次**：`pcb_census` 的 live 扫描把结果写到 `out/_probe/fab-census.json`，
 * 而那份文件同时是随仓库发布的证据（`docs/FAILURES.md` 第 15 条、`交付-README.md`
 * 都引它的 `measured_at`）。所以这里先存后还，并断言字节完全相同。
 *
 *   node test/plugin-harness.mjs
 *
 * 退出码 0 = 全过；1 = 有断言失败。
 */

import { register } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(join(HERE, '..'))

// 必须在 import 插件之前注册。静态 import 会被提升，所以下面一律用动态 import。
// 注意 register 的第一个参数是**相对说明符**，相对第二个参数（本文件）解析。
// 传绝对 file:// URL 会被当成相对路径再拼一次（会得到 dsh-stubs/dsh-stubs/…）。
// 【stubs 缺失是环境问题，不是契约失败】实测 2026-11-27：把 test/dsh-stubs/ 移走后，
// 这行在模块加载时抛错 → 未捕获 → Node 以 **1** 结束，还甩一段
// node:internal/modules/run_main 的栈。而「这台机器上没有夹具」应当是 2。
try {
  register('./dsh-stubs/resolver.mjs', import.meta.url)
} catch (e) {
  console.log('  PLUGIN=ENVSKIP  加载 test/dsh-stubs/resolver.mjs 失败（夹具缺失，不是插件的错）：' + (e && e.message))
  process.exit(2)
}

let pass = 0
const failures = []

const check = (name, fn) => {
  try {
    const detail = fn()
    pass += 1
    console.log(`  \x1b[32mPASS\x1b[0m  ${name}${detail ? `  \x1b[90m${detail}\x1b[0m` : ''}`)
  } catch (e) {
    failures.push({ name, message: e.message })
    console.log(`  \x1b[31mFAIL\x1b[0m  ${name}`)
    console.log(`        ${e.message.split('\n').join('\n        ')}`)
  }
}

const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

/** 假 ctx：只提供插件 inject 的 `tools` 服务。 */
const makeCtx = () => {
  const tools = []
  return {
    tools: {
      register(tool) { tools.push(tool) },
    },
    _tools: tools,
  }
}

console.log('\n\x1b[1mDSH 插件契约\x1b[0m')

const plugin = await import(pathToFileURL(join(ROOT, 'plugin', 'index.js')).href)
const core = await import(pathToFileURL(join(ROOT, 'core', 'ops.mjs')).href)

check('插件导出 name / inject / Config / apply', () => {
  assert(typeof plugin.name === 'string' && plugin.name, '缺 name')
  assert(Array.isArray(plugin.inject), 'inject 必须是数组')
  assert(plugin.inject.includes('tools'), `inject 不含 'tools'：${JSON.stringify(plugin.inject)}`)
  // 【2026-12-01 改】**不再 export Config**。原来那个 `z.object` 来自
  // `@deepseek-ai/schemastery`，在 link 安装下解析不到（ERR_MODULE_NOT_FOUND），
  // 换成纯 JSON Schema 又会被 DSH 当 schemastery 调 `.validate()` 而 TypeError。
  // 现在与同仓正在工作的 model-workflow / agent-team 一致：不导出 Config。
  assert(plugin.Config === undefined, 'Config 会让 link 安装失败（见 plugin/index.js 顶部），不该导出')
  assert(typeof plugin.apply === 'function', '缺 apply')
  return `name=${plugin.name} inject=[${plugin.inject.join(',')}]`
})

check('零 `@deepseek-ai/*` 运行时依赖（link 安装下解析不到，是静默降级的根因）', () => {
  const src = readFileSync(join(ROOT, 'plugin', 'index.js'), 'utf8')
  // 只看真正的 import/export ... from 语句；注释里提到包名不算。
  const offenders = src
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^(import|export)\b.*from\s+['"]@deepseek-ai\//.test(line))
  assert(offenders.length === 0, `发现对 dsh 内部包的运行时依赖：\n  ${offenders.join('\n  ')}`)
  return '零（用 ctx.tools.register 的纯对象写法）'
})

const ctx = makeCtx()
let applyErr = null
try {
  await plugin.apply(ctx, {})
} catch (e) {
  applyErr = e
}

check('apply() 能跑完（不需要任何配置）', () => {
  assert(!applyErr, `apply 抛了：${applyErr && applyErr.message}`)
  return `注册 ${ctx._tools.length} 个工具`
})

// 【期望值必须独立于被测对象】下面这张清单是**对外承诺**，不从 core.OPS 推导。
// 原来写的是 `Object.keys(core.OPS)`，而工具也是由同一张 OPS 生成的 ⇒ 两边同步变，
// 断言恒真。实测 2026-11-27（对抗性审查）：`delete OPS.verify` 整个删掉 verify 操作，
// 仍然 PLUGIN=PASS 11 项全过。现在改 OPS 必须同时改这里 —— 这才是契约。
//
// v1.3.0 加 `pcb_doctor`：doctor 进了 OPS 表（第 6 个 op），所以这条**必须**跟着改。
// v1.4.0 加 `pcb_review` 与 `pcb_place_audit`：两个都进了 OPS 表，同样必须同步。
// 其后加 `pcb_build_board`：build-board 进了 OPS 表（第 9 个 op），同样必须同步。
// v1.5.0 加 `pcb_charm`：charm 是第二条入口（图 → 挂件），进了 OPS 表，同样必须同步。
// 这条改动的方向是「承诺变多」，不是「断言变松」：少一个工具、或工具改名，
// 这里仍然会红。
const CONTRACT_TOOLS = [
  'pcb_build',
  'pcb_build_board',
  'pcb_charm',
  'pcb_board_verdict',
  'pcb_census',
  'pcb_doctor',
  'pcb_design_lint',
  'pcb_resolve_parts',
  'pcb_fabcheck',
  'pcb_idea_to_design',
  'pcb_place_audit',
  'pcb_review',
  'pcb_verify',
]

check('注册的工具集合与对外承诺一致（期望值不从 core.OPS 推导）', () => {
  const got = ctx._tools.map((t) => t.name).sort()
  const want = [...CONTRACT_TOOLS].sort()
  assert(JSON.stringify(got) === JSON.stringify(want),
    `实际 [${got}] 期望 [${want}]（差异：多 ${got.filter((x) => !want.includes(x))} 少 ${want.filter((x) => !got.includes(x))}）`)
  assert(ctx._tools.length === CONTRACT_TOOLS.length, `数量 ${ctx._tools.length} ≠ ${CONTRACT_TOOLS.length}`)
  return `${CONTRACT_TOOLS.length} 个：${got.join(' ')}`
})

check('每个工具的参数声明与 core 的 args 一致', () => {
  const problems = []
  for (const [opName, op] of Object.entries(core.OPS)) {
    const tool = ctx._tools.find((t) => t.name === `pcb_${opName.replace(/-/g, '_')}`)
    if (!tool) { problems.push(`${opName}: 没有对应工具`); continue }
    const wantKeys = Object.keys(op.args || {}).sort()
    // parameters 现在是标准 JSON Schema：声明在 .properties 里，必填在 .required 数组里。
    // 旧断言读的是 defineTool 的扁平表，形状一变它就该红 —— 现在按新形状读。
    const props = (tool.parameters && tool.parameters.properties) || {}
    const requiredKeys = (tool.parameters && tool.parameters.required) || []
    const gotKeys = Object.keys(props).sort()
    if (JSON.stringify(wantKeys) !== JSON.stringify(gotKeys)) {
      problems.push(`${opName}: 参数 ${JSON.stringify(gotKeys)} ≠ ${JSON.stringify(wantKeys)}`)
      continue
    }
    for (const k of wantKeys) {
      const want = op.args[k]
      const got = props[k]
      // core 的声明糖 `'X[]'` 翻译成 {type:'array', items:{type:'X'}}。
      // 这里必须按**语义**比较：期望的 JSON Schema 形状是什么，而不是把声明糖原样对字符串 ——
      // 旧写法期望 got.type === 'string[]'，等于让闸门为非法形状背书（2026-12-09 事故的
      // 第二半：修好生成器，闸门反而变红，于是最可能的「修复」是被迫回退生成器）。
      if (want.type.endsWith('[]')) {
        const itemType = want.type.slice(0, -2)
        if (got.type !== 'array') {
          problems.push(`${opName}.${k}: type ${got.type} ≠ array（声明是 ${want.type}）`)
        } else if (!got.items || got.items.type !== itemType) {
          problems.push(`${opName}.${k}: items.type ${got.items && got.items.type} ≠ ${itemType}（声明是 ${want.type}）`)
        }
      } else if (got.type !== want.type) {
        // `integer` 与 JSON Schema 同名，原样比 —— 不要翻成 number（那会丢掉整数约束）。
        problems.push(`${opName}.${k}: type ${got.type} ≠ ${want.type}`)
      }
      const wantReq = Boolean(want.required)
      if (requiredKeys.includes(k) !== wantReq) {
        problems.push(`${opName}.${k}: required ${requiredKeys.includes(k)} ≠ ${wantReq}`)
      }
    }
  }
  assert(problems.length === 0, problems.join('\n'))
  return `${Object.keys(core.OPS).length} 个工具的参数都对得上`
})

// ── 这次事故的直接闸门：注册出去的 schema 必须是**合法 JSON Schema** ──────────
// 2026-12-09 的真实故障：`{"type":"string[]"}` 不是一个合法类型，模型 API 回
// `400 tools.37.function.parameters/properties/lcsc/type: invalid JSON Schema`
// 并拒掉**整个 tools 数组** ⇒ 那个会话每次请求都 400，连修它的会话都起不来。
// 这条闸门就是对着它：任何 tool 的 parameters / output.schema 里出现一个不合法的
// type，就当场红，而不是等真实 DSH 发一次请求才知道。
const JSON_SCHEMA_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null']

check('每个已注册工具的 parameters / output.schema 都是合法 JSON Schema', () => {
  const problems = []
  const asType = (t) => (typeof t === 'string' ? JSON.stringify(t) : String(t))
  const walk = (node, path, toolName) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      problems.push(`${toolName}.${path} 不是对象`)
      return
    }
    if (Object.prototype.hasOwnProperty.call(node, 'type')) {
      const t = node.type
      // 含 `[`/`]` 的一律非法：这正是本次事故的形状（`string[]`）。
      if (typeof t !== 'string' || t.includes('[') || t.includes(']') || !JSON_SCHEMA_TYPES.includes(t)) {
        problems.push(`${toolName}.${path} type=${asType(t)} —— 不是合法 JSON Schema 类型`
          + '（模型 API 会 400，整个会话不可用）')
      }
      if (t === 'array') {
        const it = node.items
        if (!it || typeof it !== 'object' || typeof it.type !== 'string' || !JSON_SCHEMA_TYPES.includes(it.type)) {
          problems.push(`${toolName}.${path} 是 array 但没有合法的 items.type（${asType(it && it.type)}）`
            + '（模型 API 会 400，整个会话不可用）')
        }
      }
    }
    if (node.properties !== undefined) {
      if (!node.properties || typeof node.properties !== 'object' || Array.isArray(node.properties)) {
        problems.push(`${toolName}.${path}.properties 不是对象`)
      } else {
        if (node.required !== undefined) {
          if (!Array.isArray(node.required)) {
            problems.push(`${toolName}.${path}.required 不是数组`)
          } else {
            for (const r of node.required) {
              if (!Object.prototype.hasOwnProperty.call(node.properties, r)) {
                problems.push(`${toolName}.${path}.required 含 '${r}'，但它不在 properties 里`)
              }
            }
          }
        }
        for (const [k, v] of Object.entries(node.properties)) {
          if (!v || typeof v !== 'object' || Array.isArray(v)) {
            problems.push(`${toolName}.${path}.properties.${k} 不是对象`)
            continue
          }
          if (typeof v.description !== 'string') {
            problems.push(`${toolName}.${path}.properties.${k} 的 description 不是字符串`)
          }
          walk(v, `${path}.properties.${k}`, toolName)
        }
      }
    }
    if (node.items !== undefined) walk(node.items, `${path}.items`, toolName)
  }
  for (const t of ctx._tools) {
    walk(t.parameters, 'parameters', t.name)
    if (!t.output || !t.output.schema) {
      problems.push(`${t.name} 缺 output.schema（这条闸门无法检查它）`)
    } else {
      walk(t.output.schema, 'output.schema', t.name)
    }
  }
  // 0 个工具不是「全部合法」：那是没有可检查对象（apply 失败时就是这个形状）。
  assert(ctx._tools.length > 0, '一个工具都没注册 —— 这条闸门没有可检查的对象，不算通过')
  assert(problems.length === 0, problems.join('\n'))
  return `${ctx._tools.length} 个工具的 parameters + output.schema 全部合法`
})

// ── 反向证明：闸门必须能失败 ────────────────────────────────────────────────
// 只证明「当前全绿」不算验证 —— 生成器变松之后这条新闸门如果还恒绿，它就是装饰。
// 这里直接喂一个非法声明：生成器必须抛错，且错误信息点名参数名。
// 之后手动把 ops.mjs 的 `'X[]'` 分支改坏跑一遍，应看到 PLUGIN=FAIL / exit 1。
check('合法声明通过 / 非法声明必须抛错（生成器闸门的反向证明）', () => {
  const good = core.toJsonSchema({ good: { type: 'string[]', required: true, description: '合法样本' } })
  assert(good.properties.good.type === 'array' && good.properties.good.items.type === 'string',
    `合法声明 'string[]' 没翻成 array+items：${JSON.stringify(good.properties.good)}`)
  assert(JSON.stringify(good.required) === '["good"]', '合法样本的 required 丢了')
  let err = null
  try {
    core.toJsonSchema({ bad: { type: 'string[][]' } })
  } catch (e) {
    err = e
  }
  assert(err, "非法声明 'string[][]' 没有抛错 ⇒ 生成器变松了：非法 type 会被原样送进模型 API，"
    + '400，整个会话不可用')
  assert(err.message.includes('bad'), `错误信息没点名参数名 bad：${err.message}`)
  assert(err.message.includes('string[][]'), `错误信息没带原来的声明 'string[][]'：${err.message}`)
  return '合法通 / string[][] 抛错并点名 bad'
})

check('每个工具都有可渲染的 output（描述 + render）', () => {
  for (const t of ctx._tools) {
    assert(typeof t.description === 'string' && t.description.length > 20, `${t.name}: description 太短`)
    assert(t.output && t.output.schema, `${t.name}: 缺 output.schema`)
    assert(typeof t.output.render === 'function', `${t.name}: 缺 output.render`)
  }
  return `${ctx._tools.length} 个`
})

// `pcb_census` 的 live 扫描会**写盘**：它的输出路径就是
// `out/_probe/fab-census.json`（`core/ops.mjs:426`），而同一份文件又是随仓库
// 发布的证据 —— `docs/FAILURES.md` 第 15 条和 `交付-README.md` 的
// 「测于 2026-11-26T11:33:01+08:00」都直接引它。
//
// 实测 2026-11-26T16:2x：不加这一步时，跑一次这条闸门就把证据换成新数字
// （dirs 56 → 60，199 insertions / 68 deletions），`git status` 多出一处 out/ 改动，
// 而文档里的 56/53 没跟着变 —— 文档与证据从此不一致，且没有任何闸门会红。
//
// 一条只读闸门不该有这种副作用。`test/smoke.mjs` 早就是这么做的（存、跑、还）。
const EVIDENCE = join(ROOT, 'out', '_probe', 'fab-census.json')
// 它是受版本控制的文件。缺了就说明这份检出坏了 —— 那样「有没有被改写」根本无从测量，
// 不能当成通过。
const evidenceBefore = existsSync(EVIDENCE) ? readFileSync(EVIDENCE) : null

// 真正跑一次：证明「插件 → core → 子进程」这条链没断。
let censusResult = null
let censusErr = null
try {
  const tool = ctx._tools.find((t) => t.name === 'pcb_census')
  assert(tool, '找不到 pcb_census')
  censusResult = await tool.execute({}, { signal: undefined })
} catch (e) {
  censusErr = e
} finally {
  if (evidenceBefore !== null) writeFileSync(EVIDENCE, evidenceBefore)
}

check('pcb_census.execute() 真的跑到了 core（端到端）', () => {
  assert(!censusErr, `execute 抛了：${censusErr && censusErr.message}`)
  assert(censusResult && typeof censusResult === 'object', '返回值不是对象')
  assert(typeof censusResult.exitCode === 'number', '返回值缺 exitCode')
  // source 是这次修的字段：证明拿到的是真实现，不是某个壳子的自述。
  assert(['live', 'snapshot', 'none'].includes(censusResult.source),
    `source=${censusResult.source} 不在 live/snapshot/none 里`)
  if (censusResult.source === 'none') {
    throw new Error(`量具没跑成：${censusResult.reason}\n${(censusResult.raw || '').slice(0, 400)}`)
  }
  return `exitCode=${censusResult.exitCode} source=${censusResult.source} dirs=${censusResult.dirs}`
})

check('实跑 census 之后把发布的证据文件还回去了（字节一致）', () => {
  assert(evidenceBefore !== null,
    'out/_probe/fab-census.json 不存在 —— 它是随仓库发布的证据，缺了就无法测量是否被覆盖')
  const after = readFileSync(EVIDENCE)
  assert(Buffer.compare(after, evidenceBefore) === 0,
    `out/_probe/fab-census.json 被改写了（${evidenceBefore.length} B → ${after.length} B）—— `
    + '它是 docs/FAILURES.md 第 15 条和 交付-README.md 引用的证据，必须在跑完还回去')
  return `${evidenceBefore.length} B 一字不差`
})

check('render 能把真实结果渲染成文本（模型看到的就是这个）', () => {
  const tool = ctx._tools.find((t) => t.name === 'pcb_census')
  const blocks = tool.output.render({}, censusResult)
  assert(Array.isArray(blocks) && blocks.length > 0, 'render 没返回块数组')
  assert(blocks.every((b) => b && b.type === 'text' && typeof b.text === 'string'), '块格式不对')
  const text = blocks.map((b) => b.text).join('\n')
  assert(text.length > 10, '渲染出来是空的')
  // 渲染里必须带上时刻和分母 —— 这是这个项目自己的规矩。
  assert(text.includes('普查'), '渲染里没有主旨')
  assert(/目录/.test(text), '渲染里没有目录数（分母）')
  return text.split('\n')[0].slice(0, 60)
})

// ── 打包完整性：`files` 里漏一个被 import 的模块，发布出去就是断的 ──────
// 真实缺陷（2026-11-27 发现）：`index.js` 静态 import `./locate-root.mjs`，
// 而 `package.json` 的 `files` 里没有它 ⇒ 按 files 打包后插件在别人机器上
// 一加载就 `ERR_MODULE_NOT_FOUND`。本地永远复现不出来，因为本地是整个目录。
// 这条检查把「被 import 的相对模块」逐个对回 `files`。
check('打包完整性：被 import 的相对模块都在 package.json 的 files 里', () => {
  const PLUGIN = join(ROOT, 'plugin')
  const pkgPath = join(PLUGIN, 'package.json')
  assert(existsSync(pkgPath), '缺 plugin/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const files = Array.isArray(pkg.files) ? pkg.files : []
  assert(files.length > 0, 'package.json 没有 files 数组 —— 会把整个目录都发出去')

  // files 条目 → 判定函数。目录名包含其下全部内容；其余按 glob 的 * 语义处理。
  const toRel = (abs) => abs.slice(PLUGIN.length + 1).replace(/\\/g, '/')
  const covered = (rel) => files.some((pat) => {
    const p = pat.replace(/\\/g, '/')
    if (!p.includes('*')) {
      if (rel === p) return true
      const abs = join(PLUGIN, p)
      return existsSync(abs) && statSync(abs).isDirectory() && rel.startsWith(p + '/')
    }
    const rx = new RegExp('^' + p.split('*').map((s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$')
    return rx.test(rel)
  })

  // 从入口出发，递归收集相对 import（只跟 .js/.mjs；node: 与包名跳过）
  const seen = new Set()
  const missing = []
  const entry = join(PLUGIN, 'index.js')
  assert(existsSync(entry), '缺 plugin/index.js')
  const walk = (abs) => {
    const rel = toRel(abs)
    if (seen.has(rel)) return
    seen.add(rel)
    const src = readFileSync(abs, 'utf8')
    for (const m of src.matchAll(/from\s+'(\.\.?\/[^']+)'/g)) {
      let dep = resolve(dirname(abs), m[1])
      if (!dep.endsWith('.mjs') && !dep.endsWith('.js')) dep += '.mjs'
      if (!existsSync(dep) && dep.endsWith('.mjs') && existsSync(dep.replace(/\.mjs$/, '.js'))) {
        dep = dep.replace(/\.mjs$/, '.js')
      }
      assert(existsSync(dep), `import 的目标不存在：${m[1]}（来自 ${rel}）`)
      const depRel = toRel(dep)
      if (!covered(depRel)) missing.push(`${depRel}（被 ${rel} import，但 files 里没有）`)
      walk(dep)
    }
  }
  walk(entry)

  assert(missing.length === 0, '以下模块会被漏掉：\n      ' + missing.join('\n      '))
  // 入口与 dsh.bundle.patch 也必须真的存在，否则装上就是坏的
  for (const k of [pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch].filter(Boolean)) {
    assert(existsSync(join(PLUGIN, k)), `dsh.bundle.patch 指向的文件不存在：${k}`)
  }
  return `${seen.size} 个模块，files 覆盖 ${files.length} 条规则`
})

console.log('\n────────────────────────────────────────────────────────────')
if (failures.length === 0) {
  console.log(`  \x1b[32mPLUGIN=PASS\x1b[0m   ${pass} 项全过`)
  console.log('────────────────────────────────────────────────────────────\n')
  process.exit(0)
} else {
  console.log(`  \x1b[31mPLUGIN=FAIL\x1b[0m   ${pass} 过 / ${failures.length} 失败`)
  for (const f of failures) console.log(`    ✗ ${f.name}`)
  console.log('────────────────────────────────────────────────────────────\n')
  process.exit(1)
}
