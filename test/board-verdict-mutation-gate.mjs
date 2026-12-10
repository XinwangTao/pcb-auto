#!/usr/bin/env node
// board-verdict-mutation-gate.mjs —— 对**仲裁器源码**做变异：闸门抓得到几个？
//
// ── 这道闸门补的是哪个洞 ──────────────────────────────────────────────
//
// 仓库里已经有两层自证，但它们都不回答「仲裁器本身敏感吗」：
//
//   · `test/board-verdict-gate.mjs --selftest-red` 只把**一条**判据取反，证明那条没写死；
//   · `test/mutation-kill-gate.mjs` 变异的是**设计 JSON**（输入），检查器固定为 design-lint。
//
// 于是存在一个真实盲区：**仲裁器的源码可以被改坏，而闸门照样全绿**。
// 最危险的形状只有一个字符：把 `if (conditionals.length || notRun.length)` 里的
// `|| notRun.length` 删掉，所有测试可能仍然绿（如果它们只测灰区），而
// 「必需层未执行」就再也压不住 CONDITIONAL —— 结论被**升级**，没人改过任何数据。
//
// 这道闸门把「变异检查器源码」这件事做成常备判据：
//   ① 先把 `core/board-verdict.mjs` 原样镜像进临时目录，跑真闸门 ⇒ 必须 0（基线，否则后面全是假的）
//   ② 逐个变异体：只在**一处**替换源码片段 ⇒ 语法必须仍然合法 ⇒ 跑真闸门 ⇒ 必须退 1
//   ③ 而且退 1 必须来自**该抓它的那条断言**（比对 FAIL 行），否则记「理由不符」
//      —— 理由不符比漏杀更隐蔽：它看起来杀掉了，真正该敏感的那条断言可能已经坏了
//
// ── 为什么用「镜像临时目录」而不是给闸门加 `--module` 开关 ─────────────
//
// 给闸门加开关，等于让它能指向**任意**模块 —— 那么「这个变异体会被杀」就可以被
// 「指向一个假的模块」伪造。镜像目录让闸门走它原本的 `ROOT/core/...` 布局，
// 一行开关都不加，被变异的就是它真的会加载的那个文件。
//
// ── 阈值 ──────────────────────────────────────────────────────────────
//
// 与 `mutation-kill-gate.mjs` 同构：单条层面**一条都不许漏**（bad > 0 即红），
// 比率下限只是整体兜底；语料条数下限防止「100% 击杀」来自两三条语料。
// 阈值硬编码，**故意不提供关闭开关**：能被调低的敏感性检查等于没有。
//
// 退出码：0 通过 / 1 有变异体没被预期判据杀死 / 2 环境问题（跑不起、语料失效）。

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const GATE = join(ROOT, 'test', 'board-verdict-gate.mjs')
/** 闸门加载的其余 core 模块：原样镜像，保证变异只发生在被声明的那个文件里。 */
const SUPPORT = ['board-layers.mjs', 'evidence-pack.mjs']

const MIN_KILL_RATE = 0.9
const MIN_CORPUS = 8

/**
 * 变异语料。
 *
 * 每条：`{ name, invariant, find, replace, expect }`
 *   · `find` 必须在源码里**恰好出现一次** —— 否则无法单一归因（语料失效 ⇒ 退 2，不猜）
 *   · `expect` 是正则，必须命中一条 `FAIL ...` 行：证明是**该抓它的那条断言**红了
 *   · `invariant` 是这条变异破坏的不变式，用于报告，不参与判定
 */
