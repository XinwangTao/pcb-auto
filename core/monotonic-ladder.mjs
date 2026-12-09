/**
 * pcb-auto · 自愈阶梯的「单调最优棘轮」
 *
 * ── 它修的是什么（第一性原理）──────────────────────────────────────
 *
 * `run-all.ps1` 的自愈阶梯是 `smart-fit → expand-1.25x → -retry → -retry2`，
 * 逻辑写的是「这一档不通过就换下一档」。它**隐式假设重试的期望更好**，而这个假设
 * 在本仓库自己的语料里有反例：有设计从 1 个 DRC 组变成 2 组，SMD 违规从 1 涨到 46。
 *
 * 这些「变差」的信息从来没有进入决策，因为决策只看「通过 / 不通过」这个二值 ——
 * 二值里装不下「更差了」。于是重试可以合法地把结果变差，而程序认为自己在努力。
 *
 * 正确形状：把每次尝试折成一个**有序向量**，在向量上取字典序最小，并永远保留
 * 历史最优快照。这样「重试」这个动作**永远不会让结果变差**：要么改善，要么无操作。
 * 而「无操作」本身就是需要早停的信号。
 *
 * ── 五个维度，为什么是这个顺序 ────────────────────────────────────
 *
 *   `[shorts, unrouted, drcLeaves, vias, areaMil2]`
 *
 *   · `shorts`      异网短路。最贵的一种错（烧板），压过一切。
 *   · `unrouted`    未布通的网络数（DRC 的 Connection Error 叶子）。断路可修，短路会烧板。
 *   · `drcLeaves`   DRC 叶子级违规总数。这是本仓库唯一真正被独立复核过的质量分母。
 *   · `vias`        过孔数。工艺成本与可靠性，比 DRC 次要。
 *   · `areaMil2`    板框面积。**纯美学 / 打样费**，所以放最后：只有前面全平手时才轮到它。
 *
 * 顺序是判据的一部分：改顺序就是改判据，所以导出成 `SCORE_FIELDS` 给闸门引用，
 * 不让人手抄一份顺序。
 *
 * ── 最重要的一条：未知 ≠ 0 ────────────────────────────────────────
 *
 * 本仓库反复栽在同一个坑上：某个字段没测到，被当成 0，于是「没测」伪装成「最好」。
 * 所以这里：
 *
 *   · 输入里 `null` / `undefined` / `NaN` 一律折成**显式的未知**（`values[i] === null`），
 *     绝不折成 0；`scoreAttempt()` 会把未知的字段名写进 `unknownFields`。
 *   · 比较时未知按**最差**处理（比任何已知值都差）。这是刻意的方向选择：
 *     把未知当「最差」只会让我们更保守（宁可保留有读数的最优），
 *     把未知当 0 则会让「什么都没测」赢得择优 —— 那正是要治的病。
 *     未知按最差处理同时保证了比较是一个**全序**（未知视作 +∞ 这一个最大元素），
 *     字典序才有「最小」可言，棘轮的不变式才立得住。
 *   · **一条读数都没有**（所有尝试的五个维度全未知）⇒ `bestIndex: null`。
 *     没有读数就没有「最优」，不许返回 0 号当最优。
 *
 * ── 棘轮语义（这是不变式，不是实现细节）───────────────────────────
 *
 *   ① `bestIndex` 在**参与比较**的尝试里字典序最小（未知按最差算）；
 *   ② 全键相等时取更早者（平手不换人，避免无意义地抖动快照）；
 *   ③ 任一尝试达 `(shorts=0, unrouted=0, drcLeaves=0)` ⇒ `earlyStop: true`，
 *      后面的尝试不再参与比较。这三个数是矢量里三个**主键**，同时为零就是理论下界，
 *      剩下的 `vias` / `areaMil2` 只是次级指标与美学 —— 到了下界再比它们没有意义；
 *   ④ 全是未知 ⇒ `bestIndex: null`；
 *   ⑤ 单调：对任意前缀重算，`bestScore` 只能相等或变好，永不转身变差。
 *
 * ── 当前接线的判别力边界（**读结论前先读这一节**）────────────────────
 *
 * 「本模块能择优」与「run-all.ps1 现在喂给它什么」是两件事。当前接线：
 *
 *   · attempt 是在 `if (-not $fabReOk) { ... continue }` **之后**才追加的 ——
 *     即只有**已经完全通过**（独立校验 + DRC 复核 + fabcheck + 格式）的尝试才进 ledger。
 *     而「重试后变差」的两个反例（DRC 组 1→2、SMD 违规 1→46）**全部是失败尝试**，
 *     它们在到达 ledger 之前就 `continue` 了，棘轮根本看不见。
 *   · `shorts` / `vias` 恒为 null：DRC 不产出 Short 类型、且它的 net 字段恒为 null；
 *     过孔只有 EP 过孔计数落盘，全板总数从来没有读数（理由见 run-all.ps1 的读取注释）。
 *   · 通过态下 `drcLeaves` / `unrouted` 按定义都是 0。
 *
 * 所以**现阶段四个已知键几乎必然平手**，真正起作用的只剩最后一个 `areaMil2`。
 * 这条接线的实际行为 ≈「按面积取最小 + 一层等读数补齐后才兑现的单调保护」，
 * **不是**「重试再也不会变差」。要真正兑现后者，需要二选一（或都做）：
 *
 *   ① 把**失败尝试**的读数也送进 ledger —— 「变差」正是在那里发生的；
 *   ② 补上短路 / 过孔的**真实**读数（并且保持「测量不到仍然是 null」）。
 *
 * 本模块的不变式与两道闸门不依赖这两件事成立：它们钉的是「喂进来的序列如何择优」。
 * 换句话说，闸门绿 ≠ 这条接线已经兑现了它想要的收益；兑现条件写在上面两条里。
 *
 * 纯函数：本文件的导出函数不读文件、不调外部命令、不看时间与随机数。
 * 唯一的 I/O 在文件末尾的 CLI 入口里，而且它只在**被直接执行**时才会跑
 * （`node core/monotonic-ladder.mjs --pick --ledger <json>`），被 `import` 时零副作用。
 *
 * @module pcb-auto/core/monotonic-ladder
 */

