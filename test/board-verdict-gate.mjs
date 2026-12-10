#!/usr/bin/env node
// board-verdict-gate.mjs —— 板级结论仲裁器的六条不变式。
//
// ── 这道闸门守的是什么 ────────────────────────────────────────────
//
// `core/board-verdict.mjs` 得出结论，而**结论是最容易被悄悄放水的地方**。
// 六个状态里，把 CONDITIONAL 判成 VERIFIED 只需要删掉一个 `|| notRun.length`，
// 而那样改了之后，程序行为看起来「更好了」—— 没有任何东西会报错。
//
// 所以这里逐条钉住：
//
//   ① **优先级顺序**与文档一致（含 BLOCKED 压过 HOLD_FOR_HUMAN_ECO）
//   ② **只能降级，永不升级**（穷举证据组合；这是与 fabcheck 单一权威共存的前提）
//   ③ **规则 A**：必需层未执行 ⇒ 最高 CONDITIONAL
//   ④ **失败闭合**：没显式说 fabcheck 可下单 ⇒ 当不可下单
//   ⑤ **自证未产出**（killRate=null）⇒ UNVERIFIED_CHECKER，不是通过
//   ⑥ **四通道不合并**：reasons 只装确定性阻断原因；CONDITIONAL/VERIFIED/HOLD 时为空
//   ⑦ **层自身出错**（采集崩溃 / 层崩溃）⇒ BLOCKED，不许被当成「这层没问题」
//      —— 这条是 `board-verdict-mutation-gate.mjs` 的「层错误不算阻断」变异体
//      暴露出来的真实盲区：以前删掉 layerErrors 那一行，本闸门全绿
//
// 另外钉住证据包的**原子性**与**完整性校验**（半成品证据包比没有更糟）。
//
// 退出码：0 通过 / 1 有不变式被破坏 / 2 环境问题。
// `--selftest-red`：把「规则 A」取反，期望观察到红（证明这条断言不是恒真）。

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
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

let arbitrate
let VERDICT
let PRIORITY
let compareSeverity
let LAYERS
let requiredNotRun
let pack
try {
  const bv = await import(pathToFileURL(join(ROOT, 'core', 'board-verdict.mjs')).href)
  const bl = await import(pathToFileURL(join(ROOT, 'core', 'board-layers.mjs')).href)
  pack = await import(pathToFileURL(join(ROOT, 'core', 'evidence-pack.mjs')).href)
  arbitrate = bv.arbitrate
  VERDICT = bv.VERDICT
  PRIORITY = bv.PRIORITY
  compareSeverity = bv.compareSeverity
  LAYERS = bl.LAYERS
  requiredNotRun = bl.requiredNotRun
} catch (e) {
  console.error(`  环境问题：加载 core 模块失败（${(e && e.message) || e}）`)
  process.exit(2)
}
for (const [n, f] of [['arbitrate', arbitrate], ['compareSeverity', compareSeverity]]) {
  if (typeof f !== 'function') { console.error(`  环境问题：${n} 不是函数 —— 契约变了`); process.exit(2) }
}

console.log('\n=== 板级结论仲裁器闸门 ===\n')

/** 一份「什么都好」的证据：环境就绪、自证达标、无硬伤、无灰区、无未执行层。 */
const CLEAN = {
  envErrors: [],
  minKillRate: 0.9,
  killRate: 0.95,
  blockers: [],
  ecoItems: [],
  conditionals: [],
  notRun: [],
  fabcheckOrderable: true,
  layerErrors: [],
}

