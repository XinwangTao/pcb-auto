/**
 * 板级放行结论仲裁器 —— 硬编码状态机，按严格降序优先级确定性裁定。
 *
 * ── 这个东西从哪来、为什么值得吸收 ────────────────────────────────
 *
 * 思路吸收自 BoardProof（minrbook/boardproof-agent，Apache-2.0）的
 * `verdict_arbiter.py`。它值得吸收的原因不是「多了一组词」，而是两种病它治得住：
 *
 * ① **把「没测」说成「通过」**。pcb-auto 在此之前，一块板跑完流水线、fabcheck 退 0，
 *    读的人很容易以为「验过了」。可我们**从来没做过电气仿真、降额、爬电间隙、
 *    走线 I²R** —— 那些层一直不存在。'not_run' 通道让这件事在机器层面可见。
 * ② **把不同性质的东西混成一个数字**。阻断原因、灰区项、待人工处理、未执行层
 *    是四种完全不同的东西。折成一个「失败」之后，读者无法据此决定下一步做什么。
 *
 * ── 与 pcb-auto 原有契约的关系（这是最重要的一段）─────────────────
 *
 * 本仓库的硬规矩是：**「能不能下单」的唯一权威是 fabcheck 的退出码**，不是
 * `_run.json.ok`（见 AGENTS.md §三条不许）。所以本模块：
 *
 *   · **不取代 fabcheck**。它把 fabcheck 的结论当作一个**必须满足的下界**吃进来。
 *   · **只能降级，永不升级**。`fabcheck` 说不可下单 ⇒ 结论至少是 BLOCKED；
 *     本模块任何时候都不能把一个阻断的板判成 CONDITIONAL 或 VERIFIED。
 *     这条不变式由 `test/board-verdict-gate.mjs` 用穷举组合钉住。
 *   · **不新增第二个权威数值**。它输出的 verdict 不是「可下单性」，
 *     而是「关于这块板我们到底敢声称什么」。两者不是同一个问题。
 *
 * ── 六态与优先级 ──────────────────────────────────────────────────
 *
 *   ENV_NOT_READY > UNVERIFIED_CHECKER > BLOCKED > HOLD_FOR_HUMAN_ECO > CONDITIONAL > VERIFIED
 *
 * 顺序不是随意排的：环境没就绪时任何结论都无意义；检查器自身不自证时，
 * 它报的「通过」不可信；确定性硬伤压过一切「可以修一下」；人工改动事项压过灰区。
 *
 * @module pcb-auto/board-verdict
 */

/** 六态。**只增不改语义**：已有消费者按字符串比对。 */
export const VERDICT = Object.freeze({
  ENV_NOT_READY: 'ENV_NOT_READY',
  UNVERIFIED_CHECKER: 'UNVERIFIED_CHECKER',
  BLOCKED: 'BLOCKED',
  HOLD_FOR_HUMAN_ECO: 'HOLD_FOR_HUMAN_ECO',
  CONDITIONAL: 'CONDITIONAL',
  VERIFIED: 'VERIFIED',
})

/** 严格降序优先级（数字小 = 优先级高）。导出给闸门与文档引用，不让人手抄顺序。 */
export const PRIORITY = Object.freeze({
  ENV_NOT_READY: 0,
  UNVERIFIED_CHECKER: 1,
  BLOCKED: 2,
  HOLD_FOR_HUMAN_ECO: 3,
  CONDITIONAL: 4,
  VERIFIED: 5,
})

/**
 * 各证据层汇总后的发现项。**四类原因分四个通道，永不合并且互相覆盖**。
 *
 * @typedef {object} Evidence
 * @property {string[]} [envErrors]     环境前置失败（EDA 未连接、缺 pwsh…）
 * @property {number|null} [minKillRate] 该档位要求的变异击杀率下限；null = 不要求自证
 * @property {number|null} [killRate]    实测击杀率；null = 自证未产出（**按未达标处理**）
 * @property {string[]} [blockers]       确定性硬伤
 * @property {string[]} [ecoItems]       需要人工改版的事项（越界修复/超出写回边界）
 * @property {string[]} [conditionals]   灰区项（可放行但需签核）
 * @property {string[]} [notRun]         **必需但未执行**的层（规则 A）
 * @property {boolean}  [fabcheckOrderable] fabcheck 的结论。**失败闭合：缺省按 false 处理**
 * @property {string[]} [layerErrors]    证据层自身出错（采集失败、层崩溃）
 */

/**
 * 把「确定性阻断原因」算出来。
 *
 * **失败闭合**：`fabcheckOrderable` 缺省为 false —— 没显式给「可下单」就当不可下单。
 * 这条是刻意的不对称：忘记传参数时应该更保守，不是更宽松。
 *
 * @param {Evidence} ev
 * @returns {string[]}
 */
function collectBlockers(ev) {
  const reasons = [...(ev.blockers || [])]
  if (ev.fabcheckOrderable !== true) {
    reasons.push('[fabcheck] 未确认可下单（失败闭合：VERIFIED / CONDITIONAL 都要求 fabcheck 退 0）')
  }
  for (const item of (ev.layerErrors || [])) reasons.push(`[LAYER_ERROR] ${item}`)
  return reasons
}

/**
 * 裁定。纯函数，不读文件、不调外部命令、不看任何模型意见。
 *
 * 模型/启发式只能经 `conditionals` 贡献灰区项 —— 因此永远无法推翻 BLOCKED，
 * 任何档位也不得把模型意见升成阻断（那会把「我不确定」说成「这板子坏了」）。
 *
 * @param {Evidence} evidence
 * @returns {{verdict:string, reasons:string[], humanEco:string[], conditionals:string[],
 *            notRun:string[], explanation:string}}
 */