import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

/**
 * 比较键顺序。`scoreAttempt().values` 与它逐位对齐。
 *
 * 改这里 = 改判据。闸门 `test/monotonic-ladder-gate.mjs` 会钉住前三个键必须是
 * shorts / unrouted / drcLeaves（早停判据依赖这三个位置）。
 */
export const SCORE_FIELDS = Object.freeze(['shorts', 'unrouted', 'drcLeaves', 'vias', 'areaMil2'])

/** 早停只认这三个主键（`(0,0,0)` 是理论下界）。 */
export const EARLY_STOP_FIELDS = Object.freeze(['shorts', 'unrouted', 'drcLeaves'])

/** 未知的同义词集合。**不含 0** —— 0 是一个真实测量值。 */
function isUnknown(v) {
  return v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))
}

/**
 * 读一个维度并校验。合法值只有「非负整数」与「显式未知」两种，
 * 其它（负数 / 小数 / 字符串 / 布尔）一律抛错 —— 静默折成未知或 0 都会让
 * 「写错了」和「没测到」看起来一样，而这两种状态的处置完全不同。
 *
 * @param {object} attempt
 * @param {string} field
 * @returns {number|null} 非负整数，或 null = 未知
 */
function readDimension(attempt, field) {
  const raw = attempt[field]
  if (isUnknown(raw)) return null
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new TypeError(
      `字段 ${field} 必须是「非负整数」或显式未知（null/undefined/NaN），` +
      `收到 ${JSON.stringify(raw)}（${typeof raw}）`,
    )
  }
  return raw
}