// ── ① 优先级顺序 ──────────────────────────────────────────────────
{
  const order = ['ENV_NOT_READY', 'UNVERIFIED_CHECKER', 'BLOCKED', 'HOLD_FOR_HUMAN_ECO', 'CONDITIONAL', 'VERIFIED']
  check('六态齐全且 PRIORITY 的键与 VERDICT 一致',
    order.every((k) => VERDICT[k] === k) && Object.keys(PRIORITY).length === order.length,
    `VERDICT=${Object.keys(VERDICT)} PRIORITY=${Object.keys(PRIORITY)}`)
  const ascending = order.every((k, i) => i === 0 || PRIORITY[k] > PRIORITY[order[i - 1]])
  check('★ PRIORITY 严格升序（与文档里的优先级列表同序）', ascending,
    order.map((k) => `${k}=${PRIORITY[k]}`).join(' '))

  // 「什么都好」必须真的走到 VERIFIED —— 否则下面所有「能不能升级」的断言就没基准
  const clean = arbitrate(CLEAN)
  check('★ 全干净证据 ⇒ VERIFIED（这是基准，没有它下面的降级断言无意义）',
    clean.verdict === VERDICT.VERIFIED, clean.verdict)

  // 环境错误压过一切
  const envBoom = arbitrate({ ...CLEAN, envErrors: ['EDA 未连接'], blockers: ['炸了'], killRate: 0 })
  check('★ 环境错误压过阻断与自证（环境没就绪时任何结论都无意义）',
    envBoom.verdict === VERDICT.ENV_NOT_READY, envBoom.verdict)

  // 自证未达标压过阻断，但**硬伤必须一并列出**（不隐瞒）
  const unverified = arbitrate({ ...CLEAN, killRate: 0.1, blockers: ['真硬伤'] })
  check('★ 自证未达标 ⇒ UNVERIFIED_CHECKER（压过 BLOCKED）',
    unverified.verdict === VERDICT.UNVERIFIED_CHECKER, unverified.verdict)
  check('   └ 且不隐瞒硬伤（reasons 里仍有它）',
    unverified.reasons.some((r) => r.includes('真硬伤')),
    JSON.stringify(unverified.reasons))

  // BLOCKED 压过 HOLD_FOR_HUMAN_ECO
  const both = arbitrate({ ...CLEAN, blockers: ['硬伤'], ecoItems: ['要人工改'] })
  check('★ BLOCKED 压过 HOLD_FOR_HUMAN_ECO',
    both.verdict === VERDICT.BLOCKED, both.verdict)
  check('   └ 且 humanEco 原样保留（不因结论更高而丢弃）',
    both.humanEco.length === 1 && both.humanEco[0] === '要人工改', JSON.stringify(both.humanEco))

  // HOLD 压过 CONDITIONAL
  const hold = arbitrate({ ...CLEAN, ecoItems: ['要人工改'], conditionals: ['灰区'] })
  check('★ HOLD_FOR_HUMAN_ECO 压过 CONDITIONAL', hold.verdict === VERDICT.HOLD_FOR_HUMAN_ECO, hold.verdict)
}

// ── ② 只能降级，永不升级（穷举组合）────────────────────────────────
{
  /*
   * 这是与「fabcheck 是唯一权威」共存的前提。
   * 做法：从 CLEAN 出发，逐个/成对加入各类坏证据，断言结论**不优于** CLEAN 的结论，
   * 且**不优于**只加其中一项时的结论。
   */
  const PERTURB = {
    环境错误: { envErrors: ['x'] },
    自证未产出: { killRate: null },
    自证不达标: { killRate: 0.1 },
    阻断: { blockers: ['b'] },
    层错误: { layerErrors: ['e'] },
    人工改版: { ecoItems: ['h'] },
    灰区: { conditionals: ['c'] },
    未执行层: { notRun: ['n'] },
    fabcheck不可下单: { fabcheckOrderable: false },
  }
  const keys = Object.keys(PERTURB)
  let violations = []
  let compared = 0

  for (const a of keys) {
    const single = arbitrate({ ...CLEAN, ...PERTURB[a] })
    if (compareSeverity(single.verdict, VERDICT.VERIFIED) > 0) {
      violations.push(`单独加「${a}」反而升级到 ${single.verdict}`)
    }
    for (const b of keys) {
      if (a === b) continue
      // 合并顺序无关：两种加法必须给出同一结论
      const ab = arbitrate({ ...CLEAN, ...PERTURB[a], ...PERTURB[b] })
      const ba = arbitrate({ ...CLEAN, ...PERTURB[b], ...PERTURB[a] })
      compared++
      if (ab.verdict !== ba.verdict) violations.push(`「${a}」+「${b}」的加法顺序影响结论`)
      // 加了更多证据不许比只加一项更好
      if (compareSeverity(ab.verdict, single.verdict) > 0) {
        violations.push(`「${a}」+「${b}」(${ab.verdict}) 优于只加「${a}」(${single.verdict})`)
      }
    }
  }

  check('★ 加入更多坏证据绝不会让结论变好（穷举 ' + compared + ' 种组合，含加法顺序无关）',
    violations.length === 0, violations.slice(0, 4).join('；'))

  // 反向锚点：必须真的能降级，否则上面那条是空转（全返回 ENV 也能全过）
  const anything = keys.map((k) => arbitrate({ ...CLEAN, ...PERTURB[k] }).verdict)
  check('   └ 且各类坏证据确实产生了**不同**结论（否则上面的断言在空转）',
    new Set(anything).size >= 4, `只出现 ${new Set(anything).size} 种结论：${[...new Set(anything)].join(',')}`)
}