export function arbitrate(evidence = {}) {
  const ev = evidence || {}
  // 四个通道各自复制一份：调用方传进来的数组不允许被本函数改写
  const humanEco = [...(ev.ecoItems || [])]
  const conditionals = [...(ev.conditionals || [])]
  const notRun = [...(ev.notRun || [])]

  const pack = (verdict, reasons, explanation) => ({
    verdict,
    // reasons 只装**确定性阻断原因**。CONDITIONAL / VERIFIED / HOLD 时它必须为空 ——
    // 把灰区项塞进 reasons，读者就分不清「这板子有硬伤」和「这板子要签个字」。
    reasons,
    humanEco,
    conditionals,
    notRun,
    explanation,
  })

  // ① 环境没就绪：拒绝运行，不伪造通过项
  const envErrors = [...(ev.envErrors || [])]
  if (envErrors.length) {
    return pack(VERDICT.ENV_NOT_READY, envErrors,
      '环境前置未就绪 —— 任何层的结果都不可信，拒绝给结论')
  }

  const blockers = collectBlockers(ev)

  /*
   * ② 检查器自证未达标。
   *
   * `killRate === null`（自证没产出结果）**按未达标处理**——这是关键的不对称。
   * 反过来（没产出就当通过）会让「检查器根本没验证过自己」变成一种优势。
   */
  if (ev.minKillRate !== null && ev.minKillRate !== undefined) {
    const kr = (ev.killRate === null || ev.killRate === undefined) ? null : Number(ev.killRate)
    if (kr === null || !Number.isFinite(kr) || kr < Number(ev.minKillRate)) {
      const summary = kr === null
        ? `[UNVERIFIED_CHECKER] 要求变异击杀率 ≥ ${ev.minKillRate}，但自证未产出结果 —— 检查器有没有能力发现问题，未知`
        : `[UNVERIFIED_CHECKER] 变异击杀率 ${kr} < 要求 ${ev.minKillRate} —— 检查器对已知缺陷不敏感`
      // 硬伤一并列出，不隐瞒：自证未达标**不是**「可以忽略真实缺陷」的理由
      return pack(VERDICT.UNVERIFIED_CHECKER, [...blockers, summary],
        '检查器自身没能证明它会发现问题 —— 它报的「通过」不可信')
    }
  }

  // ③ 确定性硬伤
  if (blockers.length) {
    return pack(VERDICT.BLOCKED, blockers,
      '存在确定性硬伤 —— 不得被灰区项、模型意见或其它层的通过覆盖')
  }

  // ④ 需要人工改版：中止自动写回，保持工程不变
  if (humanEco.length) {
    return pack(VERDICT.HOLD_FOR_HUMAN_ECO, [],
      '有待人工处理的改版事项 —— 自动修复越界，且没有硬伤阻断')
  }

  /*
   * ⑤ 规则 A：**必需层未执行 ⇒ 结论最高 CONDITIONAL**。
   *
   * 这是整个模块存在的核心理由。pcb-auto 至今**没有**电气仿真、降额核算、
   * 爬电间隙、走线 I²R —— 这些层一直不存在。以前它们「不存在」这件事
   * 在结论上完全不可见：fabcheck 退 0 就等于「可以了」。
   *
   * 现在它们进 notRun ⇒ 结论最高 CONDITIONAL ⇒ 机器层面**不可能**报 VERIFIED。
   * 想拿到 VERIFIED，必须先把这些层真的做出来（或显式把层从必需集里去掉并说明理由）。
   */
  if (conditionals.length || notRun.length) {
    const parts = []
    if (conditionals.length) parts.push(`${conditionals.length} 项灰区待签核`)
    if (notRun.length) parts.push(`${notRun.length} 个必需层未执行`)
    return pack(VERDICT.CONDITIONAL, [],
      `无硬伤，但${parts.join('、')} —— 最高只能带条件放行`)
  }

  return pack(VERDICT.VERIFIED, [],
    '环境就绪、硬伤为空、必需层全部执行、无灰区项')
}

/**
 * 比较两个结论的**好坏**，返回 -1 / 0 / 1（负数 = a 更差）。
 *
 * ── 为什么换成这个名字 ────────────────────────────────────────────
 *
 * 最初写的是 `isNotBetterThan(a, b) => PRIORITY[a] >= PRIORITY[b]`。
 * 那个名字与实现方向是**矛盾**的，而且我是被自己的闸门抓出来的：
 * 闸门用 `isNotBetterThan(ENV_NOT_READY, VERIFIED)` 断言「环境错误不会让结论变好」，
 * 而它返回 false（因为 0 >= 5 不成立）—— 断言失败，但**程序是对的、函数是错的**。
 *
 * 「不优于」这种双重否定在中文和英文里都极易读反。改成 `compareSeverity` +
 * 显式说「负数 = a 更差」，读代码的人不需要在脑子里翻两下。
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} <0 a 更差（更严格）；0 相同；>0 a 更好
 */
export function compareSeverity(a, b) {
  const pa = PRIORITY[a]
  const pb = PRIORITY[b]
  if (pa === undefined || pb === undefined) {
    throw new Error(`未知结论：${pa === undefined ? a : b}（可用：${Object.keys(PRIORITY).join(', ')}）`)
  }
  // PRIORITY 数字大 = 更好 ⇒ a 更好时返回正数
  return pa - pb
}
