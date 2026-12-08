#!/usr/bin/env node
// mutation-kill-gate.mjs —— 检查器的**变异击杀率**：给它已知缺陷，它抓到几个？
//
// ── 为什么这道闸门比 --selftest-red 更强 ────────────────────────────
//
// `--selftest-red` 只回答一个布尔问题：「把某一条判据取反，它会不会红」。
// 它证明**那一条**没写死，但证明不了检查器整体有敏感度：
// 一个只认真空输入的检查器，`--selftest-red` 也能让它「红」（因为语料是空的）。
//
// 击杀率回答的是另一个问题：**在 N 个已知缺陷里，它抓到了几个**。
//   · 0 个        ⇒ 检查器是瞎的
//   · 抓到一部分 ⇒ 有敏感度，但覆盖面已知地缺
//   · 全抓到      ⇒ 对**这批**变异有敏感度（不代表对没列出的缺陷也敏感）
//
// 这个思路吸收自 BoardProof 的 L6（内存变异自证）。它那边对整块板的证据做变异，
// 这里先落在最便宜、最该先有的一处：**设计 JSON 的构建前检查器**（design-lint）。
//
// ── 关键设计：每个变异必须声明「应当被哪一条判据抓到」────────────────
//
// 只验「退 1」是不够的：一个变异可能被**不相干**的判据顺手拦下（比如它顺手造成
// 了网络不闭合），于是击杀被记成功，而真正该抓它的那条判据其实是坏的。
//
// 所以每个变异都带 `expect`（正则）。命中 `expect` 才算击杀；
// 退 1 但**没命中**，记为 `wrong_reason`（比漏杀更隐蔽，因为它看起来是杀掉了）。
//
// ── 阈值 ────────────────────────────────────────────────────────────
//
// 击杀率下限写在下面 `MIN_KILL_RATE`。它是**硬编码**的，不从别处读、没有关闭开关：
// 一个能被「调低阈值」关掉的敏感性检查，等于没有。
//
// 退出码：0 通过 / 1 击杀率不足或有错杀 / 2 环境问题。

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const LINT = join(ROOT, 'scripts', 'design-lint.js')

/**
 * 击杀率下限（**附加**门槛，不是唯一门槛）。
 *
 * 真正起作用的是下面那条更严的规则：**漏杀或理由不符，一条都不许有**。
 * 这条下限只在两种情况下才会成为约束：
 *   · 语料变大后，「理由不符」的条数多到把比率压下去（说明多条判据同时坏了）
 *   · 有人把语料缩小 —— 那会让比率看起来还是 100%，但覆盖面已经没了，
 *     所以它必须与「语料条数」一起看（下面会断言语料不少于 MIN_CORPUS）。
 *
 * 为什么不是 1.0：见上面。**这不是宽容，是分工** —— 单条靠「一条不许漏」，
 * 整体靠比率，两个判据各有各要抓的东西。
 *
 * 故意不提供 CLI 开关：能被关掉的敏感性检查等于没有。
 */
const MIN_KILL_RATE = 0.9

/**
 * 语料条数下限。
 *
 * 没有这条，「击杀率 100%」这个数字可以被一条语料满足 —— 而那是一个
 * 无法与「检查器真的敏感」区分的读数（`0/0` 读成 100% 是同一类错误的另一种形状）。
 */
const MIN_CORPUS = 10

/**
 * 一个基线设计：能通过 lint 的最小真实设计（用目录里真实存在的料号）。
 * 所有变异都从它出发 —— 这样「变异造成的失败」才有唯一归因。
 */
const BASE = {
  name: 'mutation-baseline',
  friendly: '变异基线',
  boardWidthMil: 1200,
  boardHeightMil: 900,
  components: [
    { des: 'R1', lcsc: 'C11702', value: '1k' },
    { des: 'C1', lcsc: 'C14663', value: '100nF' },
    { des: 'H1', lcsc: 'C9900192758' },
  ],
  connections: [
    ['R1', '1', '3V3'], ['R1', '2', 'GND'],
    ['C1', '1', '3V3'], ['C1', '2', 'GND'],
    ['H1', '1', '3V3'], ['H1', '2', 'GND'],
  ],
}

