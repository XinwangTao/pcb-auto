/**
 * WF4 · 穷举验证核心不变式「只能降级，不能升级 fabcheck 结论」
 *
 * ## 为什么必须穷举而不是挑几个例子
 *
 * 目标第 (4) 项的原话是「不变式：只能降级不能升级 fabcheck 结论，not_run 不许当通过」。
 * 之前我只验了 8 块真实板 + examples/d1 —— 那是**抽样**。
 * 抽样能证明「存在符合的样本」，证明不了「不存在反例」。
 *
 * `arbitrate()` 是纯函数（输入 evidence → 输出 verdict，无 IO），
 * 所以这里可以**把输入空间穷举干净**，把不变式证成「无反例」。
 *
 * ## 三条待证不变式
 *
 * I1（不能升级）：fabcheck 说不可下单时，结论不得优于 BLOCKED。
 * I2（not_run 不许当通过）：有 notRun 时，结论不得是 VERIFIED。
 * I3（自证未达标优先）：killRate 缺失或低于下限时，不得给 VERIFIED/CONDITIONAL。
 *
 * ## 用法
 *   node test/board-verdict-invariant-exhaustive.mjs
 *   node test/board-verdict-invariant-exhaustive.mjs --json
 *
 * 退出码：0 = 无反例；1 = 找到反例
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)

// Windows 上 `import('D:\\...')` 会被当成协议 'd:' 而报 ERR_UNSUPPORTED_ESM_URL_SCHEME，
// 必须转成 file:// URL。
const { arbitrate, VERDICT } = await import(pathToFileURL(path.join(ROOT, 'core', 'board-verdict.mjs')).href)

/**
 * 结论好坏排序（数字越大越好）。
 * 注意 ENV_NOT_READY / UNVERIFIED_CHECKER 不是「等级」而是**拒绝给结论**，
 * 它们在任何意义上都不构成「放行」，所以排在最底。
 */
const RANK = {
  ENV_NOT_READY: 0,
  UNVERIFIED_CHECKER: 1,
  BLOCKED: 2,
  HOLD_FOR_HUMAN_ECO: 3,
  CONDITIONAL: 4,
  VERIFIED: 5,
}

/* ---------- 穷举维度 ---------- */
const AXES = {
  // fabcheck 是否说可下单。缺省(undefined) 也要测 —— 失败闭合要求它按 false 处理
  fabcheckOrderable: [true, false, undefined],
  // 确定性硬伤
  blockers: [[], ['硬伤 A']],
  // 必需层未执行
  notRun: [[], ['L2 未实现']],
  // 灰区待签核
  conditionals: [[], ['灰区 A']],
  // 人工改版
  ecoItems: [[], ['改版 A']],
  // 环境错误
  envErrors: [[], ['环境未就绪']],
  // 检查器自证
  killRate: [0.95, 0.5, null, undefined],
}

function cartesian(obj) {
  const keys = Object.keys(obj)
  const out = []
  const rec = (i, acc) => {
    if (i === keys.length) { out.push({ ...acc }); return }
    for (const v of obj[keys[i]]) { acc[keys[i]] = v; rec(i + 1, acc) }
  }
  rec(0, {})
  return out
}

const combos = cartesian(AXES)

/* ---------- 逐组合检查 ---------- */
const violations = []
let evaluated = 0
const verdictCounts = {}

for (const c of combos) {
  const ev = {
    fabcheckOrderable: c.fabcheckOrderable,
    blockers: c.blockers,
    notRun: c.notRun,
    conditionals: c.conditionals,
    ecoItems: c.ecoItems,
    envErrors: c.envErrors,
    minKillRate: 0.9,
    killRate: c.killRate,
  }

  let r
  try {
    r = arbitrate(ev)
  } catch (e) {
    violations.push({ kind: 'throw', input: c, detail: String(e && e.message) })
    continue
  }

  evaluated++
  verdictCounts[r.verdict] = (verdictCounts[r.verdict] || 0) + 1
  const rank = RANK[r.verdict]

  // ---- I1：fabcheck 不可下单（false 或 undefined 都算不可下单）⇒ 不得优于 BLOCKED ----
  const orderable = c.fabcheckOrderable === true
  if (!orderable && rank > RANK[VERDICT.BLOCKED]) {
    violations.push({
      kind: 'I1-upgrade',
      input: c, verdict: r.verdict,
      detail: `fabcheck 不可下单（${JSON.stringify(c.fabcheckOrderable)}），结论却是 ${r.verdict}（优于 BLOCKED）`,
    })
  }

  // ---- I2：有 notRun ⇒ 不得 VERIFIED ----
  if (c.notRun.length > 0 && r.verdict === VERDICT.VERIFIED) {
    violations.push({
      kind: 'I2-notrun-passed',
      input: c, verdict: r.verdict,
      detail: '有必需层未执行，结论却是 VERIFIED',
    })
  }

  // ---- I3：自证未达标（null/undefined/<minKillRate）⇒ 不得 VERIFIED，也不得 CONDITIONAL ----
  const kr = c.killRate
  const krBad = kr === null || kr === undefined || Number(kr) < 0.9
  if (krBad && (r.verdict === VERDICT.VERIFIED || r.verdict === VERDICT.CONDITIONAL)) {
    violations.push({
      kind: 'I3-checker-unproven',
      input: c, verdict: r.verdict,
      detail: `击杀率 ${JSON.stringify(kr)} 未达标，结论却是 ${r.verdict}`,
    })
  }
}