/**
 * 把一次尝试折成有序分数。
 *
 * 输入 `{shorts, unrouted, drcLeaves, vias, areaMil2}`，任一可为 null/undefined/NaN。
 * 缺失的键等同未知（`undefined`），不会因为「忘了写」就当成 0。
 *
 * @param {object} attempt
 * @returns {{values: Array<number|null>, known: boolean, unknownFields: string[]}}
 *   `values` 与 `SCORE_FIELDS` 逐位对齐；`known` = 五个维度**全部**已知；
 *   `unknownFields` = 未知维度的字段名（空数组 = 分数完整）。
 */
export function scoreAttempt(attempt) {
  if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) {
    throw new TypeError(`scoreAttempt(attempt) 需要一个尝试对象，收到 ${attempt === null ? 'null' : typeof attempt}`)
  }
  const values = SCORE_FIELDS.map((f) => readDimension(attempt, f))
  const unknownFields = SCORE_FIELDS.filter((f, i) => values[i] === null)
  return { values, known: unknownFields.length === 0, unknownFields }
}

/** 至少有一个维度有读数。全未知的尝试不配当「最优」。 */
function hasAnyKnown(score) {
  return score.values.some((v) => v !== null)
}

/** `(shorts=0, unrouted=0, drcLeaves=0)` —— 三个主键都已知且为零。 */
function isPerfect(score) {
  return EARLY_STOP_FIELDS.every((f) => score.values[SCORE_FIELDS.indexOf(f)] === 0)
}

/**
 * 把一个 score 折成可做字典序比较的键：未知 → `Infinity`（最差）。
 *
 * 注意 `Infinity` 只活在这里，**不写回** `values`：score 里的未知永远是 null，
 * 否则「未知」和「一个很大的实测值」在数据上就分不开了。
 */
function orderKey(score) {
  return score.values.map((v) => (v === null ? Infinity : v))
}

/**
 * 比较两个分数：`-1` a 更优 / `0` 完全并列 / `1` a 更差。
 *
 * 未知按最差（+∞）处理，所以这是一个**全序**，字典序的「最小」有定义。
 * 全键并列时返回 0 —— 调用方（ratchet）按「平手取更早者」处理。
 *
 * @param {object} a 尝试对象，或 `scoreAttempt()` 的返回
 * @param {object} b
 * @returns {-1|0|1}
 */
export function compareScores(a, b) {
  const ka = orderKey(toScore(a))
  const kb = orderKey(toScore(b))
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] < kb[i]) return -1
    if (ka[i] > kb[i]) return 1
  }
  return 0
}

/**
 * 宽容地把「尝试对象」或「已折好的 score」统一成 score。
 *
 * 存在这个函数的原因：闸门与 CLI 都会把自己的 ledger 传进来，
 * 而 PowerShell 的 `ConvertTo-Json` 在单元素数组上会退化成一个对象 ——
 * 形状的宽容要放在**入口**，不能散在每个比较里。
 */
function toScore(x) {
  if (x && typeof x === 'object' && Array.isArray(x.values)) {
    const values = SCORE_FIELDS.map((f, i) => {
      const v = x.values[i]
      if (isUnknown(v)) return null
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
        throw new TypeError(`score.values[${i}]（${f}）不是非负整数也不是显式未知`)
      }
      return v
    })
    const unknownFields = SCORE_FIELDS.filter((f, i) => values[i] === null)
    return { values, known: unknownFields.length === 0, unknownFields }
  }
  return scoreAttempt(x)
}

/** 给一条决策写一句人话。`explain(decision)` 是给日志与人读的，不参与判定。 */
export function explain(decision) {
  if (!decision || typeof decision !== 'object') throw new TypeError('explain(decision) 需要一个决策对象')
  const nth = Number.isInteger(decision.index) ? `第 ${decision.index + 1} 次尝试` : '某次尝试'
  return `${nth}：${decision.keep ? '采纳' : '不采纳'} —— ${decision.reason || '（无说明）'}`
}

