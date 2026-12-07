/**
 * _manifest-decide.mjs —— 「闸门运行期间输入被换掉」的**纯函数判据**。
 *
 * ── 为什么这件事需要一个判据，而不是一句注释 ───────────────────────
 *
 * 本仓库反复踩过同一个坑：闸门在跑到一半时，它的**输入**被另一个进程换掉了。
 *
 * | 时刻 | 输出了什么 | 闸门结论 |
 * |---|---|---|
 * | 2026-12-07 21:07 | `out/_probe/fab-census.json` n=237 | numbers-consistency **PASS 16/16** |
 * | 21:16 | 同一文件被某轮普查覆盖成 n=243 | **FAIL 9/16** |
 * | 21:41 | 还原回 237 | **PASS 16/16** |
 * | 23:1x | 又被覆盖成 253 | **FAIL** |
 *
 * 同一份**一个字都没改**的文档，28 分钟内四个相反结论。
 *
 * 另一类同样：`scripts/pipeline3.js` 被并行会话反复改写，于是 `docs/FAILURES.md` 里
 * 绑在它上面的一百多处行号锚点整体位移，`doc-refs` 转红 —— 而文档内容是对的。
 *
 * 这两类的共同点：**红的不是「内容错了」，是「量的时候对象在动」。**
 * 把它们报成「发现了失败」（退出码 1）是**归因错误**：读者会去改文档/改锚点，
 * 而那是把正确的文档改错。正确的说法是「这一次没量成」，退出码 2。
 *
 * ── 免罪符防护（这一条比判据本身更重要）──────────────────────────
 *
 * 「输入变了 ⇒ 退 2」很容易腐化成「凡是红的都说输入变了」。
 * 所以这个判据有两条硬约束：
 *   1. **只有哈希真的不同才判 2。** 不是「可能变了」，不是「mtime 可疑」，是逐字节比对。
 *   2. **输入没变时，闸门自己的结论一分不改**：0→通过、1→失败、2→环境。
 *      绝不允许「因为怀疑它在动，所以把 1 说成 2」。
 * 这两条由 `test/gates-manifest-gate.mjs` 的表驱动用例钉住，正反两向都测。
 *
 * 纯函数、零依赖、不碰磁盘 —— 这样它才能被穷举测试，而不是只能靠撞大运触发。
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 判据版本。改了规则就改它，别让读 JSON 的人以为规则没动过。 */
export const MANIFEST_SCHEMA_VERSION = '1.0'

/**
 * 默认要盯的输入集。
 *
 * 为什么是这几个（每一个都对应一次真实事故，不是拍脑袋）：
 *
 * - `out/_probe/fab-census.json` —— 已发布的冻结测量，8 个入口的数字真源。
 *   普查曾默认写它，于是**每次普查都在换闸门的输入**（2026-12-07 夜四跑两红两绿）。
 *   现已改为默认写 `out/fab-census.last.json`，但**并行会话仍可能手工覆盖它**，
 *   所以这条监视必须留着。
 * - `docs/MEASUREMENTS.md` —— 数字权威页。`numbers-consistency` 拿它和快照对账，
 *   它一变，对账的结论就不再是关于「同一对东西」的。
 * - `scripts/pipeline3.js` —— 被并行会话改写十余次。`docs/*` 里一百多处行号锚点绑着它，
 *   它一改，`doc-refs` / `doc-anchors` 的结论立刻不可信（而且看得出来是机械位移）。
 * - `README.md` —— 首页也有数字，同样被 `numbers-consistency` 对账。
 * - `docs/FAILURES.md` —— `doc-refs` / `doc-anchors` 的主对象之一。
 *
 * 刻意**不**把整个 `out/` 放进来：闸门自己会写 `out/`（普查、探测文件），
 * 那会让每一条闸门都「输入变了」，机制立刻退化成「永远退 2」的免罪符。
 * 监视集必须是**只读输入**，不是工作区。
 */