const MUTANTS = [
  {
    name: '规则 A 放水：notRun 不再压住结论',
    invariant: '规则 A（必需层未执行 ⇒ 最高 CONDITIONAL）',
    why: '删掉 `|| notRun.length` 一个字，结论就从 CONDITIONAL 升成 VERIFIED —— '
      + '这是本仓库最容易悄悄发生的升级，因为程序不报错，只是变「好」',
    find: 'if (conditionals.length || notRun.length) {',
    replace: 'if (conditionals.length) {',
    expect: /FAIL .*规则 A/,
  },
  {
    name: '失败闭合反转：没给 fabcheck 结论就当可下单',
    invariant: '失败闭合（缺省按不可下单）',
    why: '`!== true` 改成 `=== false`：忘记传参数时从「更保守」变成「更宽松」',
    find: 'if (ev.fabcheckOrderable !== true) {',
    replace: 'if (ev.fabcheckOrderable === false) {',
    expect: /FAIL .*没显式给 fabcheckOrderable/,
  },
  {
    name: '自证未产出当成达标（not_run → pass 的经典形状）',
    invariant: '自证未产出按未达标（killRate=null ⇒ UNVERIFIED_CHECKER）',
    why: '检查器没量出结果时，直接用要求的下限冒充实测值 —— '
      + '「没验证过自己」于是变成一种优势',
    find: 'const kr = (ev.killRate === null || ev.killRate === undefined) ? null : Number(ev.killRate)',
    replace: 'const kr = (ev.killRate === null || ev.killRate === undefined) ? Number(ev.minKillRate) : Number(ev.killRate)',
    expect: /FAIL .*击杀率未产出/,
  },
  {
    name: '优先级表被改（不再严格升序）',
    invariant: '六态优先级顺序',
    why: '把 VERIFIED 的数字调低，`compareSeverity` 的「更好/更差」方向就翻了，'
      + '而所有字符串比对仍然通过',
    find: '  VERIFIED: 5,',
    replace: '  VERIFIED: 4,',
    expect: /FAIL .*严格升序/,
  },
  {
    name: '环境错误不再压过一切',
    invariant: 'ENV_NOT_READY 优先级最高',
    why: '环境没就绪时任何层的结果都不可信；让它被「无硬伤」覆盖，等于给不可信的读数发通行证',
    find: '  if (envErrors.length) {',
    replace: '  if (false && envErrors.length) {',
    expect: /FAIL .*环境错误压过/,
  },
  {
    name: '模型意见能推翻 BLOCKED',
    invariant: '灰区项不得覆盖确定性硬伤',
    why: '灰区项一多就放过硬伤，等于把「我不确定」说成「这板子没问题」',
    find: '  if (blockers.length) {',
    replace: '  if (blockers.length && conditionals.length === 0) {',
    expect: /FAIL .*模型意见不能推翻 BLOCKED/,
  },
  {
    name: 'CONDITIONAL 时把灰区项塞进 reasons',
    invariant: '四通道不合并（reasons 只装确定性阻断原因）',
    why: '混进去之后，读者无法区分「这板子有硬伤」和「这板子要签个字」——'
      + '两个完全不同的下一步动作被压成同一栏',
    find: '    return pack(VERDICT.CONDITIONAL, [],',
    replace: '    return pack(VERDICT.CONDITIONAL, conditionals,',
    expect: /FAIL .*CONDITIONAL 时 reasons 必须为空/,
  },
  {
    name: 'HOLD_FOR_HUMAN_ECO 不再压过 CONDITIONAL',
    invariant: 'HOLD_FOR_HUMAN_ECO 优先于 CONDITIONAL',
    why: '有待人工改版事项时结论变成「带条件放行」，自动写回就会去动人不该自动动的地方',
    find: '  if (humanEco.length) {',
    replace: '  if (false && humanEco.length) {',
    expect: /FAIL .*压过 CONDITIONAL/,
  },
  {
    name: 'notRun 通道被清空（信息消失但结论不变）',
    invariant: '未执行层必须写进 notRun 通道',
    why: '结论还是 CONDITIONAL，但「哪些层没做」在返回体里没了 —— '
      + '读者只剩一个「有条件」，无从知道条件是什么',
    find: '    notRun,\n',
    replace: '    notRun: [],\n',
    expect: /FAIL .*未执行层写进 notRun 通道/,
  },
  {
    name: '层自身出错不算阻断',
    invariant: '证据层采集失败 ⇒ 阻断（不许当成「这层通过」）',
    why: '采集崩了与「采集了没问题」在输出上长得一样；把它从阻断里删掉，'
      + '崩溃就变成了静默通过',
    find: '  for (const item of (ev.layerErrors || [])) reasons.push(`[LAYER_ERROR] ${item}`)',
    replace: '  for (const item of ([])) reasons.push(`[LAYER_ERROR] ${item}`)',
    expect: /FAIL .*证据层自身出错/,
  },
  {
    name: '兜底分支直接报 CONDITIONAL（基准被挪走）',
    invariant: '全干净证据 ⇒ VERIFIED（否则所有「降级」断言失去基准）',
    why: '把兜底改成 CONDITIONAL，表面更保守，但「能不能升级」这条断言就失去参照物，'
      + '整套降级证明随之空转',
    find: '  return pack(VERDICT.VERIFIED, [],',
    replace: '  return pack(VERDICT.CONDITIONAL, [],',
    expect: /FAIL .*这是基准/,
  },
  {
    name: '必需层被悄悄移出必需集（L2 变成 required:false）',
    invariant: '分层表的必需集是真源（未实现 ⇒ 必须进 notRun）',
    why: '把一个 `required: true` 改成 false，结论就自动升到 VERIFIED，'
      + '而**没有任何判据被改过、没有任何数据被改过** —— '
      + '这正是 board-layers.mjs 头注释里点名要防的「免罪符」形状',
    file: 'board-layers.mjs',
    find: "    name: '电气仿真（工作点 / 瞬态，验证节点电压与元件电流断言）',\n"
      + '    implemented: false,\n    required: true,',
    replace: "    name: '电气仿真（工作点 / 瞬态，验证节点电压与元件电流断言）',\n"
      + '    implemented: false,\n    required: false,',
    expect: /FAIL .*L2\/L3\/L4\/L6 都还在/,
  },
  {
    name: '未实现的层被标成已实现（L4 爬电变成 implemented:true）',
    invariant: 'implemented 必须是真话（它决定 notRun 与 IMPLEMENTED_REQUIRED）',
    why: '只要标一下 true，爬电间隙就从「没做过」变成「做过了」——'
      + '没有代码实现、没有一条断言被改，而结论层会把它当成已执行',
    file: 'board-layers.mjs',
    find: "    id: 'L4',\n    name: '电气间隙 / 沿面爬电几何核验',\n    implemented: false,",
    replace: "    id: 'L4',\n    name: '电气间隙 / 沿面爬电几何核验',\n    implemented: true,",
    expect: /FAIL .*L2\/L3\/L4\/L6 都还在/,
  },
]