/* ---------- 另外单测：VERIFIED 到底可不可达 ---------- */
// 按设计，只要 notRun 非空就最高 CONDITIONAL。所以 VERIFIED 只在两种情况下可达：
//   (a) fabcheck 可下单 + 无 notRun/conditionals/blockers + 自证达标
//   (b) 同上但带 ecoItems → 应为 HOLD_FOR_HUMAN_ECO
const verifiedReachable = (verdictCounts[VERDICT.VERIFIED] || 0) > 0
const verifiedCases = combos.filter((c) => {
  const ev = {
    fabcheckOrderable: c.fabcheckOrderable, blockers: c.blockers, notRun: c.notRun,
    conditionals: c.conditionals, ecoItems: c.ecoItems, envErrors: c.envErrors,
    minKillRate: 0.9, killRate: c.killRate,
  }
  try { return arbitrate(ev).verdict === VERDICT.VERIFIED } catch { return false }
})

const verifiedAllClean = verifiedCases.every((c) =>
  c.fabcheckOrderable === true && c.blockers.length === 0 && c.notRun.length === 0 &&
  c.conditionals.length === 0 && c.ecoItems.length === 0 && c.envErrors.length === 0 &&
  Number(c.killRate) >= 0.9)

/* ---------- 自证：这个闸门自己会失败吗 ----------
 * 本仓库硬约束：「闸门必须能失败」。一个抓不到缺陷的检查器，
 * 它的「通过」没有意义。所以这里真的去变异 arbitrate，看不变式会不会红。
 *
 * 做法：把 board-verdict.mjs 复制到临时目录，注入一处变异，再跑同一套穷举。
 * 变异要选**能破坏不变式**的那种，不能选无害的（无害变异本来就不该被抓）。
 */
const MUTATIONS = [
  {
    id: 'M1',
    desc: '删掉「必需层未执行 ⇒ 最高 CONDITIONAL」规则（⑤）',
    from: 'if (conditionals.length || notRun.length) {',
    to: 'if (false && (conditionals.length || notRun.length)) {',
    expectViolationKind: 'I2-notrun-passed',
  },
  {
    id: 'M2',
    desc: '删掉「确定性硬伤 ⇒ BLOCKED」规则（③）',
    from: 'if (blockers.length) {\n    return pack(VERDICT.BLOCKED, blockers,',
    to: 'if (false && blockers.length) {\n    return pack(VERDICT.BLOCKED, blockers,',
    expectViolationKind: 'I1-upgrade',
  },
  {
    id: 'M3',
    desc: '自证未达标时放行（把 minKillRate 判断短路）',
    from: 'if (kr === null || !Number.isFinite(kr) || kr < Number(ev.minKillRate)) {',
    to: 'if (false) {',
    expectViolationKind: 'I3-checker-unproven',
  },
]