// ── ③ 规则 A ──────────────────────────────────────────────────────
{
  const withNotRun = arbitrate({ ...CLEAN, notRun: ['L2 未实现'] })
  const got = withNotRun.verdict
  // ★ 这条在 --selftest-red 下被故意取反
  const ruleAHolds = got === VERDICT.CONDITIONAL
  check('★ 规则 A：必需层未执行 ⇒ 最高 CONDITIONAL（不许 VERIFIED）',
    SELFTEST_RED ? !ruleAHolds : ruleAHolds, `got=${got}`)
  if (!SELFTEST_RED) {
    check('   └ 且未执行层写进 notRun 通道（不是折进 reasons）',
      withNotRun.notRun.length === 1 && withNotRun.reasons.length === 0,
      `notRun=${withNotRun.notRun.length} reasons=${withNotRun.reasons.length}`)
  }

  /*
   * 现状校验：pcb-auto 至今没有 L2/L3/L4/L6。
   * 如果 requiredNotRun() 返回空，就说明有人把必需层悄悄从表里删了 ——
   * 那会让结论自动升到 VERIFIED，而**没有任何判据被改**。
   */
  const rn = requiredNotRun()
  check('★ 现状：仍有必需层未实现（否则结论会被自动升成 VERIFIED）',
    rn.length > 0, 'requiredNotRun() 为空 —— 是这些层真的做完了，还是被从表里删了？')
  const mustHave = ['L2', 'L3', 'L4', 'L6']
  const missingFromNotRun = mustHave.filter((id) => !rn.some((s) => s.startsWith(id)))
  check('   └ 且 L2/L3/L4/L6 都还在「未实现」名单里（电气仿真/降额/爬电/板级自证）',
    missingFromNotRun.length === 0,
    `这些层不在 notRun 里了：${missingFromNotRun.join(',')} —— 确认是真的实现了还是被删了`)
  console.log(`       （当前未执行的必需层：${rn.map((s) => s.slice(0, 2)).join(', ')}）`)

  // 分层表自身的完整性
  check('每层都有 id/name/implemented/required/why，且 why 非空',
    LAYERS.every((l) => l.id && l.name && typeof l.implemented === 'boolean'
      && typeof l.required === 'boolean' && l.why && l.why.length > 8),
    '有层的字段缺失或 why 太短（why 是「为什么必需」的唯一记录）')
}

// ── ④ 失败闭合 ────────────────────────────────────────────────────
{
  const missing = arbitrate({ ...CLEAN, fabcheckOrderable: undefined })
  check('★ 没显式给 fabcheckOrderable ⇒ 当不可下单（BLOCKED）',
    missing.verdict === VERDICT.BLOCKED, missing.verdict)
  check('   └ 且说明这是失败闭合，不是「检出问题」',
    missing.reasons.some((r) => /失败闭合/.test(r)), JSON.stringify(missing.reasons).slice(0, 160))
  const explicitFalse = arbitrate({ ...CLEAN, fabcheckOrderable: false })
  check('明确 false 也 BLOCKED', explicitFalse.verdict === VERDICT.BLOCKED, explicitFalse.verdict)
  const truthy = arbitrate({ ...CLEAN, fabcheckOrderable: 'yes' })
  check('★ 只有严格 true 才算可下单（"yes" 这类真值不放行）',
    truthy.verdict === VERDICT.BLOCKED, truthy.verdict)
}