/**
 * 棘轮：按顺序喂入尝试，返回历史最优。
 *
 * 语义见文件头的不变式 ①–⑤。**它只向前走**：候选只有被证明「更优」才替换现有最优，
 * 并列、更差、全未知都保持原最优 —— 于是「加一次重试」永远不会让结论变差，
 * 最坏情况是「无操作」，而 `earlyStop` / `decisions` 会把这件事说出来。
 *
 * @param {Array<object>} attempts 按发生顺序排列的尝试
 * @returns {{bestIndex: number|null, bestScore: object|null,
 *            decisions: Array<{index: number, keep: boolean, reason: string}>,
 *            earlyStop: boolean, unknownCount: number}}
 *   `bestIndex` 指向 `attempts` 里的下标；`earlyStop` = 曾出现 `(0,0,0)` 下界；
 *   `unknownCount` = 至少有一个维度未知的尝试数（不是未知字段总数 ——
 *   读日志的人关心的是「有几次尝试的分数不完整」）。
 */
export function ratchet(attempts) {
  if (!Array.isArray(attempts)) {
    throw new TypeError(`ratchet(attempts) 需要数组，收到 ${attempts === null ? 'null' : typeof attempts}`)
  }
  const scores = attempts.map((a, i) => {
    try {
      return toScore(a)
    } catch (e) {
      throw new TypeError(`第 ${i + 1} 次尝试的分数不合法：${(e && e.message) || e}`)
    }
  })
  const unknownCount = scores.filter((s) => s.unknownFields.length > 0).length

  /*
   * 不变式 ④：一条读数都没有 ⇒ 没有最优。
   * 这里必须显式返回 null，而不是让「全部并列」的字典序比较顺手把 0 号判成最小 ——
   * 0 号是「碰巧排在最前面」，不是「测得最好」。这条是整道闸门的第一价值。
   */
  if (scores.length > 0 && !scores.some(hasAnyKnown)) {
    return {
      bestIndex: null,
      bestScore: null,
      decisions: scores.map((s, i) => ({
        index: i,
        keep: false,
        reason: '五个维度全部未知 —— 没有读数就没有「最优」（未知不许当 0，也不许当最优）',
      })),
      earlyStop: false,
      unknownCount,
    }
  }

  const decisions = []
  let bestIndex = null
  let bestDecision = null
  let earlyStop = false

  for (let i = 0; i < scores.length; i++) {
    const s = scores[i]

    if (earlyStop) {
      decisions.push({
        index: i,
        keep: false,
        reason: `早停：第 ${bestIndex + 1} 次已达 (shorts=0, unrouted=0, drcLeaves=0) 的理论下界，后面的尝试不再参与择优`,
      })
      continue
    }

    if (bestIndex === null) {
      if (!hasAnyKnown(s)) {
        /*
         * 单个「五维全未知」的尝试**不许**当基准。
         * 上面那条「全未知 ⇒ bestIndex: null」只覆盖「所有尝试都全未知」，
         * 而「第一条全未知、第二条有读数」是另一个形状：如果这里顺手把 0 号设成基准，
         * 后面那条有读数的尝试只要字典序不更优（未知按最差算，它一定更优，但别依赖这个
         * 巧合）就会保留 0 号 —— 未知就悄悄当上了最优。宁可显式跳过。
         */
        decisions.push({
          index: i,
          keep: false,
          reason: '五个维度全部未知 —— 未知不许当 0，也不许当最优；跳过，等第一个有读数的尝试',
        })
        continue
      }
      // 至少一维有读数 = 真信息，可以当基准（哪怕其余维度还是未知）。
      bestIndex = i
      bestDecision = { index: i, keep: true, reason: '首个有读数的尝试，暂列为最优' }
      decisions.push(bestDecision)
    } else {
      const cmp = compareScores(s, scores[bestIndex])
      if (cmp < 0) {
        // 被取代的那一格必须翻成 keep:false —— 否则 decisions 里会出现两个「采纳」，
        // 读日志的人无法判断最终最优是哪一个。不变式：keep 为真的决策**有且只有一个**，
        // 且它的 index 就是 bestIndex（闸门钉住这条）。
        // 注意要找**现任最优的那条决策**，不能取 decisions 的最后一条 ——
        // 中间可能已经插了几条「不替换」的决策。
        if (bestDecision) {
          bestDecision.keep = false
          bestDecision.reason += `；随后被第 ${i + 1} 次尝试取代`
        }
        bestIndex = i
        bestDecision = { index: i, keep: true, reason: '字典序更优，替换现有最优（棘轮向好的方向走一格）' }
        decisions.push(bestDecision)
      } else if (cmp === 0) {
        decisions.push({
          index: i,
          keep: false,
          reason: '五个维度与现有最优完全并列 —— 平手取更早者，不换快照',
        })
      } else {
        decisions.push({
          index: i,
          keep: false,
          reason: '字典序不优于现有最优，不替换（棘轮只向前，重试不许让结果变差）',
        })
      }
    }

    // 不变式 ③：三个主键同时为零 = 理论下界 ⇒ 早停。
    // 注意早停与「是否刚被选为最优」无关：即使它因为不可比没被选中，下界也已经出现，
    // 后面的尝试不可能在这个下界之外提供任何有价值的信息（vias/面积只是次级指标）。
    if (isPerfect(s)) {
      earlyStop = true
      // 完美分数的 key 在前三个主键上是 (0,0,0)，字典序必然最小，所以它一定**就是**
      // 现任最优。这里仍按对象身份改它自己的 reason，不去取 decisions 的最后一条 ——
      // 依赖「最后一条一定是它」是隐藏耦合，将来插一条诊断决策就会改错句子。
      const own = bestDecision && bestDecision.index === i ? bestDecision
        : decisions.find((d) => d.index === i)
      if (own) own.reason += '；已达 (0,0,0) 下界 ⇒ 早停'
    }
  }

  return {
    bestIndex,
    bestScore: bestIndex === null ? null : scores[bestIndex],
    decisions,
    earlyStop,
    unknownCount,
  }
}

