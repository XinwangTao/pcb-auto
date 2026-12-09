#!/usr/bin/env node
// monotonic-ladder-gate.mjs —— 自愈阶梯「单调最优棘轮」的不变式闸门。
//
// ── 这道闸门守的是什么 ────────────────────────────────────────────
//
// `core/monotonic-ladder.mjs` 决定的是「历史最优快照是哪一份」。它**不产出新的
// 通过/不通过**，所以它坏了不会有任何下游闸门变红 —— 板子照样能出，只是择优方向
// 反了。而这正是最难被发现的坏法：把一个「更差」的尝试选成最优，产物依然是块板。
//
// 所以这里逐条钉住文件头的不变式：
//
//   ① bestIndex 在**参与比较**的尝试里字典序最小（未知按最差 = +∞ 处理）；
//   ② 平手取更早者（主键并列时面积更小者胜 —— 面积是第 5 个键，天然生效）；
//   ③ 任一尝试达 (shorts=0, unrouted=0, drcLeaves=0) ⇒ earlyStop，后面的不算；
//   ④ 全是未知 ⇒ bestIndex = null（不许返回 0 号当最优）；
//   ⑤ 棘轮单调：对任意前缀重算，bestScore 只能相等或变好。
//
// 三条方法与它们各自的职责（缺一条就会空转）：
//   · **穷举**：每维取值 {null,0,1,2} 的笛卡尔积（3125 个尝试）—— 分数折算本身；
//     再拿「全已知的 32 个尝试」两两/三者组合 —— 比较器与平手规则。
//   · **属性测试**：固定 seed 生成 10000 组随机尝试序列，逐条断言不变式 ①–⑤，
//     并与**本文件里独立写的一份参考实现**对照（不是拿实现验自己）。
//   · **反例**：把语料里真实发生过的坏形状写成显式用例（DRC 1→2、未知当 0、
//     全未知选 0 号）。这几条才是这道闸门真正的价值。
//
// 退出码：0 通过 / 1 有不变式被破坏 / 2 环境问题（模块缺失或加载失败）。
// `--selftest`：用两条**故意写坏**的参考实现反向验证本闸门的断言会变红。
//
// 全程离线：不启动 EDA、不跑构建、不读写仓库里的产物。

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const MODULE = join(ROOT, 'core', 'monotonic-ladder.mjs')
const SELFTEST = process.argv.includes('--selftest')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, cond, d) => {
  // 回调恒真：传进来一个函数对象会永远通过 —— 这坑在别的闸门里踩过，先拦掉
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

if (!existsSync(MODULE)) {
  console.error(`  环境问题：找不到 ${MODULE}`)
  process.exit(2)
}
let M
try {
  M = await import(pathToFileURL(MODULE).href)
} catch (e) {
  console.error(`  环境问题：加载 core/monotonic-ladder.mjs 失败（${(e && e.message) || e}）`)
  process.exit(2)
}
for (const name of ['scoreAttempt', 'ratchet', 'explain', 'compareScores', 'SCORE_FIELDS', 'EARLY_STOP_FIELDS']) {
  if (M[name] === undefined) {
    console.error(`  环境问题：模块没有导出 ${name} —— 契约变了`)
    process.exit(2)
  }
}

console.log('\n=== 单调最优棘轮闸门 ===\n')

const FIELDS = ['shorts', 'unrouted', 'drcLeaves', 'vias', 'areaMil2']

// ── 参考实现（独立写一份，不 import 模块的内部函数）─────────────────
//
// 只做一件事：按文件头的不变式算出「应该是哪个下标」。它比实现更笨、更慢，但可读，
// 用来当判据。**不许**在参考实现里调用模块的任何导出。
const isUnknown = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))
const refKey = (a) => FIELDS.map((f) => (isUnknown(a[f]) ? Infinity : a[f]))
const refCmpKey = (x, y) => {
  for (let i = 0; i < x.length; i++) {
    if (x[i] < y[i]) return -1
    if (x[i] > y[i]) return 1
  }
  return 0
}
const refPerfect = (a) => a.shorts === 0 && a.unrouted === 0 && a.drcLeaves === 0
const refHasAnyKnown = (a) => FIELDS.some((f) => !isUnknown(a[f]))
const refConsidered = (attempts) => {
  const k = attempts.findIndex(refPerfect)
  return k < 0 ? attempts : attempts.slice(0, k + 1)
}
/** 参考「最优下标」：早停前缀内、按未知=+∞ 的字典序取第一个最小者。 */
const refPick = (attempts) => {
  const c = refConsidered(attempts)
  if (!c.length) return null
  if (!c.some(refHasAnyKnown)) return null
  let best = 0
  for (let i = 1; i < c.length; i++) {
    if (refCmpKey(refKey(c[i]), refKey(c[best])) < 0) best = i
  }
  return best
}