export const DEFAULT_INPUTS = [
  'out/_probe/fab-census.json',
  'docs/MEASUREMENTS.md',
  'docs/FAILURES.md',
  'scripts/pipeline3.js',
  'README.md',
]

/**
 * 对一组输入文件取内容快照（路径 → sha256 前 16 位；不存在记 null）。
 *
 * 放在这个模块里（而不是 `run-gates.mjs` 内部）有两个具体理由：
 *   1. **单一实现**：闸门要证明「输入变了会被发现」，它必须测**真的那段代码**，
 *      不能在自己文件里重写一遍哈希逻辑 —— 那就变成「测的是测试自己的实现」。
 *   2. **可确定性验证**：有了导出的函数，测试可以造一个临时目录、改一个文件、
 *      再取一次快照，两向都验（改了必发现 / 没改必不发现），不依赖任何时序巧合。
 *
 * 用 sha256 而不是 mtime：mtime 会被 touch、被 checkout、被并行进程无意改掉，
 * 而 `git checkout` 恢复内容时 mtime 会变、内容不变 —— 那会造出**假阳性** 2。
 * 反过来 `copy /b` 保 mtime 的写法又会造假阴性。哈希是唯一诚实的判据。
 *
 * @param {{root:string, paths:string[]}} opt
 * @returns {{manifest:Record<string,string|null>, ok:boolean, reason:string}}
 */
export function snapshotInputs(opt) {
  const { root, paths } = opt
  const manifest = {}
  try {
    for (const spec of paths) {
      /*
       * 支持 **glob**（只认 `dir/*.ext` 与 `dir/**`，不引第三方库）。
       *
       * 为什么需要：不同闸门的「输入」不是同一批文件。`syntax-gate` 的输入是
       * **源码树**（含 out/_probe/ 下的一批 .py 量具），而 `cli-contract` 的输入
       * 只有 cli/ 与 core/。用一套全局集去套所有闸门，要么漏（.py 漂移看不见），
       * 要么噪声（每个闸门都被无关文件的改动判成没量成）。
       *
       * 所以：默认集兜底，**每道闸门可以再声明自己的输入**（见 run-gates 的 GATE_WATCH）。
       */
       const expanded = expandSpec(root, spec)
       if (!expanded.length) { manifest[spec] = null; continue }
       for (const rel of expanded) {
        const abs = join(root, rel)
        try {
          const buf = readFileSync(abs)
          manifest[rel] = createHash('sha256').update(buf).digest('hex').slice(0, 16)
        } catch (e) {
          // 「文件不存在」是一个**有意义的状态**（记 null），不是错误。
          // 但要分清「不存在」和「读不了」：后者（权限/IO）绝不能静默当成不存在，
          // 否则监视会对着一个永远 null 的路径空转。
          if (e && e.code === 'ENOENT') manifest[rel] = null
          else return { manifest, ok: false, reason: `读不了 ${rel}：${e && e.code}` }
        }
      }
    }
  } catch (e) {
    return { manifest, ok: false, reason: `取快照失败：${e && e.message}` }
  }
  return { manifest, ok: true, reason: '' }
}

/**
 * 把一个监视项展开成具体路径列表。不含 `*` 的原样返回（即使文件不存在 ——
 * 「不存在」本身是要监视的状态）。含 `*` 的按目录列举匹配。
 *
 * 刻意不实现完整 glob 语义（`**` 只当「本层全部」）：监视集必须**可预测、可复现**，
 * 一个过于聪明的模式匹配器会让「到底监了什么」变成需要推理的事。
 */