// ── ⑤ 层自身出错不许被当成通过 ────────────────────────────────────
{
  /*
   * 这一组是补上来的，来源是一次**真实的漏杀**：变异体把
   * `for (const item of (ev.layerErrors || [])) reasons.push(...)` 改成空循环，
   * 本闸门仍然全绿 —— 因为「层采集崩溃」与「层采集完没问题」在结论上无法区分了。
   *
   * 这类错最危险：层的**采集**崩了，输出里没有任何「失败」字样，读者只会看到
   * 「没有硬伤」。所以必须单独钉：崩溃 ⇒ 阻断，且原文进 reasons（可归因到哪一层）。
   */
  const layerBoom = arbitrate({ ...CLEAN, layerErrors: ['L2 采集崩溃'] })
  check('★ 证据层自身出错 ⇒ BLOCKED（崩溃不等于「这层没问题」）',
    layerBoom.verdict === VERDICT.BLOCKED, layerBoom.verdict)
  check('   └ 且层错误原文进 reasons（能归因到哪一层炸了）',
    layerBoom.reasons.some((r) => /L2 采集崩溃/.test(r)), JSON.stringify(layerBoom.reasons).slice(0, 140))
}

// ── ⑥ 自证未产出按未达标 ──────────────────────────────────────────
{
  const noKill = arbitrate({ ...CLEAN, killRate: null })
  check('★ 击杀率未产出（null）⇒ UNVERIFIED_CHECKER，不是通过',
    noKill.verdict === VERDICT.UNVERIFIED_CHECKER, noKill.verdict)
  const noRequirement = arbitrate({ ...CLEAN, minKillRate: null, killRate: null })
  check('不要求自证时（minKillRate=null）不因缺击杀率降级',
    noRequirement.verdict === VERDICT.VERIFIED, noRequirement.verdict)
  const nan = arbitrate({ ...CLEAN, killRate: NaN })
  check('NaN 击杀率按未产出处理（不许 Number 比较漏过去）',
    nan.verdict === VERDICT.UNVERIFIED_CHECKER, nan.verdict)
}

// ── ⑦ 四通道不合并 ────────────────────────────────────────────────
{
  const cases = [
    ['CONDITIONAL', { conditionals: ['灰区'] }],
    ['VERIFIED', {}],
    ['HOLD_FOR_HUMAN_ECO', { ecoItems: ['eco'] }],
  ]
  for (const [want, extra] of cases) {
    const d = arbitrate({ ...CLEAN, ...extra })
    check(`★ ${want} 时 reasons 必须为空（阻断原因不许混进灰区/人工项）`,
      d.verdict === want && d.reasons.length === 0,
      `verdict=${d.verdict} reasons=${JSON.stringify(d.reasons).slice(0, 100)}`)
  }
  // 四个通道都在任何结论下原样保留
  const all = arbitrate({ ...CLEAN, blockers: ['b'], ecoItems: ['e'], conditionals: ['c'], notRun: ['n'] })
  check('★ BLOCKED 时 humanEco / conditionals / notRun 仍原样保留（不因结论更高而丢弃）',
    all.humanEco.length === 1 && all.conditionals.length === 1 && all.notRun.length === 1,
    `eco=${all.humanEco.length} cond=${all.conditionals.length} notRun=${all.notRun.length}`)

  // 模型意见只能进 conditionals，不许升成阻断、不许推翻阻断
  const modelSaysBad = arbitrate({ ...CLEAN, conditionals: ['模型认为有问题'] })
  check('★ 模型意见不能升成 BLOCKED（那是把「不确定」说成「板子坏了」）',
    modelSaysBad.verdict === VERDICT.CONDITIONAL, modelSaysBad.verdict)
  const modelSaysFine = arbitrate({ ...CLEAN, blockers: ['真硬伤'], conditionals: ['模型认为没问题'] })
  check('★ 模型意见不能推翻 BLOCKED', modelSaysFine.verdict === VERDICT.BLOCKED, modelSaysFine.verdict)
}