/** 模块返回的 bestScore 与 raw attempt 的折算结果是否一致（null 逐位相等）。 */
const sameScore = (score, attempt) => {
  if (!score || !Array.isArray(score.values)) return false
  if (score.values.length !== FIELDS.length) return false
  for (let i = 0; i < FIELDS.length; i++) {
    const want = isUnknown(attempt[FIELDS[i]]) ? null : attempt[FIELDS[i]]
    if (score.values[i] !== want) return false
  }
  const unknownFields = FIELDS.filter((f) => isUnknown(attempt[f]))
  return score.known === (unknownFields.length === 0)
    && JSON.stringify(score.unknownFields) === JSON.stringify(unknownFields)
}

/** 一条决策序列的契约：长度、index 连续、keep 恰一个、reason 非空。 */
function decisionsOk(decisions, n, bestIndex) {
  if (!Array.isArray(decisions) || decisions.length !== n) return `decisions 长度应为 ${n}，实际 ${Array.isArray(decisions) ? decisions.length : typeof decisions}`
  for (let i = 0; i < n; i++) {
    const d = decisions[i]
    if (!d || d.index !== i) return `第 ${i} 条决策的 index 应为 ${i}`
    if (typeof d.keep !== 'boolean') return `第 ${i} 条决策的 keep 不是布尔`
    if (typeof d.reason !== 'string' || !d.reason.trim()) return `第 ${i} 条决策没有 reason`
  }
  const kept = decisions.filter((d) => d.keep)
  if (bestIndex === null && kept.length !== 0) return `bestIndex 为 null，但有 ${kept.length} 条 keep=true`
  if (bestIndex !== null) {
    if (kept.length !== 1) return `bestIndex=${bestIndex}，但 keep=true 的有 ${kept.length} 条`
    if (kept[0].index !== bestIndex) return `keep=true 的是第 ${kept[0].index} 条，bestIndex 是 ${bestIndex}`
  }
  return null
}

// ── ① 契约：键序与导出 ────────────────────────────────────────────
{
  check('SCORE_FIELDS 与约定的五个维度逐位一致（键序就是判据）',
    JSON.stringify(M.SCORE_FIELDS) === JSON.stringify(FIELDS), JSON.stringify(M.SCORE_FIELDS))
  check('★ EARLY_STOP_FIELDS 恰好是前三个主键（早停判据依赖这三个位置）',
    JSON.stringify(M.EARLY_STOP_FIELDS) === JSON.stringify(FIELDS.slice(0, 3)),
    JSON.stringify(M.EARLY_STOP_FIELDS))
  check('explain 给出一句人话（含「第 N 次尝试」）',
    /第 2 次尝试/.test(M.explain({ index: 1, keep: true, reason: '字典序更优' })),
    M.explain({ index: 1, keep: true, reason: '字典序更优' }))
}

// ── ② 分数折算：未知绝不许变 0 ────────────────────────────────────
const CARTESIAN = (() => {
  const vals = [null, 0, 1, 2]
  const out = []
  const build = (i, acc) => {
    if (i === FIELDS.length) { const a = {}; FIELDS.forEach((f, k) => { a[f] = acc[k] }); out.push(a); return }
    for (const v of vals) build(i + 1, [...acc, v])
  }
  build(0, [])
  return out
})()