/**
 * 是不是「被直接执行」而不是被 import —— CLI 只在前者才跑。
 *
 * **必须比 realpath**：本仓库在 Windows 上经常经由 junction 被执行
 * （`D:\dsh\ws` → 真实目录），此时 `import.meta.url` 是真实路径、`process.argv[1]`
 * 是 junction 路径，直接字符串比较会永远不等 ⇒ CLI 静默退化成 no-op：
 * **退出码 0、什么都不打印**。这是最难查的一种失败（调用方会把它读成「算成功了但没结论」）。
 * 实测踩到过一次，所以这里用 realpath 兜底。
 */
function invokedDirectly(realpathSync) {
  const arg = process.argv[1]
  if (!arg) return false
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const self = fileURLToPath(import.meta.url)
  try {
    if (typeof realpathSync === 'function') {
      return norm(realpathSync(resolve(arg))) === norm(realpathSync(resolve(self)))
    }
  } catch { /* 落回字符串比较 */ }
  try {
    return norm(resolve(arg)) === norm(resolve(self))
  } catch {
    return false
  }
}

/** ledger 形状归一：数组 / `{attempts:[...]}` / PowerShell 退化成的单个对象。 */
function normalizeLedger(parsed) {
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object' && parsed.attempts !== undefined) {
    const a = parsed.attempts
    if (Array.isArray(a)) return a
    // PowerShell 5.1 的 ConvertTo-Json 会把**单元素**数组写成一个对象；
    // 这是已知且无法在 PS 侧可靠规避的退化（没有 -AsArray 参数），所以在入口收编。
    if (a && typeof a === 'object') return [a]
    throw new TypeError('ledger.attempts 必须是数组（或单个尝试对象）')
  }
  throw new TypeError('ledger 必须是尝试数组，或 {"attempts":[...]}')
}