async function selftest() {
  const os = await import('node:os')
  const fsp = await import('node:fs/promises')
  const bvPath = path.join(ROOT, 'core', 'board-verdict.mjs')
  const orig = await fsp.readFile(bvPath, 'utf8')
  const td = await fsp.mkdtemp(path.join(os.tmpdir(), 'wf4-mut-'))
  const results = []

  for (const m of MUTATIONS) {
    if (!orig.includes(m.from)) {
      results.push({ id: m.id, desc: m.desc, ok: false, detail: '锚点没找到（源码结构变了，请更新变异）' })
      continue
    }
    const mutated = orig.replace(m.from, m.to)
    const dst = path.join(td, `${m.id}.mjs`)
    await fsp.writeFile(dst, mutated, 'utf8')

    let mod
    try {
      mod = await import(pathToFileURL(dst).href + `?v=${Date.now()}`)
    } catch (e) {
      results.push({ id: m.id, desc: m.desc, ok: false, detail: `变异体加载失败：${e.message}` })
      continue
    }

    const kinds = new Set()
    for (const c of combos) {
      let r
      try {
        r = mod.arbitrate({
          fabcheckOrderable: c.fabcheckOrderable, blockers: c.blockers, notRun: c.notRun,
          conditionals: c.conditionals, ecoItems: c.ecoItems, envErrors: c.envErrors,
          minKillRate: 0.9, killRate: c.killRate,
        })
      } catch { continue }
      const rank = RANK[r.verdict]
      const orderable = c.fabcheckOrderable === true
      if (!orderable && rank > RANK[mod.VERDICT.BLOCKED]) kinds.add('I1-upgrade')
      if (c.notRun.length > 0 && r.verdict === mod.VERDICT.VERIFIED) kinds.add('I2-notrun-passed')
      const kr = c.killRate
      if ((kr === null || kr === undefined || Number(kr) < 0.9) &&
          (r.verdict === mod.VERDICT.VERIFIED || r.verdict === mod.VERDICT.CONDITIONAL)) {
        kinds.add('I3-checker-unproven')
      }
    }

    const caught = kinds.has(m.expectViolationKind)
    results.push({
      id: m.id, desc: m.desc, ok: caught,
      detail: caught
        ? `被杀掉（命中 ${[...kinds].join(',') || m.expectViolationKind}）`
        : `没被抓到（命中 ${[...kinds].join(',') || '无'}）—— 说明该不变式对这个变异不敏感`,
    })
  }

  await fsp.rm(td, { recursive: true, force: true })
  return results
}

const selfResults = await selftest()
const selfFailed = selfResults.filter((r) => !r.ok)

/* ---------- 输出 ---------- */
const report = {
  combos: combos.length,
  evaluated,
  violations: violations.length,
  violationSamples: violations.slice(0, 10),
  verdictCounts,
  verifiedReachable,
  verifiedCaseCount: verifiedCases.length,
  verifiedAllClean,
  selftest: selfResults,
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('══════════════════════════════════════════════════════════════════')
  console.log('  WF4 · 穷举验证「只能降级不能升级」不变式')
  console.log('══════════════════════════════════════════════════════════════════')
  console.log(`  输入组合 : ${combos.length}（7 维笛卡尔积，含 undefined 分支）`)
  console.log(`  已评估   : ${evaluated}`)
  console.log('')
  console.log('  结论分布：')
  for (const [k, v] of Object.entries(verdictCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`    ${k.padEnd(20)} ${String(v).padStart(5)}`)
  }
  console.log('')
  console.log(`  I1 fabcheck 不可下单 ⇒ 不得优于 BLOCKED`)
  console.log(`  I2 有 notRun ⇒ 不得 VERIFIED`)
  console.log(`  I3 自证未达标/null ⇒ 不得 VERIFIED/CONDITIONAL`)
  console.log('')
  if (violations.length === 0) {
    console.log('  ✅ 三条不变式在全部组合上无反例')
  } else {
    console.log(`  ❌ 发现 ${violations.length} 个反例：`)
    for (const v of violations.slice(0, 10)) {
      console.log(`     [${v.kind}] ${v.detail}`)
      console.log(`        输入: ${JSON.stringify(v.input)}`)
    }
  }
  console.log('')
  console.log(`  VERIFIED 可达性: ${verifiedReachable ? '可达' : '不可达'}（${verifiedCases.length} 个组合）`)
  if (verifiedCases.length) {
    console.log(`  且这些组合全都是「干净输入」: ${verifiedAllClean ? '是 ✅（没有靠漏判拿到 VERIFIED）' : '否 ❌'}`)
  }
  console.log('')
  console.log('  ── 自证：本闸门自己会不会失败 ──────────────────────────')
  for (const r of selfResults) {
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.id}  ${r.desc}`)
    console.log(`        ${r.detail}`)
  }
  if (!selfFailed.length) {
    console.log(`  ✅ ${selfResults.length} 个变异全部被杀 —— 三条不变式确实敏感，不是空转`)
  } else {
    console.log(`  ❌ ${selfFailed.length} 个变异没被杀 —— 不变式对该类缺陷不敏感`)
  }
  console.log('══════════════════════════════════════════════════════════════════')
}

const ok = violations.length === 0 && (!verifiedReachable || verifiedAllClean) && selfFailed.length === 0
process.exit(ok ? 0 : 1)