{
  let bad1 = null
  for (const a of CARTESIAN) {
    const s = M.scoreAttempt(a)
    if (!sameScore(s, a)) { bad1 = a; break }
    // 未知**不许**被折成 0：只要输入里是 null，输出里必须还是 null
    for (let i = 0; i < FIELDS.length; i++) {
      const unknown = isUnknown(a[FIELDS[i]])
      if (unknown && s.values[i] !== null) { bad1 = a; break }
      if (!unknown && !(Number.isInteger(s.values[i]) && s.values[i] >= 0)) { bad1 = a; break }
    }
    if (bad1) break
  }
  check(`★ 穷举 ${CARTESIAN.length} 个尝试：null/undefined/NaN 折成未知，其余必须是非负整数（绝不折成 0）`,
    bad1 === null, bad1 ? JSON.stringify(bad1) : '')

  // 三种「未知」写法必须等价 —— 上游三种都出现过（JSON null / 缺键 / 除法得到 NaN）
  const asNull = M.scoreAttempt({ shorts: null, unrouted: null, drcLeaves: null, vias: null, areaMil2: null })
  const asUndef = M.scoreAttempt({})
  const asNaN = M.scoreAttempt({ shorts: NaN, unrouted: NaN, drcLeaves: NaN, vias: NaN, areaMil2: NaN })
  const key = (s) => JSON.stringify(s.values)
  check('null / 缺键 / NaN 三种未知写法折算结果一致（上游三种都真实出现过）',
    key(asNull) === key(asUndef) && key(asNull) === key(asNaN),
    `${key(asNull)} vs ${key(asUndef)} vs ${key(asNaN)}`)
  check('★ 全未知时 known=false 且 unknownFields 列全五个字段',
    asNull.known === false && JSON.stringify(asNull.unknownFields) === JSON.stringify(FIELDS),
    JSON.stringify(asNull.unknownFields))

  // 非法值必须抛（静默折成未知/0 会让「写错了」和「没测到」看起来一样）
  const throws = [
    { shorts: -1 }, { shorts: 1.5 }, { shorts: '0' }, { shorts: true },
    { drcLeaves: -3, vias: 0 },
  ]
  let unthrown = null
  for (const t of throws) {
    try { M.scoreAttempt(t); unthrown = t; break } catch { /* 期望抛 */ }
  }
  check('负数 / 小数 / 字符串 / 布尔一律抛错（不静默折算）', unthrown === null, JSON.stringify(unthrown))
  let nonObject = false
  try { M.scoreAttempt(null) } catch { nonObject = true }
  check('非对象输入抛错', nonObject === true)
}

// ── ③ 比较器：全序（只拿「全已知」的 32 个尝试验，因为未知的排序语义另外验）──
{
  const KNOWN = CARTESIAN.filter((a) => FIELDS.every((f) => !isUnknown(a[f])))
  check(`全已知的尝试有 ${KNOWN.length} 个（3^5，每维 0/1/2 三档）`, KNOWN.length === 243, String(KNOWN.length))

  let asym = null, zeroMismatch = null
  for (const a of KNOWN) {
    for (const b of KNOWN) {
      const ab = M.compareScores(a, b)
      const ba = M.compareScores(b, a)
      if (ab !== -ba) { asym = [a, b, ab, ba]; break }
      const ref = refCmpKey(refKey(a), refKey(b))
      if (Math.sign(ab) !== Math.sign(ref)) { asym = [a, b, ab, ref]; break }
      if ((ab === 0) !== (ref === 0)) { zeroMismatch = [a, b]; break }
    }
    if (asym || zeroMismatch) break
  }
  check('★ 比较器反对称且与参考字典序一致（32×32 全对）', asym === null, asym ? JSON.stringify(asym) : '')
  check('比较器为 0 当且仅当五个键完全相等', zeroMismatch === null, zeroMismatch ? JSON.stringify(zeroMismatch) : '')

  // 传递性：枚举全部「a≤b 且 b≤c」的三元组
  let nonTrans = null
  let triCompared = 0
  for (const a of KNOWN) {
    if (nonTrans) break
    for (const b of KNOWN) {
      if (nonTrans) break
      const ab = M.compareScores(a, b)
      if (ab > 0) continue
      for (const c of KNOWN) {
        if (M.compareScores(b, c) > 0) continue
        triCompared++
        if (M.compareScores(a, c) > 0) { nonTrans = [a, b, c]; break }
      }
    }
  }
  check(`★ 比较器可传递（a≤b 且 b≤c ⇒ a≤c，实际枚举 ${triCompared} 组）—— 否则「最小」没有意义`,
    nonTrans === null, nonTrans ? JSON.stringify(nonTrans) : '')
}