/**
 * 变异语料。
 *
 * 每条：`{ name, why, mutate(base) -> design, expect }`
 * `expect` 是**能证明「正确的判据抓到了它」**的正则，不是随便一条失败信息。
 */
const MUTATIONS = [
  {
    name: '位号重复',
    why: '两块不同的料被写成同一个位号，全网表会串在一起',
    mutate: (d) => { d.components[1].des = d.components[0].des; return d },
    expect: /位号重复/,
  },
  {
    name: '引脚号不存在（无源件上写第 3 脚）',
    why: '封装映射错误的典型症状；DRC 只查几何，查不出来',
    mutate: (d) => { d.connections[0][1] = '3'; return d },
    expect: /引脚「3」不存在/,
  },
  {
    name: '排针脚号超出（8P 写第 9 脚）',
    why: '推导出的排针脚数必须真的用于校验，而不是只用于显示',
    mutate: (d) => { d.connections[4][1] = '9'; return d },
    expect: /引脚「9」不存在/,
  },
  {
    name: '网络只连一个引脚（半截网络）',
    why: '标了网名却没有对端，等于悬空 —— 最容易看漏的一类',
    mutate: (d) => { d.connections[0][2] = 'ORPHAN'; return d },
    expect: /只连了 1 个引脚/,
  },
  {
    name: '引用不存在的位号',
    why: '复制粘贴改漏一个位号，EDA 会创建一颗幽灵器件',
    mutate: (d) => { d.connections.push(['R99', '1', 'GND']); return d },
    expect: /不存在的位号 R99/,
  },
  {
    name: '料号为空',
    why: '没料号就无法在 EDA 里解析器件，但它不会自己报错',
    mutate: (d) => { d.components[0].lcsc = ''; return d },
    expect: /缺 lcsc/,
  },
  {
    name: '位号为空',
    why: '空位号会产生一堆无法区分的网络',
    mutate: (d) => { d.components[2].des = ''; return d },
    expect: /缺 des/,
  },
  {
    name: '器件完全没接线',
    why: '放上去忘了连，看起来像块板，实际是个装饰',
    mutate: (d) => {
      d.connections = d.connections.filter((c) => c[0] !== 'C1')
      return d
    },
    expect: /C1 一个引脚都没接/,
  },
  {
    name: 'connections 不是数组',
    why: '手写 JSON 最常见的结构错',
    mutate: (d) => { d.connections = {}; return d },
    expect: /connections 必须是数组/,
  },
  {
    name: '板框尺寸为负',
    why: '负数板框在 EDA 里会得到无法解释的失败',
    mutate: (d) => { d.boardWidthMil = -100; return d },
    expect: /必须是正数/,
  },
  {
    name: '网络名为空',
    why: '空网名会把本来无关的引脚并到同一个网',
    mutate: (d) => { d.connections[0][2] = ''; return d },
    expect: /网名为空/,
  },
  {
    name: '整个 components 为空',
    why: '空板不是「全部通过」，是没有可检查对象',
    mutate: (d) => { d.components = []; d.connections = []; return d },
    expect: /components 为空/,
  },
]

/** 跑 lint，返回 {code, out}。崩溃归 2（没量成），不归 1。 */
function runLint(file) {
  try {
    const out = execFileSync(process.execPath, [LINT, file], { cwd: ROOT, encoding: 'utf8', timeout: 60000 })
    return { code: 0, out: String(out) }
  } catch (e) {
    return {
      code: (e && e.status) == null ? 2 : e.status,
      out: String((e && e.stdout) || '') + String((e && e.stderr) || ''),
    }
  }
}

const clone = (o) => JSON.parse(JSON.stringify(o))

