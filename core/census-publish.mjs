/**
 * 快照发布：把「一次测量」提升为「已发布的证据」。
 *
 * ── 为什么发布必须是一个显式动作 ──────────────────────────────────
 *
 * `out/_probe/fab-census.json` 是**入库文件**：随仓库发布的冻结测量，也是
 * `docs/MEASUREMENTS.md` / `README.md` 等 8 个入口的唯一数字真源。
 *
 * 它原先由 `fab-census.py` 直接写死路径写入 —— 于是**每一次普查都覆盖它**。
 * 实测（2026-12-07 夜，同一份一个字都没改的文档，28 分钟内四个相反结论）：
 *
 *   21:07 快照 n=237 → numbers-consistency PASS 16/16
 *   21:16 被某轮普查覆盖成 n=243 → FAIL 9/16
 *   21:41 手工还原回 237 → PASS
 *   23:1x 又被覆盖成 n=253 → 再次 FAIL
 *
 * 这不是「文档有错」，是「锚点被换掉了」。两者处置完全相反：
 * 前者要改文档，后者要**别让测量覆盖证据**。混在一起时，人会去改那份**正确的**文档。
 *
 * 所以现在分三步：
 *   1. 普查默认写 `out/fab-census.last.json` —— 一次测量，不入库，随便覆盖。
 *   2. 想让读数成为证据，必须显式 `pcb census publish`。
 *   3. 发布时盖上 `published_at` 与 `measurement_id`，后者**可被任何人重算核对**。
 *
 * ── measurement_id 为什么能重算 ──────────────────────────────────
 *
 * id 是「测量内容」的哈希，**不含** `published_at` / `measurement_id` 两个戳记字段。
 * 这样：
 *   - 重复发布同一份测量得到同一个 id（幂等，不会因为时间不同而变化）；
 *   - 任何人拿到快照都能自己重算 id 并核对（不需要信任发布者）；
 *   - 迁移旧快照（补戳记）不会改变 id 的含义。
 *
 * 键序必须稳定（用排序后的键序列化），否则同一份数据在不同 Node 版本/不同
 * 插入顺序下会算出不同哈希 —— 那会让 id 变成「谁发的谁说了算」，失去可核对性。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 戳记字段：不参与 id 计算（否则 id 依赖它自己，永远算不出稳定值）。 */
export const STAMP_FIELDS = ['published_at', 'measurement_id']

/** 归档位置（相对仓库根）。 */
export const EVIDENCE_PATH = 'out/_probe/fab-census.json'
/** 一次测量的默认落点。 */
export const MEASUREMENT_PATH = 'out/fab-census.last.json'

/** 稳定序列化：对象键排序、数组保序。 */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(v).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}'
}

/**
 * 由测量内容算出 measurement_id（sha256 前 12 位大写）。
 * @param {object} snap 快照对象（含或不含戳记字段都可）
 */
export function measurementId(snap) {
  const body = {}
  for (const k of Object.keys(snap)) {
    if (STAMP_FIELDS.includes(k)) continue
    body[k] = snap[k]
  }
  return createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex').slice(0, 12).toUpperCase()
}

/**
 * 校验一份测量是否**完整到可以当证据**。
 *
 * 这是发布闸门的核心：宁可拒绝发布，也不要把「没量成」的东西盖上发布戳。
 * 一旦盖上，下游 8 个入口就会把它当权威数字引用，而且**没有任何迹象**表明它不完整。
 *
 * @param {object} snap
 * @returns {{ok:boolean, problems:string[]}}
 */
export function validateForPublish(snap) {
  const problems = []
  if (!snap || typeof snap !== 'object') return { ok: false, problems: ['不是一个 JSON 对象'] }

  // ① 必须有样本。`dirs: 0` 不是「全部通过」，是**没有样本**。
  const n = snap.all && snap.all.n
  if (!Number.isFinite(n) || n <= 0) {
    problems.push(`样本数为 ${n}（0 或缺失 = 没有样本，不能作为发布证据；「0/0 读成 100%」是同一类错误）`)
  }

  // ② 必须有时刻，且带时区。没有 as-of 的数字没有意义。
  if (!snap.measured_at || !/[+-]\d{2}:\d{2}$|Z$/.test(String(snap.measured_at))) {
    problems.push(`measured_at = ${JSON.stringify(snap.measured_at)}（需要带时区的 ISO-8601；没有 as-of 的读数不可引用）`)
  }

  // ③ 不许有超时样本。超时是「没量到」，不是「通过」也不是「阻断」。
  const timedOut = Number(snap.dirs_timed_out || 0)
  if (timedOut > 0) {
    problems.push(`有 ${timedOut} 个目录超时未完成（超时 = 没量成。带上它发布会让「可打样率」的分母里混进没量到的样本）`)
  }

  // ④ 行数必须与汇总一致，否则汇总与明细对不上，谁都说不清哪个是对的。
  if (Array.isArray(snap.rows) && Number.isFinite(n) && snap.rows.length !== n) {
    problems.push(`rows 有 ${snap.rows.length} 条，但 all.n = ${n} —— 汇总与明细不一致`)
  }

  // ⑤ 必须有可复算命令。一份不能复现的读数只是故事。
  if (!snap.reproduce || typeof snap.reproduce !== 'string' || snap.reproduce.length < 10) {
    problems.push('缺少 reproduce（复算命令）；没有复算方式的数字不可引用')
  }

  return { ok: problems.length === 0, problems }
}

/**
 * 发布：读一份测量 → 校验 → 盖戳 → 原子写入证据路径。
 *
 * @param {{root:string, from?:string, dryRun?:boolean, now?:Date}} opt
 * @returns {{ok:boolean, reason:string, id?:string, from?:string, to?:string,
 *            dryRun?:boolean, problems?:string[], changed?:boolean, counts?:object}}
 */