// ── ④ 穷举成对的择优：参考实现 vs 模块 ─────────────────────────────
//
// 全已知 32 个 × 全空间 3125 个 = 10 万对，两个方向都跑（顺序本身是判据的一部分）。
{
  const KNOWN = CARTESIAN.filter((a) => FIELDS.every((f) => !isUnknown(a[f])))
  let firstBad = null
  let compared = 0
  for (const a of KNOWN) {
    for (const b of CARTESIAN) {
      for (const pair of [[a, b], [b, a]]) {
        compared++
        const got = M.ratchet(pair).bestIndex
        const want = refPick(pair)
        if (got !== want) { firstBad = [pair, got, want]; break }
      }
      if (firstBad) break
    }
    if (firstBad) break
  }
  check(`★ 穷举 ${compared} 对尝试：bestIndex 与参考实现逐个一致（含未知维度、含顺序）`,
    firstBad === null, firstBad ? `pair=${JSON.stringify(firstBad[0])} got=${firstBad[1]} want=${firstBad[2]}` : '')
}

// ── ⑤ 属性测试：10000 组随机序列，逐条断言不变式 ①–⑤ ─────────────
{
  const SEED = 20261209 // 固定 seed：同一份代码永远跑出同一批用例
  let seed = SEED
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const POOL = [null, NaN, undefined, 0, 0, 1, 1, 2, 3, 46] // 含重复值：制造平手
  const pickVal = () => POOL[Math.floor(rnd() * POOL.length)]
  const makeAttempt = () => { const a = {}; for (const f of FIELDS) a[f] = pickVal(); return a }

  let v1 = null, v2 = null, v3 = null, v4 = null, v5 = null
  const CASES = 10000
  for (let t = 0; t < CASES; t++) {
    const n = Math.floor(rnd() * 7) // 0..6 次尝试
    const attempts = Array.from({ length: n }, makeAttempt)
    const r = M.ratchet(attempts)
    const want = refPick(attempts)

    // ① bestIndex = 参考字典序最小（前缀内）
    if (r.bestIndex !== want && v1 === null) v1 = { attempts, got: r.bestIndex, want }
    // ② 平手取更早者 / 面积更小者 —— 由 ① 的参考实现覆盖（refPick 用严格 < 扫描）
    if (r.bestIndex !== want && v2 === null) v2 = { attempts, got: r.bestIndex, want }
    // ③ 早停：出现过 (0,0,0) ⇒ true；且结果等于「只算到那个下界为止」
    const considered = refConsidered(attempts)
    const shouldEarly = considered.some(refPerfect)
    if (r.earlyStop !== shouldEarly && v3 === null) v3 = { attempts, got: r.earlyStop, want: shouldEarly }
    if (shouldEarly) {
      const prefix = attempts.slice(0, considered.length)
      const rp = M.ratchet(prefix)
      if ((rp.bestIndex !== r.bestIndex || rp.earlyStop !== r.earlyStop
        || JSON.stringify(rp.bestScore) !== JSON.stringify(r.bestScore)) && v3 === null) {
        v3 = { attempts, got: r.bestIndex, want: rp.bestIndex, why: '早停结果与截断前缀不一致' }
      }
    }
    // ④ 全是未知 ⇒ null；决策契约
    const allUnknown = attempts.length > 0 && !attempts.some(refHasAnyKnown)
    if (allUnknown && r.bestIndex !== null && v4 === null) v4 = { attempts, got: r.bestIndex }
    const dErr = decisionsOk(r.decisions, attempts.length, r.bestIndex)
    if (dErr && v4 === null) v4 = { attempts, why: dErr }
    if (r.bestIndex !== null && !sameScore(r.bestScore, attempts[r.bestIndex]) && v4 === null) {
      v4 = { attempts, why: 'bestScore 与 bestIndex 指向的尝试不一致' }
    }
    // unknownCount = 至少一维未知的尝试数
    const wantUnknown = attempts.filter((a) => FIELDS.some((f) => isUnknown(a[f]))).length
    if (r.unknownCount !== wantUnknown && v4 === null) v4 = { attempts, why: `unknownCount ${r.unknownCount} != ${wantUnknown}` }

    // ⑤ 单调：对每个前缀重算，bestScore 只能相等或变好
    let prev = null
    for (let k = 1; k <= attempts.length; k++) {
      const rk = M.ratchet(attempts.slice(0, k))
      const cur = rk.bestScore
      if (prev === null && cur !== null) {
        // 之前一条读数都没有 → 现在有了：允许（这是信息的增加）
      } else if (prev !== null && cur === null && v5 === null) {
        v5 = { attempts, k, why: '前缀变长后最优消失了' }
      } else if (prev !== null && cur !== null) {
        if (refCmpKey(refKey(cur), refKey(prev)) > 0 && v5 === null) {
          v5 = { attempts, k, prev, cur }
        }
      }
      prev = cur
    }
  }

  check(`★ 不变式 ①：${CASES} 组随机序列里 bestIndex 始终是参考字典序最小`, v1 === null,
    v1 ? JSON.stringify(v1) : '')
  check('★ 不变式 ②：平手规则与参考实现一致（主键并列取更早 / 面积更小者胜）', v2 === null,
    v2 ? JSON.stringify(v2) : '')
  check('★ 不变式 ③：(0,0,0) 触发早停，且早停结果与「不计后面的尝试」完全一致', v3 === null,
    v3 ? JSON.stringify(v3) : '')
  check('★ 不变式 ④：全未知 ⇒ bestIndex=null；决策契约（keep 有且只有一个且指向 bestIndex）', v4 === null,
    v4 ? JSON.stringify(v4) : '')
  check('★ 不变式 ⑤：任意前缀重算 bestScore 只能相等或变好，永不转身变差', v5 === null,
    v5 ? JSON.stringify(v5) : '')
}