function expandSpec(root, spec) {
  if (!spec.includes('*')) return [spec]
  const dirPart = spec.slice(0, spec.lastIndexOf('/'))
  const pat = spec.slice(spec.lastIndexOf('/') + 1)
  const base = join(root, dirPart || '.')
  let entries
  try { entries = readdirSync(base, { withFileTypes: true }) } catch { return [] }
  // 把通配符模式转成一个安全的字面量正则：先把每个非 * 段里的正则元字符转义，
  // 再用 .* 连接各段。不用 '$&' 那种转义技巧 —— 它在某些替换上下文里是活的。
  const reSrc = '^' + pat.split('*').map(escapeRegExp).join('.*') + '$'
  const re = new RegExp(reSrc)
  return entries
    .filter((e) => e.isFile() && re.test(e.name))
    .map((e) => (dirPart ? dirPart + '/' : '') + e.name)
    .sort()
}

/** 转义正则元字符。单独一个函数，这样它自己可以被单独验证。 */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c)
}

/**
 * 比对两次快照，返回变化的文件。
 *
 * @param {Record<string, string|null>} before 路径 → sha256 前 16 位（不存在为 null）
 * @param {Record<string, string|null>} after
 * @returns {{path:string, before:string|null, after:string|null}[]}
 */
export function diffManifests(before, after) {
  const paths = new Set([...Object.keys(before || {}), ...Object.keys(after || {})])
  const out = []
  for (const p of paths) {
    const b = before ? before[p] : undefined
    const a = after ? after[p] : undefined
    /*
     * **只在一侧出现 = 中途出现或消失，那是变化，必须报。**
     *
     * 这里第一版写的是「任一侧 undefined 就跳过」，理由是「不要把缩小监视集
     * 本身判成输入变了」。那个理由在当时是错的，而且代价很大：
     * 2026-12-08 00:11，并行会话往 out/_probe/ 落了两个语法坏掉的一次性 .py，
     * syntax-gate 立刻红在这两个文件上（真失败，1），删掉又转绿 —— 而我的
     * 中途比对**对这两个文件完全没反应**，因为它们对新快照来说是「undefined」。
     * 也就是说：机制对「中途新增/删除文件」这一类最真实的漂移是瞎的。
     *
     * 正确判据：**同一道闸门的前后两次快照，监视规格必然相同**（同一次调用里
     * 算出同一个 gateWatched）。所以「只在一侧有」不可能是规格差异，
     * 只可能是文件真的出现了或真的没了 —— 两种情况都改变这道闸门的输入。
     *
     * 用 null 表示「那一次它不存在」，不要用 undefined（undefined 无法区分
     * 「不在监视集里」与「不存在」），这样输出里能直接读成 `null → abc123`（新增）。
     */
    const bv = b === undefined ? null : b
    const av = a === undefined ? null : a
    if (bv !== av) out.push({ path: p, before: bv, after: av })
  }
  // 排序让输出稳定（同一组变化永远得到同一行字，便于比对历史）
  out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
  return out
}

/**
 * 单条闸门该被记成什么。
 *
 * **注意判据的优先级**：输入变了 ⇒ ENV（2），**压过**闸门自己的结论。
 * 理由：如果量的时候对象在动，那个 0 也不能信（它可能只是恰好在那一瞬间一致），
 * 那个 1 更不能信（它可能纯粹是位移造成的假红）。两头都不可信 ⇒ 这一次没量成。
 *
 * 但输入**没**变时，闸门说什么就是什么 —— 这条是免罪符防护的核心。
 *
 * @param {{gateCode:number|null, changedInputs:{path:string, before:string|null, after:string|null}[]}} x
 * @returns {{verdict:'PASS'|'FAIL'|'ENV'|'ENV_INPUT_CHANGED'|'CRASH', code:number|null,
 *            gateCode:number|null, reason:string, changed:string[]}}
 */