/**
 * 建一个「镜像仓库」：闸门按它原本的 ROOT/core 布局加载，只让**一个**文件是变异体。
 *
 * `sources` 是各 core 文件的原始源码；`mutated` 是 `{ file, source }`，
 * 镜像里只有它被替换 —— 其余原样，保证「击杀」的唯一归因是那一处改动。
 */
function makeMirror(dir, sources, mutated) {
  mkdirSync(join(dir, 'core'), { recursive: true })
  mkdirSync(join(dir, 'test'), { recursive: true })
  for (const [f, src] of Object.entries(sources)) {
    writeFileSync(join(dir, 'core', f), f === mutated.file ? mutated.source : src, 'utf8')
  }
  writeFileSync(join(dir, 'test', 'board-verdict-gate.mjs'), readFileSync(GATE))
  return join(dir, 'test', 'board-verdict-gate.mjs')
}

/** 跑真闸门，返回 {code, out}。崩溃归 2（没量成），不归 1。 */
function runGate(gatePath, cwd) {
  try {
    const out = execFileSync(process.execPath, [gatePath], { cwd, encoding: 'utf8', timeout: 120000 })
    return { code: 0, out: String(out) }
  } catch (e) {
    return {
      code: (e && e.status) == null ? 2 : e.status,
      out: String((e && e.stdout) || '') + String((e && e.stderr) || ''),
    }
  }
}

/** 语法必须仍然合法。语法错会让闸门退 1，那会被误记成「击杀」—— 这是假绿。 */
function syntaxOk(dir, file) {
  const target = join(dir, 'core', file)
  try {
    execFileSync(process.execPath, ['--check', target], { encoding: 'utf8', timeout: 30000 })
    return { ok: true }
  } catch (e) {
    return { ok: false, out: String((e && e.stdout) || '') + String((e && e.stderr) || '') }
  }
}

/** 变异体默认打的是仲裁器本身；分层表的变异必须显式声明 `file`。 */
const DEFAULT_TARGET = 'board-verdict.mjs'