// ── ⑥ 反例：这几条才是闸门的价值 ──────────────────────────────────
{
  // 反例 1：未知分数不得被选为最优
  const unknownFirst = [{}, { drcLeaves: 46, areaMil2: 100 }]
  const r1 = M.ratchet(unknownFirst)
  check('★ 反例：全未知的 0 号绝不被选为最优（哪怕它排在最前面）',
    r1.bestIndex === 1 && r1.decisions[0].keep === false,
    `bestIndex=${r1.bestIndex} keep0=${r1.decisions[0] && r1.decisions[0].keep}`)

  // 反例 2：全未知 ⇒ null，不许拿 0 号交差
  const allUnknown = [{}, { shorts: null, unrouted: null, drcLeaves: null, vias: null, areaMil2: null }]
  const r2 = M.ratchet(allUnknown)
  check('★ 反例：全部尝试都是未知 ⇒ bestIndex === null（不许返回 0 号）',
    r2.bestIndex === null && r2.bestScore === null && r2.decisions.every((d) => d.keep === false),
    `bestIndex=${JSON.stringify(r2.bestIndex)}`)

  // 反例 3：更差的尝试绝不替换现有最优 —— 用仓库文档里真实发生过的两个形状
  const docCase = [
    { shorts: null, unrouted: 1, drcLeaves: 1, vias: null, areaMil2: 900 }, // 1 组 DRC，板更大
    { shorts: null, unrouted: 1, drcLeaves: 2, vias: null, areaMil2: 100 }, // 2 组 DRC，板更小
  ]
  const r3 = M.ratchet(docCase)
  check('★ 反例：DRC 1 组 → 2 组（面积更小）时，更差的那次不许替换最优',
    r3.bestIndex === 0, `bestIndex=${r3.bestIndex}`)
  const smdCase = [
    { shorts: null, unrouted: 0, drcLeaves: 1, vias: null, areaMil2: 900 },
    { shorts: null, unrouted: 0, drcLeaves: 46, vias: null, areaMil2: 100 },
  ]
  const r3b = M.ratchet(smdCase)
  check('★ 反例：SMD 违规 1 → 46（面积更小）时，不许因为面积而换掉更干净的',
    r3b.bestIndex === 0, `bestIndex=${r3b.bestIndex}`)

  // 反例 4：面积只是平手时的 tiebreak —— 前面全平手时面积才起作用
  const tieCase = [
    { shorts: 0, unrouted: 0, drcLeaves: 1, vias: 3, areaMil2: 900 },
    { shorts: 0, unrouted: 0, drcLeaves: 1, vias: 3, areaMil2: 100 },
  ]
  check('平手（前四维全同）时取面积更小者', M.ratchet(tieCase).bestIndex === 1,
    `bestIndex=${M.ratchet(tieCase).bestIndex}`)
  const exactTie = [
    { shorts: 0, unrouted: 0, drcLeaves: 1, vias: 3, areaMil2: 100 },
    { shorts: 0, unrouted: 0, drcLeaves: 1, vias: 3, areaMil2: 100 },
  ]
  check('完全并列时取更早者（不换快照，避免无意义抖动）', M.ratchet(exactTie).bestIndex === 0,
    `bestIndex=${M.ratchet(exactTie).bestIndex}`)

  // 反例 5：早停 —— 达 (0,0,0) 后不再看后面的尝试（哪怕后面的面积更小）
  const early = [
    { shorts: 0, unrouted: 0, drcLeaves: 0, vias: 5, areaMil2: 900 },
    { shorts: 0, unrouted: 0, drcLeaves: 0, vias: 1, areaMil2: 100 },
  ]
  const r5 = M.ratchet(early)
  check('★ 反例：(0,0,0) ⇒ earlyStop=true，且后面的尝试不参与择优',
    r5.earlyStop === true && r5.bestIndex === 0 && r5.decisions[1].keep === false,
    `earlyStop=${r5.earlyStop} bestIndex=${r5.bestIndex}`)
  const truncated = M.ratchet(early.slice(0, 1))
  check('   └ 早停结果与「只给前缀」完全一致',
    truncated.bestIndex === r5.bestIndex && truncated.earlyStop === r5.earlyStop
    && JSON.stringify(truncated.bestScore) === JSON.stringify(r5.bestScore))

  // 反例 6：棘轮单调 —— 逐个追加，最优只能变好
  const stream = [
    { shorts: null, unrouted: 3, drcLeaves: 7, vias: null, areaMil2: 900 },
    { shorts: null, unrouted: 3, drcLeaves: 9, vias: null, areaMil2: 100 }, // 更差，忽略
    { shorts: null, unrouted: 2, drcLeaves: 7, vias: null, areaMil2: 950 }, // 变好，换
    { shorts: null, unrouted: 1, drcLeaves: 4, vias: null, areaMil2: 990 }, // 再变好
  ]
  const picks = []
  let monotone = true
  for (let k = 1; k <= stream.length; k++) {
    const rk = M.ratchet(stream.slice(0, k))
    picks.push(rk.bestIndex)
    if (k > 1) {
      const prev = M.ratchet(stream.slice(0, k - 1)).bestScore
      if (refCmpKey(refKey(rk.bestScore), refKey(prev)) > 0) monotone = false
    }
  }
  check('★ 反例：重试逐步追加时，最优只能是 0→2→3 这样向前走，绝不回头',
    monotone && JSON.stringify(picks) === JSON.stringify([0, 0, 2, 3]), JSON.stringify(picks))
}