export function decideGateVerdict(x) {
  const gateCode = x && typeof x.gateCode === 'number' ? x.gateCode : null
  const changed = Array.isArray(x && x.changedInputs) ? x.changedInputs : []
  const changedPaths = changed.map((c) => c.path)

  if (changed.length > 0) {
    return {
      verdict: 'ENV_INPUT_CHANGED',
      // 报 2：这一次没量成。不是「发现了失败」。
      code: 2,
      gateCode,
      // 把闸门自己的结论**保留下来**，但明确标成不可采信 ——
      // 藏掉它会让读者以为闸门没跑，留下它又可能被误读，所以显式说「不可采信」。
      reason: `运行期间输入被改写（${changedPaths.join('、')}）—— 本次结论不可采信。`
        + (gateCode === null ? '闸门未正常退出。' : `闸门自述退出码 ${gateCode}，但它量的对象在动，既不认通过也不认失败。`),
      // 给**对象**而不只是路径：输出要能打出「不存在 → 哈希」这种形状，
      // 只给路径的话读者分不清是「改了内容」还是「这个文件刚出现」。
      // 只给路径的话读者分不清是「改了内容」还是「这个文件刚出现」。
      changed: changed.map((c) => ({ path: c.path, before: c.before, after: c.after })),
    }
  }

  if (gateCode === 0) return { verdict: 'PASS', code: 0, gateCode, reason: '通过，且输入在运行期间未变', changed: [] }
  if (gateCode === 1) return { verdict: 'FAIL', code: 1, gateCode, reason: '发现了失败（输入在运行期间未变，所以这个失败是可信的）', changed: [] }
  if (gateCode === 2) return { verdict: 'ENV', code: 2, gateCode, reason: '环境问题（输入在运行期间未变）', changed: [] }
  return {
    verdict: 'CRASH',
    code: gateCode,
    gateCode,
    reason: gateCode === null
      ? '进程未正常退出（超时或被信号终止）。这既不是「代码有问题」也不是「通过」。'
      : `未知退出码 ${gateCode} —— 不猜它的含义（猜会把「被信号杀掉」说成「代码有问题」）。`,
    changed: [],
  }
}

/**
 * 整轮汇总。**优先级与逐条判据一致**：真失败 > 没量成 > 通过。
 *
 * 为什么真失败优先：如果有一道闸门在输入没变的情况下明确报了失败，
 * 那是一个**可以被复现的真实缺陷**，不该因为另一道闸门的输入漂移被整体盖成「没量成」。
 * 反过来，只有「没有真失败、但有输入漂移」时才报「没量成」。
 *
 * @param {{verdict:string}[]} results
 * @param {number} [unrun] 清单里有、但没跑到的条数
 */
export function aggregate(results, unrun = 0) {
  const cache = {}
  let gateCount = 0
  for (const r of results) {
    if (r.verdict !== 'ENV_INPUT_CHANGED') {
      cache[r.verdict] = (cache[r.verdict] || 0) + 1
      if (['PASS', 'FAIL', 'ENV', 'CRASH'].includes(r.verdict)) gateCount++
    } else {
      cache.ENV_INPUT_CHANGED = (cache.ENV_INPUT_CHANGED || 0) + 1
      gateCount++
    }
  }
  const pass = cache.PASS || 0
  const fail = cache.FAIL || 0
  const env = cache.ENV || 0
  const crash = cache.CRASH || 0
  const inputChanged = cache.ENV_INPUT_CHANGED || 0

  if (fail || crash) {
    return {
      passed: pass, gateCount, fail, env, crash, inputChanged, unrun,
      verdict: 'GATES=FAIL', exitCode: 1,
      why: '存在输入未变却确实失败的闸门 —— 这是可复现的真实缺陷，优先报出来',
    }
  }
  if (env || inputChanged || unrun) {
    return {
      passed: pass, gateCount, fail, env, crash, inputChanged, unrun,
      verdict: 'GATES=INCOMPLETE', exitCode: 2,
      why: inputChanged
        ? `${inputChanged} 道闸门的输入在运行期间被改写 —— 这一次没量成，不是发现了失败`
        : '有闸门没能在本机跑完（环境问题）—— 没量成不是失败',
    }
  }
  return {
    passed: pass, gateCount, fail, env, crash, inputChanged, unrun,
    verdict: 'GATES=PASS', exitCode: 0,
    why: '全部通过；本次测量期间被监视的输入文件均未发生变化（确定性测量）',
  }
}