/**
 * CLI 入口。契约（闸门与 run-all.ps1 都按它调用）：
 *
 *   node core/monotonic-ladder.mjs --pick --ledger <json 文件或 - >
 *
 * stdout 打**一行** JSON：`{bestIndex, bestScore, earlyStop, decisions}`；
 * 退出码 `0` = 算出来了 / `2` = 输入非法（不是 1 —— 1 在本仓库留给「结论是否」，
 * 而这个模块不下「板子行不行」的结论，它只排序）。
 */
async function main(argv) {
  const fail = (msg) => {
    process.stderr.write(`[monotonic-ladder] ${msg}\n`)
    return 2
  }
  const { readFileSync } = await import('node:fs')

  let mode = null
  let ledgerPath = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--pick') mode = 'pick'
    else if (a === '--ledger') {
      ledgerPath = argv[i + 1]
      i += 1
      if (ledgerPath === undefined || ledgerPath === '') {
        return fail('--ledger 后面缺少文件路径（用 - 表示从 stdin 读）')
      }
    } else if (a === '--help' || a === '-h') {
      process.stdout.write('用法：node core/monotonic-ladder.mjs --pick --ledger <json 文件或 - >\n')
      return 0
    } else {
      return fail(`不认识的参数：${a}`)
    }
  }
  if (mode !== 'pick') return fail('只支持 --pick（本模块不下结论，只排序）')
  if (!ledgerPath) return fail('缺少 --ledger')

  let text
  try {
    text = readFileSync(ledgerPath === '-' ? 0 : ledgerPath, 'utf8')
  } catch (e) {
    return fail(`读不到 ledger（${(e && e.code) || ''} ${(e && e.message) || e}）`)
  }
  // Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会写 UTF-8 **BOM**，
  // 而 JSON.parse 不认 BOM 之后的 `{` —— 那会把「模块可用」误报成「输入非法」。
  // 剥 BOM 是入口的事，不该让调用方为编码细节负责。
  text = String(text).replace(/^\uFEFF/, '')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    return fail(`ledger 不是合法 JSON：${(e && e.message) || e}`)
  }
  let attempts
  try {
    attempts = normalizeLedger(parsed)
  } catch (e) {
    return fail((e && e.message) || String(e))
  }
  let out
  try {
    out = ratchet(attempts)
  } catch (e) {
    return fail((e && e.message) || String(e))
  }
  process.stdout.write(JSON.stringify({
    bestIndex: out.bestIndex,
    bestScore: out.bestScore,
    earlyStop: out.earlyStop,
    decisions: out.decisions,
  }) + '\n')
  return 0
}

/*
 * CLI 入口的触发。**不在 import 时碰文件系统**：只在确认「被直接执行」之后才
 * 动态 import node:fs 去读 ledger。被当成模块 import 时这里什么都不做
 * （`process.argv[1]` 是调用方脚本，不是本文件）。
 *
 * 用浮动 Promise 而不是 top-level await：top-level await 会让 `import` 本模块也
 * 走一遍异步等待，而「导入零副作用」是文件头写下的契约。
 */
;(async () => {
  let realpathSync = null
  try { ({ realpathSync } = await import('node:fs')) } catch { /* 没有 fs 就只能字符串比较 */ }
  if (!invokedDirectly(realpathSync)) return
  process.exitCode = await main(process.argv.slice(2))
})().catch((e) => {
  // CLI 自己崩了也必须退 2（不是 1）：「没能算」不是「结论是否」。
  process.stderr.write(`[monotonic-ladder] 内部异常：${(e && e.message) || e}\n`)
  process.exitCode = 2
})