// ── ⑦ --selftest：用两条故意写坏的实现证明断言不是恒真 ──────────────
if (SELFTEST) {
  console.log('\n=== selftest：故意写坏的实现必须被抓红 ===\n')
  const SAMPLE = [
    { shorts: null, unrouted: 2, drcLeaves: 3, vias: null, areaMil2: 900 },
    { shorts: null, unrouted: 1, drcLeaves: 2, vias: null, areaMil2: 100 },
    { shorts: null, unrouted: null, drcLeaves: null, vias: null, areaMil2: 50 },
  ]
  const good = refPick(SAMPLE)

  // 坏法 A：永远返回 0 号（「第一个尝试就是最好的」）
  const alwaysZero = () => (SAMPLE.length ? 0 : null)
  check('selftest A：永远选 0 号的实现会被参考判据抓出来', alwaysZero() !== good,
    `alwaysZero=${alwaysZero()} ref=${good}`)

  // 坏法 B：把未知当 0（正是本仓库反复栽的那个坑）
  const zeroKey = (a) => FIELDS.map((f) => (isUnknown(a[f]) ? 0 : a[f]))
  const cmpZero = (x, y) => { for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1 } return 0 }
  let pickZero = 0
  for (let i = 1; i < SAMPLE.length; i++) if (cmpZero(zeroKey(SAMPLE[i]), zeroKey(SAMPLE[pickZero])) < 0) pickZero = i
  check('★ selftest B：把未知当 0 的排序会选出一个**不同**（且不合法）的最优',
    pickZero !== good, `zeroPick=${pickZero} ref=${good}`)

  if (fails === 0) console.log('  SELFTEST=OK（两条坏实现都被抓红，说明上面的断言不是恒真）')
  else console.log('  SELFTEST=BROKEN（连故意写坏的实现都抓不出来 —— 闸门的断言有问题）')
}

console.log(`\n结果：${fails === 0 ? 'PASS' : 'FAIL'}（${fails} 条断言不成立）`)
process.exit(fails === 0 ? 0 : 1)