export function publishCensus(opt) {
  const root = opt.root
  const fromRel = opt.from || MEASUREMENT_PATH
  const fromAbs = join(root, fromRel)
  const toAbs = join(root, EVIDENCE_PATH)
  const now = opt.now || new Date()

  if (!existsSync(fromAbs)) {
    return {
      ok: false,
      reason: `找不到要发布的测量：${fromRel}。先跑 \`node cli/pcb.mjs census --settle 180\` 产出一次测量。`,
    }
  }

  let snap
  try {
    snap = JSON.parse(readFileSync(fromAbs, 'utf8'))
  } catch (e) {
    return { ok: false, reason: `读不懂 ${fromRel} 的 JSON：${e && e.message}` }
  }

  const v = validateForPublish(snap)
  if (!v.ok) {
    return {
      ok: false,
      reason: '这份测量不完整，拒绝发布（宁可没有新证据，也不要把「没量成」盖上发布戳）',
      problems: v.problems,
    }
  }

  const id = measurementId(snap)

  // 幂等：内容没变就只补/更新戳记时间，id 不变。
  let prev = null
  if (existsSync(toAbs)) {
    try { prev = JSON.parse(readFileSync(toAbs, 'utf8')) } catch { prev = null }
  }
  const prevId = prev ? measurementId(prev) : null
  const sameContent = prev != null && prevId === id

  const stamped = {
    ...snap,
    published_at: now.toISOString(),
    measurement_id: id,
  }

  // 即使内容相同也重写一次：要让 published_at 反映「最后一次确认发布」的时间。
  // 但把「内容是否变化」如实说出来，别让读者以为数字更新了。
  if (!opt.dryRun) {
    // 原子写：先写 tmp 再 rename（同盘 rename 原子），避免读者读到半个文件。
    /*
     * 先建目录。**这是一个真缺陷的修复，不是防御性编程**：
     *
     * 实测（2026-12-08）：在临时根目录里发布一份合法测量，直接失败并报
     *   ENOENT: no such file or directory, open '...\out\_probe\fab-census.json.tmp.38668'
     *
     * 那句报错说的是**临时文件名**，不是「目录不存在」—— 读的人会去找那个 tmp，
     * 而它当然不存在。什么时候目录会缺？全新克隆、手动清理过 out/、
     * CI 从缓存恢复 out/。而这是唯一能把测量提升为证据的入口。
     *
     * mkdirSync(recursive) 幂等、无副作用；「建目录」不等于「建证据」，
     * 与「发布必须显式」的语义不冲突。
     */
    try {
      mkdirSync(dirname(toAbs), { recursive: true })
    } catch (e) {
      return { ok: false, reason: `建不出证据目录 ${dirname(toAbs)}：${e && e.message}` }
    }
    const tmp = `${toAbs}.tmp.${process.pid}`
    try {
      writeFileSync(tmp, JSON.stringify(stamped, null, 2) + '\n', 'utf8')
      renameSync(tmp, toAbs)
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* tmp 可能没建起来，尽力清理 */ }
      return { ok: false, reason: `写证据文件失败：${e && e.message}` }
    }
  }

  return {
    ok: true,
    // 措辞必须区分「真的写盘了」与「只预演」：说「已刷新」却什么都没写，是谎报副作用。
    reason: sameContent
      ? (opt.dryRun
        ? `预演：内容与已发布证据一致，可以发布（id 未变 ${id}）`
        : `内容与已发布证据一致（id 未变 ${id}），已刷新 published_at`)
      : (opt.dryRun
        ? `预演：将发布新测量并替换旧证据（旧 id ${prevId} → 新 id ${id}）`
        : (prev
          ? `已发布新测量，替换旧证据（旧 id ${prevId} → 新 id ${id}）`
          : `已发布首份证据（id ${id}）`)),
    id,
    from: fromRel,
    to: EVIDENCE_PATH,
    dryRun: !!opt.dryRun,
    changed: !sameContent,
    counts: {
      n: snap.all.n,
      fabOk: snap.all.fab_ok,
      blocked: snap.all.fab_blocked,
      measuredAt: snap.measured_at,
    },
  }
}

/**
 * 核对一份已发布证据：重算 id 并与文件里的戳记比对。
 *
 * 这是「不认自述」的落点 —— 任何人不信任发布者时，跑一次这个函数就够了。
 *
 * @param {{root:string, path?:string}} opt
 */
export function verifyPublished(opt) {
  const abs = join(opt.root, opt.path || EVIDENCE_PATH)
  if (!existsSync(abs)) return { ok: false, reason: `证据文件不存在：${opt.path || EVIDENCE_PATH}` }
  let snap
  try { snap = JSON.parse(readFileSync(abs, 'utf8')) } catch (e) {
    return { ok: false, reason: `读不懂证据文件：${e && e.message}` }
  }
  const missing = STAMP_FIELDS.filter((f) => !snap[f])
  if (missing.length) {
    return {
      ok: false,
      reason: `证据文件缺戳记字段：${missing.join('、')}（旧快照待迁移；用 pcb census publish --from ${opt.path || EVIDENCE_PATH} 补）`,
      missing,
    }
  }
  const recomputed = measurementId(snap)
  if (recomputed !== snap.measurement_id) {
    return {
      ok: false,
      reason: `measurement_id 对不上：文件写 ${snap.measurement_id}，按内容重算是 ${recomputed}`
        + '（说明内容被改过而戳记没更新，或戳记是手写的）',
      expected: recomputed,
      actual: snap.measurement_id,
    }
  }
  return { ok: true, id: snap.measurement_id, publishedAt: snap.published_at, n: snap.all && snap.all.n }
}
