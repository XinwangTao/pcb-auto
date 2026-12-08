/**
 * 证据层清单：哪些层**已经真的实现**，哪些是**必需但未实现**。
 *
 * ── 为什么需要这张表，而不是在各处 if 判断 ──────────────────────────
 *
 * `board-verdict.mjs` 的规则 A 说：「必需但未执行的层」非空 ⇒ 结论最高 CONDITIONAL。
 * 那条规则要生效，就必须有一个**单一真源**回答「哪些层算必需」。
 *
 * 若把这个判断散落在代码里（这个脚本 if 一下、文档里写一句），结果一定是：
 * 某个层悄悄从必需集里消失，然后结论自动变成 VERIFIED —— 而**没人改过任何判据**。
 * 这正是本仓库反复记的「免罪符」形状。
 *
 * 所以：这张表是**数据**，改它要改这个文件（会被 `test/board-verdict-gate.mjs`
 * 盯住，且改动必须同步 `docs/`）。
 *
 * ── 现状的诚实说明（2026-12-08）────────────────────────────────────
 *
 * pcb-auto 真正实现的层是 L1（官方 ERC/DRC + 制造包齐全）与 L0（设计静态电气自检）。
 * L2–L6 全部**不存在**：我们从来没有做过电气仿真、降额核算、爬电间隙、走线 I²R、
 * 变异自证（board-verdict 这一层才有，且目前只覆盖闸门而非板子）。
 *
 * 因此按规则 A，**pcb-auto 现在对任何一块板的结论最高只能是 CONDITIONAL**。
 * 这不是缺陷清单，是当前真实能力的准确表达 —— 写进结论里比藏起来好。
 *
 * 每项的 `why` 必须写「为什么它算必需」，否则下一个人会以为可以随手删掉。
 *
 * @module pcb-auto/board-layers
 */

/**
 * @typedef {object} LayerSpec
 * @property {string} id       稳定标识（文档与证据包按它引用）
 * @property {string} name     一句话说明
 * @property {boolean} implemented  这一层在 pcb-auto 里**真的**跑了吗
 * @property {boolean} required    这一层是否算「必需」（算的话未实现 ⇒ 进 notRun）
 * @property {string} why      为什么必需 / 为什么还不存在
 */

/** @type {LayerSpec[]} */
export const LAYERS = [
  {
    id: 'L0',
    name: '设计静态电气自检（图论：电源可追溯、接地、网络闭合、引脚合法性）',
    implemented: true,
    required: true,
    why: 'DRC 只查几何。电池不供电、网络悬空、引脚映射错这类错，跑完流水线也查不出来'
      + '（scripts/audit-design.js，接在 run-all.ps1 第 2.5 步）。',
  },
  {
    id: 'L1',
    name: '官方 ERC/DRC + 制造包齐全（fabcheck）',
    implemented: true,
    required: true,
    why: '「能不能下单」的唯一权威就是这个退出码（AGENTS.md §三条不许）。'
      + '它不查电气间距之外的电路正确性，但它是必要条件。',
  },
  {
    id: 'L2',
    name: '电气仿真（工作点 / 瞬态，验证节点电压与元件电流断言）',
    implemented: false,
    required: true,
    why: '必需：**没有任何仿真，就无法声称电路按设计工作**。'
      + '我们没实现：需要 SPICE 引擎与网表提取，属于独立工程。'
      + '在它存在之前，pcb-auto 的结论最高 CONDITIONAL。',
  },
  {
    id: 'L3',
    name: '器件降额核算（工作应力 vs 额定值，按 profile 的降额系数）',
    implemented: false,
    required: true,
    why: '必需：**「在额定内」不等于「能长期工作」**，降额不足的板子会早期失效。'
      + '我们没实现：需要每个器件的额定表与最坏工况应力（后者要 L2）。',
  },
  {
    id: 'L4',
    name: '电气间隙 / 沿面爬电几何核验',
    implemented: false,
    required: true,
    why: '必需：**间距不够是安全隐患**，且 DRC 的规则集不覆盖安规阈值。'
      + '我们没实现：需要从铜层几何算异网最小间距与沿板面爬电路径，阈值必须来自用户 spec。',
  },
  {
    id: 'L5',
    name: '走线 I²R 直流压降 / 电流密度估算',
    implemented: false,
    required: false,
    why: '**非必需**（只作预警，不判阻断）：细长走线在大电流下有压降与温升。'
      + '缺它不构成「不能声称通过」的理由，但会在证据包里记为未执行。',
  },
  {
    id: 'L6',
    name: '板级变异自证（对证据施加变异，统计击杀率）',
    implemented: false,
    required: true,
    why: '必需：**一个抓不到已知缺陷的检查器，它的「通过」没有意义**。'
      + '注意区分：`test/` 下的闸门已有 `--selftest-red` 与击杀率（`test/mutation-kill-gate.mjs`），'
      + '那是**对闸门自身**的自证；这里说的是**对一块板**的自证，尚未实现。',
  },
]

/** 已实现且必需的层 id —— 证据包用来说明「哪些真跑了」。 */
export const IMPLEMENTED_REQUIRED = LAYERS.filter((l) => l.implemented && l.required).map((l) => l.id)

/**
 * **必需但未实现**的层 —— 直接喂给 `arbitrate()` 的 `notRun`。
 *
 * 规则 A 靠它生效。这个函数返回非空，就意味着结论最高只能是 CONDITIONAL。
 * @returns {string[]} 形如 `L2 电气仿真（工作点 / 瞬态…）—— 未实现：<why>`
 */
export function requiredNotRun() {
  return LAYERS
    .filter((l) => l.required && !l.implemented)
    .map((l) => `${l.id} ${l.name} —— 未实现：${l.why}`)
}

/**
 * 非必需且未实现的层 —— 也进 notRun（如实记录），但不因它单独压低结论。
 *
 * 与 `requiredNotRun()` 分开，是因为**「没有它就不能声称通过」**和
 * **「没有它只是少一条信息」**是两种不同强度的缺失，混在一起会让读者无法判断轻重。
 * @returns {string[]}
 */
export function optionalNotRun() {
  return LAYERS
    .filter((l) => !l.required && !l.implemented)
    .map((l) => `${l.id} ${l.name} —— 未执行（非必需）：${l.why}`)
}