// ── ⑧ 证据包：原子性 + 完整性 ────────────────────────────────────
{
  const tmp = mkdtempSync(join(tmpdir(), 'bvpack-'))
  try {
    const clean = arbitrate({ ...CLEAN, notRun: ['L2 未实现'] })
    const evidence = { board: 'synthetic', killRate: 0.95 }

    // 正常写
    const dir = join(tmp, 'pack1')
    const w = pack.writeEvidencePack({ dir, decision: clean, evidence, inputs: [], now: new Date('2026-12-08T00:00:00Z') })
    check('证据包写得成功', w.ok === true, w.error)
    if (w.ok) {
      check('   └ 三个文件都在（verdict / 证书 / 清单）',
        ['verdict.json', 'VERDICT_CERTIFICATE.md', 'evidence_manifest.json'].every((f) => existsSync(join(dir, f))),
        w.files.join(','))
      const cert = readFileSync(join(dir, 'VERDICT_CERTIFICATE.md'), 'utf8')
      check('★ 证书写明了「这份结论没有覆盖什么」（读者最容易信过头）',
        /没有做电气仿真/.test(cert) && /没有做器件降额/.test(cert),
        '证书缺「未覆盖范围」一节')
      check('★ 证书说明了完整性边界（哈希不能防整体重生成）',
        /不能.*防止整体重新生成|没有.*数字签名/.test(cert),
        '证书让读者误以为有签名级保证')
      check('   且四个通道在证书里分开列（不合并成「原因」一栏）',
        /确定性阻断原因/.test(cert) && /需人工改版/.test(cert)
        && /灰区项/.test(cert) && /必需但未执行的层/.test(cert),
        '证书合并了通道')

      // 校验
      const v = pack.verifyEvidencePack(dir)
      check('★ 刚写的证据包能自校验通过', v.ok === true, JSON.stringify(v.mismatches || v.error))

      // 篡改检测
      appendFileSync(join(dir, 'verdict.json'), ' ')
      const v2 = pack.verifyEvidencePack(dir)
      check('★ 改一个字节 ⇒ 校验失败（清单不是装饰）', v2.ok === false && v2.mismatches.length > 0,
        JSON.stringify(v2))

      // 加文件检测
      const dir2 = join(tmp, 'pack2')
      pack.writeEvidencePack({ dir: dir2, decision: clean, evidence, inputs: [], now: new Date('2026-12-08T00:00:00Z') })
      writeFileSync(join(dir2, 'sneaked.json'), '{}', 'utf8')
      const v3 = pack.verifyEvidencePack(dir2)
      check('★ 清单之外多出的文件也要被发现（只查「清单里的还在」会让「添加」逃过检查）',
        v3.ok === false && v3.extra.length > 0, JSON.stringify(v3))
    }

    // 拒绝覆盖
    const w2 = pack.writeEvidencePack({ dir: join(tmp, 'pack1'), decision: clean, evidence, inputs: [], now: new Date() })
    check('★ 目标已存在时拒绝覆盖（证据包是「一次裁定的快照」）',
      w2.ok === false && /拒绝覆盖/.test(w2.error || ''), w2.error)

    // 原子性：失败时目标目录**不存在**（不是「存在但残缺」）
    const badDir = join(tmp, 'pack-bad')
    const w3 = pack.writeEvidencePack({ dir: badDir, decision: null, evidence, inputs: [] })
    check('★ 失败时不留半成品（目标目录不存在，而不是残缺目录）',
      w3.ok === false && !existsSync(badDir), `ok=${w3.ok} exists=${existsSync(badDir)}`)
    check('   └ 且临时目录也被清掉（不堆垃圾）',
      !existsSync(`${badDir}.tmp-${process.pid}`), '临时目录残留')
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 尽力清理 */ }
  }
}

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（规则 A 这条判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 规则 A 取反后仍然绿 —— 这条断言在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 板级结论的某条不变式被破坏了`)
  process.exit(1)
}
console.log('板级结论闸门：六态优先级 / 只能降级 / 规则 A / 失败闭合 / 自证未产出不算过 / 四通道不合并 / 证据包原子且可校验')
process.exit(0)