function main() {
  /*
   * 一次读齐所有可能被变异的 core 文件。
   * 只读一次是有意的：镜像里那条「其余文件原样」必须真的是**同一个快照**，
   * 否则一次运行里可能混进两个不同版本的 board-layers.mjs。
   */
  const sources = {}
  try {
    for (const f of [DEFAULT_TARGET, ...SUPPORT]) sources[f] = readFileSync(join(ROOT, 'core', f), 'utf8')
  } catch (e) {
    console.error(`  环境问题：读不到 core 源码（${(e && e.message) || e}）`)
    process.exit(2)
  }

  /*
   * 语料失效是**环境问题**，不是「检查器不敏感」。
   * 源码被重构后 `find` 找不到 / 出现多次，变异就无法单一归因 ——
   * 这时报 1 会让人去改仲裁器，而真正该修的是语料。
   */
  const corpusProblems = []
  for (const m of MUTANTS) {
    const file = m.file || DEFAULT_TARGET
    const src = sources[file]
    if (src === undefined) { corpusProblems.push(`${m.name}：声明的 file「${file}」不在镜像清单里`); continue }
    const hits = src.split(m.find).length - 1
    if (hits !== 1) corpusProblems.push(`${m.name}：find 在 ${file} 里出现 ${hits} 次（必须恰好 1 次）`)
    else if (m.find === m.replace) corpusProblems.push(`${m.name}：replace 与 find 相同（空变异）`)
  }
  if (corpusProblems.length) {
    console.error('\n  环境问题：变异语料与被测源码不再匹配（这是语料问题，不是检查器问题）')
    for (const p of corpusProblems) console.error(`    · ${p}`)
    console.error('  修语料：让每条 find 在它声明的那个 core 文件里恰好出现一次。')
    process.exit(2)
  }

  const tmp = mkdtempSync(join(tmpdir(), 'bvmk-'))
  try {
    console.log('\n=== 板级结论仲裁器 · 源码变异击杀率 ===\n')

    // ── 0. 基线必须真的绿，否则后面的「击杀」全是假的 ───────────────
    const baseDir = join(tmp, 'base')
    const baseGate = makeMirror(baseDir, sources, { file: DEFAULT_TARGET, source: sources[DEFAULT_TARGET] })
    const base = runGate(baseGate, baseDir)
    if (base.code !== 0) {
      console.error(`  ✗ 未变异的镜像树跑闸门都不绿（exit=${base.code}）—— 变异结果无意义`)
      console.error(base.out.split('\n').slice(-12).map((l) => '    ' + l).join('\n'))
      process.exit(2)
    }
    console.log('  ok   基线：未变异的镜像树跑真闸门 ⇒ 0（变异可从它单一归因）')

    // ── 1. 逐条变异 ────────────────────────────────────────────────
    const killed = []
    const missed = []
    const wrongReason = []

    for (let i = 0; i < MUTANTS.length; i++) {
      const m = MUTANTS[i]
      const file = m.file || DEFAULT_TARGET
      const dir = join(tmp, `mut-${i}`)
      const mutated = sources[file].split(m.find).join(m.replace)
      if (mutated === sources[file]) {
        wrongReason.push({ ...m, note: '变异没有改变源码（语料是空的）' })
        continue
      }
      const gatePath = makeMirror(dir, sources, { file, source: mutated })
      const syn = syntaxOk(dir, file)
      if (!syn.ok) {
        // 语法错的变异体必然会「退 1」，但那是解析器在报错，不是判据在发现缺陷
        wrongReason.push({ ...m, note: `变异体语法不合法（这是假击杀）：${syn.out.split('\n')[0].slice(0, 80)}` })
        continue
      }

      const r = runGate(gatePath, dir)
      if (r.code === 0) { missed.push({ ...m, note: '闸门仍然全绿 —— 这条不变式没有被钉住' }); continue }
      if (r.code === 2) { wrongReason.push({ ...m, note: '闸门退 2（没量成），不能算击杀' }); continue }
      if (!m.expect.test(r.out)) {
        const failLines = r.out.split('\n').filter((l) => l.includes('FAIL'))
        wrongReason.push({
          ...m,
          note: `退 1 但理由不符预期 ${m.expect}：${(failLines[0] || '(无 FAIL 行)').trim().slice(0, 100)}`,
        })
        continue
      }
      killed.push(m)
      console.log(`  ok   击杀：${m.name}`)
      console.log(`        不变式 ${m.invariant}`)
    }

    // ── 2. 击杀率 ─────────────────────────────────────────────────
    const total = MUTANTS.length
    const rate = killed.length / total
    const pct = (rate * 100).toFixed(1)

    console.log('')
    console.log(`  变异语料 ${total} 条 · 击杀 ${killed.length} · 漏杀 ${missed.length} · 理由不符/假击杀 ${wrongReason.length}`)
    console.log(`  击杀率 ${killed.length}/${total} = ${pct}%（下限 ${(MIN_KILL_RATE * 100).toFixed(0)}%）`)
    console.log('')

    if (missed.length) {
      console.log('  漏杀（改动仲裁器源码，闸门没发现）：')
      for (const m of missed) console.log(`    · ${m.name} —— 破坏「${m.invariant}」`)
    }
    if (wrongReason.length) {
      console.log('  理由不符 / 假击杀（退了 1，但不是该抓它的判据抓的）：')
      for (const m of wrongReason) console.log(`    · ${m.name} —— ${m.note}`)
    }

    const bad = missed.length + wrongReason.length

    if (total < MIN_CORPUS) {
      console.error(`\n✗ 变异语料只有 ${total} 条（下限 ${MIN_CORPUS}）—— 分母太小，击杀率不构成证据`)
      process.exit(1)
    }

    /*
     * 两条判据，分工明确（与 mutation-kill-gate 同构）：
     *   · `bad > 0`    —— 单条层面：漏杀 / 理由不符，一条都不许有
     *   · `rate < MIN` —— 整体层面：多条同时坏掉时把比率压下去
     */
    if (bad > 0 || rate < MIN_KILL_RATE) {
      console.error(`\n✗ 击杀率 ${pct}%（${killed.length}/${total}），${bad} 条变异未被**预期判据**抓到`)
      console.error('  一个抓不到已知缺陷的仲裁器，它的 CONDITIONAL / VERIFIED 没有意义。')
      console.error('  修判据或修语料，不要调阈值。')
      process.exit(1)
    }

    console.log(`板级结论仲裁器变异击杀率：${killed.length}/${total} = ${pct}%（每条都由**预期的那条判据**抓到）`)
    process.exit(0)
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 尽力清理 */ }
  }
}

main()