function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'mutkill-'))
  const write = (name, obj) => {
    const p = join(tmp, name)
    writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8')
    return p
  }

  try {
    console.log('\n=== 检查器变异击杀率 ===\n')

    // ── 0. 基线必须真的绿，否则后面的「击杀」全是假的 ─────────────
    const basePath = write('base.json', BASE)
    const base = runLint(basePath)
    if (base.code !== 0) {
      console.error(`  ✗ 基线设计本身没通过 lint（exit=${base.code}）—— 变异结果无意义`)
      console.error(base.out.split('\n').slice(0, 12).map((l) => '    ' + l).join('\n'))
      process.exit(2)
    }
    console.log('  ok   基线设计通过 lint（变异可从它单一归因）')

    // ── 1. 逐条变异 ───────────────────────────────────────────────
    const killed = []
    const missed = []
    const wrongReason = []

    for (const m of MUTATIONS) {
      let design
      try {
        design = m.mutate(clone(BASE))
      } catch (e) {
        wrongReason.push({ ...m, note: `mutate 自己抛错：${e && e.message}` })
        continue
      }
      // 变异必须真的改变了设计，否则这条变异是空的（语料 bug，不是检查器 bug）
      if (JSON.stringify(design) === JSON.stringify(BASE)) {
        wrongReason.push({ ...m, note: '变异没有改变设计（语料是空的）' })
        continue
      }

      const p = write(`mut-${killed.length + missed.length + wrongReason.length}.json`, design)
      const r = runLint(p)

      if (r.code === 0) { missed.push({ ...m, note: '退 0 —— 检查器没发现' }); continue }
      if (r.code === 2) { wrongReason.push({ ...m, note: '退 2 —— 没量成，不能算击杀' }); continue }
      if (!m.expect.test(r.out)) {
        // 退 1 但理由不是该抓它的那条：说明它是被**不相干**的判据顺手拦下的
        wrongReason.push({ ...m, note: `退 1 但理由不符预期 ${m.expect}：${(r.out.match(/\[FAIL\][^\n]*/) || ['(无 FAIL 行)'])[0].slice(0, 90)}` })
        continue
      }
      killed.push(m)
      console.log(`  ok   击杀：${m.name}`)
    }

    // ── 2. 击杀率 ─────────────────────────────────────────────────
    const total = MUTATIONS.length
    const rate = killed.length / total
    const pct = (rate * 100).toFixed(1)

    console.log('')
    console.log(`  变异语料 ${total} 条 · 击杀 ${killed.length} · 漏杀 ${missed.length} · 理由不符 ${wrongReason.length}`)
    console.log(`  击杀率 ${killed.length}/${total} = ${pct}%（下限 ${(MIN_KILL_RATE * 100).toFixed(0)}%）`)
    console.log('')

    if (missed.length) {
      console.log('  漏杀（检查器根本没发现这些缺陷）：')
      for (const m of missed) console.log(`    · ${m.name} —— ${m.why}`)
    }
    if (wrongReason.length) {
      /*
       * 这一类比漏杀更隐蔽：看起来「杀掉了」，实际是被别的判据顺手拦下，
       * 而**真正该抓它的那条判据可能是坏的**。所以单独一栏，且也计入不达标。
       */
      console.log('  理由不符（退了 1，但不是该抓它的判据抓的）：')
      for (const m of wrongReason) console.log(`    · ${m.name} —— ${m.note}`)
    }

    const bad = missed.length + wrongReason.length

    /*
     * 语料条数必须够。否则「100% 击杀率」这个读数可能来自一条语料 ——
     * 那与「检查器真的敏感」无法区分。分母太小时，比率不是证据。
     */
    if (total < MIN_CORPUS) {
      console.error(`\n✗ 变异语料只有 ${total} 条（下限 ${MIN_CORPUS}）—— 分母太小，击杀率不构成证据`)
      process.exit(1)
    }

    /*
     * 两条判据，分工明确：
     *   · `bad > 0`      —— 单条层面：漏杀 / 理由不符，一条都不许有
     *   · `rate < MIN`   —— 整体层面：多条同时坏掉时把比率压下去
     * 只留比率会让「漏一条」被 10/11=90.9% 放过；只留 bad>0 会让语料被悄悄缩小。
     */
    if (bad > 0 || rate < MIN_KILL_RATE) {
      console.error(`\n✗ 击杀率 ${pct}%（${killed.length}/${total}），${bad} 条变异未被**预期判据**抓到`)
      if (bad > 0) {
        console.error('  单条层面不接受任何漏杀或理由不符 —— 一个抓不到已知缺陷的检查器，')
        console.error('  它报的「通过」没有意义。修判据或修语料，不要调阈值。')
      }
      process.exit(1)
    }

    console.log(`检查器变异击杀率：${killed.length}/${total} = ${pct}%（每条都由**预期的那条判据**抓到）`)
    process.exit(0)
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 尽力清理 */ }
  }
}

main()
