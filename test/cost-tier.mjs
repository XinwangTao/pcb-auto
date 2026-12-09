#!/usr/bin/env node
/**
 * cost-tier · 成本档位与「成本代理量」量具（**量具，不是闸门**）
 *
 * ── 为什么需要 ────────────────────────────────────────────────────
 *
 * `pcb-auto` 一直在回答「能不能下单」。但「能下单」≠「划算」：打样价是**分档**的
 * （板框边长 ≤ 某个档位时同价，层数与孔数各自计费）。而本仓库的板框是**估出来的** ——
 * 现在的两处成本意识都只活在流水线内部、只影响「要不要再跑一轮紧凑优化」：
 *
 *   · `run-all.ps1` L1670-L1677（行号会漂，引用以原文为准）：`$FIVExFIVE_MIL2 = 1969 * 1969`，
 *     「打样按 5×5cm 内同价，小于这个尺寸再缩也省不到钱」，
 *     `$worthCompact = ($compCount -ge 8) -and ($area -ge $FIVExFIVE_MIL2)`；
 *   · `run-all.ps1` L1681-L1687：`$scale = Sqrt(fill) * 1.15`，下限夹到 `0.62`
 *     （理由写在 L1683-L1685：缩到 0.45 会让 0402/0603 位号丝印重叠）。
 *
 * 也就是说：**没有任何地方把成本当目标函数，也没有全库读数。** 本文件补上这两件事。
 * 它只产出读数，不改变任何退出码，不碰 `scripts/fabcheck.js`。
 *
 * ── 口径来源（写清出处，未证实的写明未证实）───────────────────────
 *
 * 1. 板框尺寸：**Gerber.zip 里 GKO 的外接矩形**（= 会被实际切出来的轮廓），
 *    解析口径与 `core/place-audit.mjs` 的 `parseGerberOutline`（L144-L171）逐条相同，
 *    并**直接调用** `placeAudit()` 取它的 `inputs.boardOutline`（不另造一套）。
 *    **默认只有生产值进档位**：Gerber 缺失 / 解不开 / 没有 GKO 的目录进 `unmeasured`，
 *    不许拿 `_run.json` 的声明尺寸凑一个档（声明值不是生产值）。要看宽口径跑
 *    `--allow-declared`，那时回退值单独计数（`geometryDeclaredFallback`）。
 * 2. 面积档阈值：
 *    · 50 mm：仓库内依据 = `run-all.ps1` L1670/L1676 的 1969 mil ≈ **50.01 mm**。
 *      本量具取**严格 50.0 mm**，与仓库常数差 0.01 mm（0.02 %）—— **未证实**哪个更贴报价；
 *      该差异写进 `SOURCES.boundary50`，不藏。
 *    · 100 mm：**按公开报价页口径，未在本仓库内部证实**（仓库里没有任何 10×10cm 的常数/注释）。
 * 3. 层数：Gerber.zip 里的铜层条目数（`*.GTL` + `*.GBL` + 内层 `*.G1..*.G32`）。
 * 4. 孔数：Excellon 钻孔文件里 `X..Y..` 行每条计 1 孔（G85 槽按 1 孔），跨文件按坐标去重后
 *    再计一次 —— 去重这条是照 `scripts/fabcheck.js` 的 `drill.duplicate` 警告口径
 *    （「孔数计费翻倍」）。**本文件自带实现，不 import fabcheck.js**：本轮那个文件正被
 *    另一个 worker 修改，量具不应当在别人改文件时把它的内部函数当契约。
 * 5. 器件占用面积 / 填充率：**全部来自 `placeAudit()` 的 `metrics.fill`**
 *    （courtyard = `scripts/relayout.mjs` 的 `SIZES` 碰撞盒；双面合并；`courtyardRatioComplete`
 *    明示分母全不全）。本文件不重算，只引用。
 *
 * ── 三条不许 ──────────────────────────────────────────────────────
 *
 * · **`costProxy` 不是钱。** 它是可比的**无量纲相对量**（1.0 = 5×5cm、2 层、少孔这一档的基准）。
 *   本文件不输出「XX 元」：那需要真实报价单，而本仓库一块板都没真正下单过。
 * · **档位阈值不算「已验证」。** 它们来自公开报价规则与仓库注释，**没有任何一块板被
 *   真正下单验证过**。凡推导不出来的，字段里标 `未证实`。
 * · **未知 ≠ 通过。** 量不到板框的目录单独进 `unmeasured`，**不并进任何档位、不进任何占比的
 *   分子或分母**；层数/孔数没量到时 `costProxy` 按基准系数算并单独写明「可能低估」。
 *
 * ── 退出码（永不使用 1）────────────────────────────────────────────
 *
 *   0 = 量具跑通（与成本高低无关：全库都在「贵档」也仍然是 0）
 *   2 = 没量成：`out/` 不存在 / 读不到 `core/place-audit.mjs` / `--selftest` 失败
 *
 * 用法:
 *   node test/cost-tier.mjs                    # 扫 out/ 并打印全库分布（默认只认 Gerber 生产值）
 *   node test/cost-tier.mjs --selftest         # 纯函数边界自检（不碰磁盘语料）
 *   node test/cost-tier.mjs --allow-declared   # 宽口径：Gerber 量不到的用 _run.json 声明值补，并单独计数
 *   node test/cost-tier.mjs --settle 0         # 关掉 census 同款沉淀窗口（默认 180s）
 *   node test/cost-tier.mjs --json             # 只打印机器可读的 JSON（不落盘）
 *   node test/cost-tier.mjs --no-write         # 不写 cost-tiers.last.json
 *   node test/cost-tier.mjs --out <path>       # 明细换个落点
 *   node test/cost-tier.mjs --root <dir>       # 换一个语料根（默认仓库根）
 *
 * 复算（写进报告的命令就是这两条，不带任何参数）：
 *   cd D:\dsh\ws\pcb-auto ; node test/cost-tier.mjs --selftest
 *   cd D:\dsh\ws\pcb-auto ; node test/cost-tier.mjs
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, mkdirSync, renameSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库根：`test/` 的上一级。 */
const ROOT = resolve(HERE, '..')
const MM_PER_MIL = 0.0254

// ─────────────────────────────────────────────────────────────────────────────
// 阈值与出处（全部是常量，任何一个改都会被 --selftest 的边界用例逼着改测试）
// ─────────────────────────────────────────────────────────────────────────────

/** 最便宜档的边长上限（mm）。来源：run-all.ps1 的 `$FIVExFIVE_MIL2 = 1969 * 1969`（本轮在 L1670/L1676）。 */
export const SIDE_CHEAP_MM = 50
/** 基础档的边长上限（mm）。**未证实**：仓库内没有对应常数，按公开报价页口径。 */
export const SIDE_BASE_MM = 100
/** 不要钱 / 不额外计费的孔数上限（cheap 档）。**未证实**：本量具选的可比刻度，不是报价费率。 */
export const HOLE_CHEAP_MAX = 100
/** base 档的孔数上限。**未证实**：同上。 */
export const HOLE_BASE_MAX = 300
/** costProxy 的孔数刻度：`holeFactor = 1 + holes / HOLE_PROXY_REF`。**未证实**：同上。 */
export const HOLE_PROXY_REF = 1000
/** compact-fit 的收缩下限（run-all.ps1：`if ($scale -lt 0.62) { $scale = 0.62 }`，本轮在 L1687）。 */
export const COMPACT_SCALE_FLOOR = 0.62
/** compact-fit 的安全系数（run-all.ps1：`Sqrt(fill) * 1.15`，本轮在 L1683-L1686）。 */
export const COMPACT_SAFETY = 1.15
/** compact-fit 的填充率触发条件（run-all.ps1：`$fill -lt 0.5`，本轮在 L1681）。 */
export const COMPACT_TRIGGER_FILL = 0.5
/** compact-fit 的器件数门槛（run-all.ps1：`$compCount -ge 8`，本轮在 L1677）。 */
export const COMPACT_MIN_COMPONENTS = 8
/** 仓库内的 5×5cm 同价阈值，单位 mil²（run-all.ps1 的 `$FIVExFIVE_MIL2`，本轮在 L1676）。 */
export const FIVExFIVE_MIL2 = 1969 * 1969

export const SOURCES = Object.freeze({
  boundary50: 'run-all.ps1 L1670/L1676: $FIVExFIVE_MIL2 = 1969*1969 mil（1969 mil = 50.01 mm）；本量具取严格 50.0 mm',
  boundary100: '按公开报价页口径（两位边均 ≤10 cm 为最便宜一档），**未在本仓库内部证实** —— 仓库内没有任何 10×10cm 常数',
  holeTiers: '孔数分档（100 / 300）与系数（1/1000）是本量具选的**可比刻度**，不是任何报价页的费率，**未证实**',
  layers: '层数按 Gerber.zip 铜层条目计数（GTL/GBL/内层 G1..G32）；仓库实测语料全部是 2 层',
  compactFit: 'run-all.ps1（本轮 L1670-L1687）: fill<0.5 且 器件≥8 且 面积≥1969² mil² 时按 max(0.62, Sqrt(fill)*1.15) 缩板框',
  courtyard: 'core/place-audit.mjs metrics.fill（SIZES 碰撞盒 / 双面合并 / courtyardRatioComplete 表明分母是否完整）',
  boardOutline: 'core/place-audit.mjs inputs.boardOutline（Gerber.zip 的 GKO 外接矩形，areaKind=bbox）',
  d6: 'docs/ARCHITECTURE.md §13.1 L302-303: d6 原方案 3144×2400 = 7,545,600 mil² → compact-fit 2123×1620 = 3,439,260 mil²（省 54.4%）',
})

// ─────────────────────────────────────────────────────────────────────────────
// 纯函数 1：面积档
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 几何面积档。**按「最长边」判**，不是按面积判：10×10cm 指的是每个方向都能放进那一档，
 * 所以 120×40 mm（面积才 48 cm²）仍然算 `over-100x100` —— 长边超了就是超了。
 *
 * @param {number} wMm
 * @param {number} hMm
 * @returns {'within-50x50'|'within-100x100'|'over-100x100'|null} 没量到板框时返回 null
 */
export function areaTierOf(wMm, hMm) {
  const w = Number(wMm)
  const h = Number(hMm)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const longSide = Math.max(w, h)
  if (longSide <= SIDE_CHEAP_MM) return 'within-50x50'
  if (longSide <= SIDE_BASE_MM) return 'within-100x100'
  return 'over-100x100'
}


// ─────────────────────────────────────────────────────────────────────────────
// 纯函数 2：成本档 + 成本代理量
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 一块板 → 成本档与成本代理量。**纯函数**：不读盘、不看时间、同一输入逐字节同输出。
 *
 * @param {{wMm?:number, hMm?:number, layers?:number|null, holes?:number|null, smtSides?:number|null}} [input]
 * @returns {{
 *   tier: 'cheap'|'base'|'over'|'unmeasured',
 *   areaTier: 'within-50x50'|'within-100x100'|'over-100x100'|null,
 *   areaMm2: number|null,
 *   costProxy: number|null,
 *   factors: {area:number|null, layers:number|null, holes:number|null},
 *   assumptions: {layers:boolean, holes:boolean},
 *   reasons: string[]
 * }}
 */
export function costTier(input = {}) {
  const reasons = []
  const w = Number(input.wMm)
  const h = Number(input.hMm)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return {
      tier: 'unmeasured',
      areaTier: null,
      areaMm2: null,
      costProxy: null,
      factors: { area: null, layers: null, holes: null },
      assumptions: { layers: false, holes: false },
      reasons: [`板框没量到（wMm=${formatNum(input.wMm)} / hMm=${formatNum(input.hMm)}）→ 不计入任何档位：未知 ≠ 通过`],
    }
  }

  const areaMm2 = w * h
  const longSide = Math.max(w, h)
  const shortSide = Math.min(w, h)
  const areaTier = areaTierOf(w, h)

  reasons.push(
    `areaTier=${areaTier}：最长边 ${round(longSide, 3)}mm（短边 ${round(shortSide, 3)}mm）、面积 ${round(areaMm2, 1)}mm²；` +
      `阈值 ${SIDE_CHEAP_MM}/${SIDE_BASE_MM}mm —— ${SOURCES.boundary50}；100mm 档 ${SOURCES.boundary100}`,
  )

  // ── 层数 ──────────────────────────────────────────────────────────────────
  const layers = Number.isFinite(input.layers) && input.layers > 0 ? Number(input.layers) : null
  const layerFactor = layers === null ? 1 : layers / 2
  if (layers === null) {
    reasons.push('层数未量到 → layerFactor 按 2 层基准 1.0 计（**可能低估**，不是「按 2 层通过」）')
  } else if (layers > 2) {
    reasons.push(`层数 ${layers} > 2 → layerFactor=${round(layerFactor, 3)}（≥4 层不在最便宜档，属常识性规则；费率未证实）`)
  }

  // ── 孔数 ──────────────────────────────────────────────────────────────────
  const holes = Number.isFinite(input.holes) && input.holes >= 0 ? Number(input.holes) : null
  const holeFactor = holes === null ? 1 : 1 + holes / HOLE_PROXY_REF
  if (holes === null) {
    reasons.push('孔数未量到 → holeFactor 按 1.0 计（**可能低估**）；' + SOURCES.holeTiers)
  } else if (holes > HOLE_CHEAP_MAX) {
    reasons.push(`孔数 ${holes} > ${HOLE_CHEAP_MAX} → holeFactor=${round(holeFactor, 3)}；${SOURCES.holeTiers}`)
  }

  // ── 面积代理因子：低于 5×5cm 不再便宜（run-all.ps1 L1670-L1671 的「同价」口径）──
  const areaFloorMm2 = SIDE_CHEAP_MM * SIDE_CHEAP_MM
  const areaFactor = Math.max(1, areaMm2 / areaFloorMm2)
  if (areaMm2 < areaFloorMm2) {
    reasons.push(
      `面积 ${round(areaMm2, 1)}mm² < ${areaFloorMm2}mm²（5×5cm）→ areaFactor 夹到 1.0：` +
        '再缩也省不到打样费（run-all.ps1 L1670-L1671 的口径）。这是**相对量**，不是金额',
    )
  }

  // ── 复合档：cheap / base 都是**2 层产品**的价，层数或孔数越界就落到 over ──────
  //    cheap = 最长边 ≤50mm 且 层数 ≤2 且 孔数 ≤100
  //    base  = 最长边 ≤100mm 且 层数 ≤2 且 孔数 ≤300
  //    over  = 其它（含 >100mm 的任一边、>2 层、孔数 >300）
  // 未测到的因子按「不越界」处理（并在 reasons 里写明**可能低估**），所以「未测」只会
  // 让档位偏低（看起来便宜），绝不会让档位偏高 —— 方向单一，读的人不会被骗。
  const withinCheap = areaTier === 'within-50x50'
  const withinBase = areaTier !== 'over-100x100'
  const layersTwoOrLess = layers === null || layers <= 2
  const holesCheapOk = holes === null || holes <= HOLE_CHEAP_MAX
  const holesBaseOk = holes === null || holes <= HOLE_BASE_MAX
  let tier
  const failed = []
  if (withinCheap && layersTwoOrLess && holesCheapOk) {
    tier = 'cheap'
  } else if (withinBase && layersTwoOrLess && holesBaseOk) {
    tier = 'base'
    if (!withinCheap) failed.push(`最长边 ${round(longSide, 3)}mm > ${SIDE_CHEAP_MM}mm`)
    if (!layersTwoOrLess) failed.push(`层数 ${layers} > 2`)
    if (!holesCheapOk) failed.push(`孔数 ${holes} > ${HOLE_CHEAP_MAX}`)
  } else {
    tier = 'over'
    if (!withinBase) failed.push(`最长边 ${round(longSide, 3)}mm > ${SIDE_BASE_MM}mm（${SOURCES.boundary100}）`)
    if (!layersTwoOrLess) failed.push(`层数 ${layers} > 2（≥4 层不在 2 层打样档）`)
    if (!holesBaseOk) failed.push(`孔数 ${holes} > ${HOLE_BASE_MAX}（${SOURCES.holeTiers}）`)
  }
  if (tier === 'cheap') {
    reasons.push(`复合档 tier=cheap：面积档已是 ${areaTier}，层数与孔数都没越界`)
  } else {
    reasons.push(`复合档 tier=${tier}：不满足更便宜档的条件 —— ${failed.join('；')}`)
  }

  if (Number.isFinite(input.smtSides) && input.smtSides > 1) {
    reasons.push(
      'smtSides=2：双面贴片会另算贴片/钢网费，但本仓库**从未下过 SMT 单**，' +
        '没有可引用的费率 —— 只记录，不并入 costProxy',
    )
  }

  const costProxy = areaFactor * layerFactor * holeFactor
  return {
    tier,
    areaTier,
    areaMm2: round(areaMm2, 3),
    costProxy: round(costProxy, 4),
    factors: { area: round(areaFactor, 4), layers: round(layerFactor, 4), holes: round(holeFactor, 4) },
    assumptions: { layers: layers === null, holes: holes === null },
    reasons,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 纯函数 3：「还能省多少」的上下界
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 一块板「还能省多少面积」的区间。**两界都有推导出处**，不是拍一个数。
 *
 * 上界 `hi`（最多能省）：`1 - courtyard面积 / 板框面积`
 *   courtyard 面积是器件本体面积和 —— 任何布局都不可能把器件叠在一起，所以板框面积
 *   不可能低于它（还不含布线通道）。因此这是「省的比例」的**上限**。
 *   ⚠ 当 `courtyardComplete=false`（有器件没命中 SIZES 表）时分子偏小 → `hi` 被**高估**，
 *   字段 `hiBasis` 会写明 `'incomplete-overestimate'`。
 *
 * 下界 `lo`（按本仓库现有流程真能拿到的那一档）：把 run-all.ps1 L1681-L1687 的 compact-fit
 * 规则原样套上去 ——
 *   触发条件：`fill < 0.5` 且 `器件数 ≥ 8` 且 `板框面积 ≥ 1969² mil²`
 *   收缩比例：`scale = max(0.62, Sqrt(fill) * 1.15)`，面积按 `scale²` 缩
 *   省的比例：`1 - scale²`
 *   条件不满足 → `lo = 0`（流水线不会为了这块板再缩一轮）
 * `scale` 的下限 0.62 有实测理由（run-all.ps1 L1683-L1685：缩到 0.45 丝印会重叠），
 * 所以这是**流程内**的保守下界，不是几何下界。
 *
 * 注意：这两界都是「愿意重跑一整条流水线」才拿得到 —— 布局后剪板框是死路
 * （docs/ARCHITECTURE.md §13.1：d6 剪完 68 个网络全断），且紧凑版必须重新过
 * DRC + fabcheck 才允许替换正式产物（run-all.ps1 L1715-L1719）。
 *
 * 另有一个**几何上完全可量、不依赖 SIZES 表**的第三个数 `cropOnly`
 * （`1 - 铜包络面积/板框面积`）：铜层实际画到哪。它回答的是「不动布局、只把板框裁到铜边，
 * 能省多少」——实测很小（铜/走线本来就铺到板边），所以它才是「可省比例」的下界。
 *
 * @param {{boardAreaMm2?:number, courtyardSumMm2?:number|null, courtyardComplete?:boolean,
 *          components?:number|null, boardWmm?:number|null, boardHmm?:number|null,
 *          copperBBoxMm2?:number|null}} [input]
 */
export function savingsBounds(input = {}) {
  const boardArea = Number(input.boardAreaMm2)
  const courtyard = Number(input.courtyardSumMm2)
  const out = {
    boardAreaMm2: Number.isFinite(boardArea) && boardArea > 0 ? round(boardArea, 3) : null,
    courtyardSumMm2: Number.isFinite(courtyard) && courtyard > 0 ? round(courtyard, 3) : null,
    fillRatio: null,
    hi: null,
    hiBasis: 'unmeasured',
    lo: 0,
    loBasis: 'compact-fit-not-triggered',
    compactScale: null,
    compactAreaMm2: null,
    compactAreaTier: null,
    crossTier: null,
    cropOnly: null,
    reasons: [],
  }
  if (out.boardAreaMm2 === null) {
    out.reasons.push('板框面积没量到 → 省多少无从谈起')
    return out
  }
  if (out.courtyardSumMm2 === null) {
    out.reasons.push('courtyard 面积没量到（place-audit 的 fill 缺输入）→ 上界不给，避免用一个假数当上界')
  } else {
    out.fillRatio = round(out.courtyardSumMm2 / out.boardAreaMm2, 4)
    const hi = 1 - out.courtyardSumMm2 / out.boardAreaMm2
    out.hi = round(Math.max(0, Math.min(1, hi)), 4)
    out.hiBasis = input.courtyardComplete === true ? 'complete' : 'incomplete-overestimate'
    out.reasons.push(
      `hi = 1 - courtyard/板框 = 1 - ${out.courtyardSumMm2}/${out.boardAreaMm2} = ${out.hi}` +
        '（courtyard = 器件本体面积和，物理下限；不含布线空间）',
    )
    if (out.hiBasis !== 'complete') {
      out.reasons.push('⚠ courtyard 不完整（有器件未命中 SIZES 碰撞盒）→ 分子偏小，hi 是高估')
    }
  }

  const fill = out.fillRatio
  const comps = Number(input.components)
  const fiveByFiveMil2 = FIVExFIVE_MIL2
  const boardMil2 = out.boardAreaMm2 / (MM_PER_MIL * MM_PER_MIL)
  const triggered =
    fill !== null &&
    fill < COMPACT_TRIGGER_FILL &&
    Number.isFinite(comps) &&
    comps >= COMPACT_MIN_COMPONENTS &&
    boardMil2 >= fiveByFiveMil2
  if (triggered) {
    const rawScale = Math.sqrt(fill) * COMPACT_SAFETY
    const scale = Math.max(COMPACT_SCALE_FLOOR, rawScale)
    out.compactScale = round(scale, 4)
    out.compactAreaMm2 = round(out.boardAreaMm2 * scale * scale, 3)
    out.lo = round(1 - scale * scale, 4)
    out.loBasis = rawScale < COMPACT_SCALE_FLOOR ? 'compact-fit-floor-0.62' : 'compact-fit-sqrt-fill-x1.15'
    out.reasons.push(
      `lo = 1 - scale²，scale = max(0.62, Sqrt(${fill})×1.15) = max(0.62, ${round(rawScale, 4)}) = ${out.compactScale}` +
        `（run-all.ps1 L1681-L1687；触发条件全部满足：fill ${fill}<0.5、器件 ${comps}≥8、面积 ${round(boardMil2, 0)}mil²≥1969²）`,
    )
  } else {
    out.reasons.push(
      `lo = 0：compact-fit 不会被触发（fill=${formatNum(fill)}、器件=${formatNum(comps)}、` +
        `面积=${round(boardMil2, 0)}mil²；需 fill<0.5 且 器件≥8 且 面积≥${fiveByFiveMil2} mil²）`,
    )
  }

  // 第三个数：不动布局、只裁到铜包络能省多少（完全不依赖 SIZES 表，所以是**下界**）
  const copper = Number(input.copperBBoxMm2)
  if (Number.isFinite(copper) && copper > 0) {
    out.cropOnly = round(Math.max(0, 1 - copper / out.boardAreaMm2), 4)
    out.reasons.push(
      `cropOnly = 1 - 铜包络/板框 = 1 - ${round(copper, 1)}/${out.boardAreaMm2} = ${out.cropOnly}` +
        '（铜层坐标的并集外接矩形；这是「不动布局只裁板」能省的比例，也是整个区间的**下界**）',
    )
  }

  // 缩到 compact 之后落在哪一档？（面积按比例缩，边长按 sqrt 缩）
  if (out.compactScale !== null && Number.isFinite(Number(input.boardWmm)) && Number.isFinite(Number(input.boardHmm))) {
    const nw = Number(input.boardWmm) * out.compactScale
    const nh = Number(input.boardHmm) * out.compactScale
    out.compactAreaTier = areaTierOf(nw, nh)
    out.crossTier = out.compactAreaTier !== areaTierOf(input.boardWmm, input.boardHmm) ? 'yes' : 'no'
    out.reasons.push(`缩完 ${round(nw, 2)}×${round(nh, 2)}mm → areaTier=${out.compactAreaTier}（跨档：${out.crossTier}）`)
  }
  return out
}

/** 进最便宜档所需的最大边长比（>1 表示已经在便宜档里）。 */
export function shrinkToCheapRatio(wMm, hMm) {
  const longSide = Math.max(Number(wMm), Number(hMm))
  if (!Number.isFinite(longSide) || longSide <= 0) return null
  return round(Math.min(1, SIDE_CHEAP_MM / longSide), 6)
}

// ─────────────────────────────────────────────────────────────────────────────
// 小工具
// ─────────────────────────────────────────────────────────────────────────────

function round(n, d = 3) {
  return Number.isFinite(n) ? Number(Number(n).toFixed(d)) : null
}
function formatNum(v) {
  return v === null || v === undefined ? String(v) : String(v)
}
function median(nums) {
  const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}
function pct(part, whole) {
  if (!whole) return null
  return round((100 * part) / whole, 1)
}

// ─────────────────────────────────────────────────────────────────────────────
// 极简 ZIP（只读中央目录；STORE / DEFLATE）
// ─────────────────────────────────────────────────────────────────────────────

/** @param {Buffer} buf @returns {Map<string, Buffer>} */
function readZipEntries(buf) {
  let eocd = -1
  const min = Math.max(0, buf.length - 66000)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是合法 ZIP（找不到 EOCD）')
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff) throw new Error('ZIP64 中心目录不支持')
  const out = new Map()
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP 中央目录损坏')
    const method = buf.readUInt16LE(off + 10)
    const csize = buf.readUInt32LE(off + 20)
    const nlen = buf.readUInt16LE(off + 28)
    const elen = buf.readUInt16LE(off + 30)
    const clen = buf.readUInt16LE(off + 32)
    const lho = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nlen)
    off += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    if (lho + 30 > buf.length) throw new Error('ZIP 本地头越界: ' + name)
    const dstart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28)
    if (dstart + csize > buf.length) throw new Error('ZIP 数据越界: ' + name)
    const raw = buf.subarray(dstart, dstart + csize)
    let data
    if (method === 0) data = Buffer.from(raw)
    else if (method === 8) data = inflateRawSync(raw)
    else throw new Error(`ZIP 压缩方式 ${method} 不支持: ${name}`)
    out.set(name, data)
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// Gerber 坐标（口径 = core/place-audit.mjs parseGerberOutline L144-171）
// ─────────────────────────────────────────────────────────────────────────────

/** 剥 `%...*%` 参数块与 `G04 ...*` 注释后取所有 `X..Y..` 坐标，返回 mm 外接矩形。 */
function gerberExtents(text) {
  const fsm = /%FSLAX(\d)(\d)Y(\d)(\d)\*%/.exec(text)
  const dec = fsm ? Number(fsm[2]) : 5
  const inch = /%MOIN\*%/.test(text)
  const scale = inch ? 25.4 : 1
  const body = text.replace(/%[^*]*\*%/g, ' ').replace(/G04[^*]*\*/g, ' ')
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0
  for (const m of body.matchAll(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/g)) {
    const conv = (s) => (s.includes('.') ? parseFloat(s) : parseInt(s, 10) / 10 ** dec) * scale
    const x = conv(m[1])
    const y = conv(m[2])
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    n += 1
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (!n) return null
  return { minX, maxX, minY, maxY, widthMm: maxX - minX, heightMm: maxY - minY, coords: n }
}

const extOf = (name) => {
  const m = /\.([A-Za-z0-9]+)$/.exec(name)
  return m ? m[1].toUpperCase() : ''
}

// ─────────────────────────────────────────────────────────────────────────────
// Excellon 钻孔计数（口径见文件头第 4 条）
// ─────────────────────────────────────────────────────────────────────────────

/** @returns {{marks:number, slots:number, keys:string[]}} keys 供调用方跨文件去重 */
function drillStats(text) {
  const fm = /METRIC,LZ,(\d+)\.(\d+)/.exec(text) || /METRIC,(?:TZ|LZ),(\d+)\.(\d+)/.exec(text)
  const dec = fm ? Number(fm[2]) : null
  const inch = /^INCH/m.test(text) || /,INCH/.test(text)
  const scale = inch ? 25.4 : 1
  const conv = (s) => (s.includes('.') ? parseFloat(s) : dec !== null ? parseInt(s, 10) / 10 ** dec : parseFloat(s)) * scale
  let marks = 0
  let slots = 0
  const keys = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    // G85 槽：一条槽 = 一个电镀孔（fabcheck.js L682-701 的口径，含实测敏感度说明）
    let m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(line)
    if (m) {
      marks += 1
      slots += 1
      keys.push(`${conv(m[1]).toFixed(3)},${conv(m[2]).toFixed(3)}`)
      continue
    }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(line)
    if (m) {
      marks += 1
      keys.push(`${conv(m[1]).toFixed(3)},${conv(m[2]).toFixed(3)}`)
    }
  }
  return { marks, slots, keys }
}

// ─────────────────────────────────────────────────────────────────────────────
// 薄壳：扫 out/（census 口径：out/ 下带 _run.json 的目录 + settle + 锁护栏）
// ─────────────────────────────────────────────────────────────────────────────

class GaugeError extends Error {}

/** 读 `.pipeline.lock` 的 start=（口径同 out/_probe/fab-census.py L59-79）。 */
function lockStart(lockPath) {
  if (!existsSync(lockPath)) return null
  let txt
  try { txt = readFileSync(lockPath, 'utf8') } catch { return null }
  for (const line of txt.split('\n')) {
    if (line.startsWith('start=')) {
      const t = Date.parse(line.slice(6).trim())
      return Number.isFinite(t) ? t : null
    }
  }
  return null
}

function newestMtime(dir) {
  let newest = 0
  for (const fn of readdirSync(dir)) {
    try {
      const m = statSync(join(dir, fn)).mtimeMs
      if (m > newest) newest = m
    } catch { /* 单个文件读不到不算致命 */ }
  }
  return newest
}

/** 从 `_gates.independent.json` 取自愈策略与真正试过的板尺寸。 */
function readHeal(dir) {
  const p = join(dir, '_gates.independent.json')
  if (!existsSync(p)) return { strategy: null, tried: null, source: 'missing' }
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'))
    return {
      strategy: typeof j.strategy === 'string' ? j.strategy : null,
      tried: Array.isArray(j.healPlans && j.healPlans.tried) ? j.healPlans.tried.slice() : null,
      source: '_gates.independent.json',
    }
  } catch {
    return { strategy: null, tried: null, source: 'parse-fail' }
  }
}

/** 第 1 次尝试的板框面积 / 最终面积（>1.01 就是自愈阶梯把板框扩了）。 */
function ladderRatio(dir, run) {
  const p1 = join(dir, '_run-1-smart-fit.json')
  if (!existsSync(p1)) return null
  try {
    const a = JSON.parse(readFileSync(p1, 'utf8'))
    const aArea = Number(a.boardWidthMil) * Number(a.boardHeightMil)
    const fArea = Number(run && run.boardWidthMil) * Number(run && run.boardHeightMil)
    if (!(aArea > 0) || !(fArea > 0)) return null
    return round(fArea / aArea, 4)
  } catch {
    return null
  }
}

/**
 * 贵档成因分类（**有先后**，先命中先算；并列关系在报告里单列）：
 *   ladder-expand   自愈阶梯把板框扩了（strategy=expand-*，或最终面积/首次面积 >1.01）
 *   many-components 设计本身器件多（≥20）
 *   low-fill        布局填充率低导致板框估大（courtyardRatio < 0.15）
 *   other           其它
 */
export function classifyCause(row) {
  const strategy = row.ladder && row.ladder.strategy ? row.ladder.strategy : null
  if (strategy && /^expand/i.test(strategy)) return 'ladder-expand'
  if (row.ladderRatio !== null && row.ladderRatio > 1.01) return 'ladder-expand'
  if (Number.isFinite(row.components) && row.components >= 20) return 'many-components'
  if (Number.isFinite(row.courtyardRatio) && row.courtyardRatio < 0.15) return 'low-fill'
  return 'other'
}

/**
 * 扫全库。
 * @param {{root?:string, settle?:number, allowDeclared?:boolean}} [opts]
 *   **默认（`allowDeclared=false`）：只有 Gerber `GKO` 实测出来的板框才进档位。**
 *   Gerber 缺失 / 解不开 / 没有 GKO 的目录 → 进 `unmeasured`，**不并进任何档位**
 *   （本项目「未知 ≠ 通过」的同一条规矩：`_run.json` 的 `boardWidthMil` 是**声明值**，
 *   不是会被切出来的生产值，把它混进分布等于用意图冒充实测）。
 *   `allowDeclared=true`（CLI `--allow-declared`）时退回声明值，并单独计数 ——
 *   两种口径都印数字，引用时必须说清用的是哪一种。
 */
export async function scanCorpus(opts = {}) {
  const root = opts.root ? resolve(opts.root) : ROOT
  const settle = Number.isFinite(opts.settle) ? Number(opts.settle) : 180
  const allowDeclared = opts.allowDeclared === true
  const outDir = join(root, 'out')
  if (!existsSync(outDir)) throw new GaugeError(`找不到产物目录：${outDir}（量具没有语料可量）`)
  let placeAuditFn
  try {
    const mod = await import(new URL('../core/place-audit.mjs', import.meta.url).href)
    placeAuditFn = mod.placeAudit
    if (typeof placeAuditFn !== 'function') throw new Error('place-audit 没有导出 placeAudit()')
  } catch (e) {
    throw new GaugeError(`读不到 core/place-audit.mjs（courtyard / 板框口径的唯一来源）：${e.message}`)
  }

  const asOf = new Date().toISOString()
  const now = Date.now()
  const lockAt = lockStart(join(root, '.pipeline.lock'))
  const allNames = readdirSync(outDir)
    .filter((n) => {
      const d = join(outDir, n)
      try { return statSync(d).isDirectory() && existsSync(join(d, '_run.json')) } catch { return false }
    })
    .sort()
  const inFlight = []
  const names = []
  for (const n of allNames) {
    const d = join(outDir, n)
    const newest = newestMtime(d)
    const ageS = round((now - newest) / 1000, 1)
    if (ageS < settle) { inFlight.push({ dir: n, ageS, why: 'settle' }); continue }
    if (lockAt !== null && newest >= lockAt) { inFlight.push({ dir: n, ageS, why: 'locked' }); continue }
    names.push(n)
  }

  const rows = []
  const unmeasured = []
  const runJsonBad = []
  for (const name of names) {
    const d = join(outDir, name)
    let run = null
    try { run = JSON.parse(readFileSync(join(d, '_run.json'), 'utf8')) } catch (e) {
      runJsonBad.push({ dir: name, why: e.message })
    }
    const declaredWmil = run && Number(run.boardWidthMil)
    const declaredHmil = run && Number(run.boardHeightMil)
    const declaredOk = Number.isFinite(declaredWmil) && Number.isFinite(declaredHmil) && declaredWmil > 0 && declaredHmil > 0

    // ── place-audit：板框（GKO）/ courtyard / 顶底面器件数，全部复用它的口径 ──
    let audit = null
    try { audit = await placeAuditFn({ dir: d, asOf }) } catch (e) {
      audit = { ok: false, error: { code: 'AUDIT_THREW', message: e.message } }
    }
    const auditOk = !!(audit && audit.ok === true)

    // ── Gerber.zip：层数 / 孔数 / 铜包络（独立于 place-audit 的两项计费因子）──
    let zip = null
    let zipWhy = null
    const zipPath = join(d, 'Gerber.zip')
    if (!existsSync(zipPath)) zipWhy = '没有 Gerber.zip'
    else {
      try { zip = readZipEntries(readFileSync(zipPath)) } catch (e) { zipWhy = 'Gerber.zip 解不开: ' + e.message }
    }
    let layers = null
    let holes = null
    let holesUnique = null
    let copperBBoxMm2 = null
    let copperBBoxDims = null
    if (zip) {
      const names2 = [...zip.keys()]
      const exts = names2.map(extOf)
      const copperCount = exts.filter((e) => e === 'GTL' || e === 'GBL' || /^G\d+$/.test(e)).length
      layers = copperCount > 0 ? copperCount : null
      // 铜包络：GTL/GBL/内层所有坐标的并集外接矩形
      let box = null
      for (const nm of names2) {
        const ext = extOf(nm)
        if (!(ext === 'GTL' || ext === 'GBL' || /^G\d+$/.test(ext))) continue
        let ex = null
        try { ex = gerberExtents(zip.get(nm).toString('utf8')) } catch { ex = null }
        if (!ex) continue
        box = box
          ? {
              minX: Math.min(box.minX, ex.minX), maxX: Math.max(box.maxX, ex.maxX),
              minY: Math.min(box.minY, ex.minY), maxY: Math.max(box.maxY, ex.maxY),
            }
          : { minX: ex.minX, maxX: ex.maxX, minY: ex.minY, maxY: ex.maxY }
      }
      if (box && box.maxX > box.minX && box.maxY > box.minY) {
        const w = box.maxX - box.minX
        const h = box.maxY - box.minY
        copperBBoxMm2 = round(w * h, 3)
        copperBBoxDims = { widthMm: round(w, 3), heightMm: round(h, 3) }
      }
      // 钻孔：口径见文件头第 4 条
      const drillNames = names2.filter((nm) => {
        const ext = extOf(nm)
        if (ext === 'DRL' || ext === 'NC' || ext === 'DRR') return true
        if (ext === 'TXT' && !/必读|readme|说明/i.test(nm) && /drill|pth|npth|via|hole/i.test(nm)) return true
        return false
      })
      if (drillNames.length) {
        let marks = 0
        const keys = new Set()
        for (const nm of drillNames) {
          let st = null
          try { st = drillStats(zip.get(nm).toString('utf8')) } catch { st = null }
          if (!st) continue
          marks += st.marks
          for (const k of st.keys) keys.add(k)
        }
        holes = marks
        holesUnique = keys.size
      }
    }

    // ── 几何：只认 Gerber GKO（生产值）；声明值默认不进档位 ──────────────────
    let wMm = null
    let hMm = null
    let geomSource = null
    let fallbackWhy = null
    if (auditOk) {
      wMm = Number(audit.inputs.boardOutline.widthMm)
      hMm = Number(audit.inputs.boardOutline.heightMm)
      geomSource = 'gerber'
    } else if (allowDeclared && declaredOk) {
      wMm = round(declaredWmil * MM_PER_MIL, 4)
      hMm = round(declaredHmil * MM_PER_MIL, 4)
      geomSource = 'run-json-declared'
      fallbackWhy = audit && audit.error ? `${audit.error.code || 'ERR'}: ${audit.error.message}` : 'place-audit 失败'
    } else {
      fallbackWhy = audit && audit.error
        ? `${audit.error.code || 'ERR'}: ${audit.error.message}`
        : `no_gerber=${zipWhy || '?'}`
    }

    if (geomSource === null) {
      // 「量不到」单独计数，不并入任何档位。这里把**声明值是否可得**也记下来，
      // 这样读的人知道这是「完全没数」还是「有声明值但按规矩不用」。
      unmeasured.push({
        dir: name,
        why: fallbackWhy,
        declaredAvailable: declaredOk,
        declaredMm: declaredOk
          ? { widthMm: round(declaredWmil * MM_PER_MIL, 3), heightMm: round(declaredHmil * MM_PER_MIL, 3) }
          : null,
      })
      continue
    }

    const fill = auditOk ? audit.metrics.fill : null
    const smtSides = fill
      ? fill.partsOnTop > 0 && fill.partsOnBottom > 0 ? 2 : fill.partsPlaced > 0 ? 1 : 0
      : null
    const tier = costTier({ wMm, hMm, layers, holes: holesUnique, smtSides })
    if (tier.tier === 'unmeasured') {
      unmeasured.push({ dir: name, why: 'costTier 判定板框不可用' })
      continue
    }

    const declaredMm = declaredOk
      ? { widthMm: round(declaredWmil * MM_PER_MIL, 3), heightMm: round(declaredHmil * MM_PER_MIL, 3) }
      : null
    const runJsonDelta = declaredMm
      ? { width: round(wMm - declaredMm.widthMm, 3), height: round(hMm - declaredMm.heightMm, 3) }
      : null
    const snapshotMismatch = auditOk ? audit.inputs.boardOutline.mismatchMm : null
    const ladder = readHeal(d)
    const row = {
      dir: name,
      // 设计名：去掉 `-YYYYMMDD-HHMMSS` 后缀。同一个设计会被反复重建，
      // 「70 块 over 档」和「几个设计 over 档」是两个不同的问题，报告里必须分开说。
      designName: name.replace(/-\d{8}-\d{6}$/, ''),
      tier: tier.tier,
      areaTier: tier.areaTier,
      areaMm2: tier.areaMm2,
      costProxy: tier.costProxy,
      factors: tier.factors,
      assumptions: tier.assumptions,
      wMm: round(wMm, 3),
      hMm: round(hMm, 3),
      longSideMm: round(Math.max(wMm, hMm), 3),
      geomSource,
      fallbackWhy,
      layers,
      holes,
      holesUnique,
      smtSides,
      components: run && Number.isFinite(Number(run.components)) ? Number(run.components) : null,
      selfOk: run ? run.ok : null,
      generatedAt: run ? run.generatedAt || null : null,
      courtyardSumMm2: fill ? fill.courtyardSumMm2 : null,
      courtyardRatio: fill ? fill.courtyardRatio : null,
      courtyardComplete: fill ? fill.courtyardRatioComplete : null,
      partsPlaced: fill ? fill.partsPlaced : null,
      partsWithCourtyard: fill ? fill.courtyardDenominator.partsWithCourtyard : null,
      missingSizesCount: fill ? fill.missingSizes.length : null,
      copperBBoxMm2,
      copperBBoxDims,
      declaredMm,
      runJsonDelta,
      snapshotMismatchMm: snapshotMismatch,
      ladder,
      ladderRatio: ladderRatio(d, run),
    }
    row.cause = tier.areaTier === 'over-100x100' ? classifyCause(row) : null
    row.savings = savingsBounds({
      boardAreaMm2: row.areaMm2,
      courtyardSumMm2: row.courtyardSumMm2,
      courtyardComplete: row.courtyardComplete === true,
      components: row.components,
      boardWmm: row.wMm,
      boardHmm: row.hMm,
      copperBBoxMm2: row.copperBBoxMm2,
    })
    row.shrinkToCheap = shrinkToCheapRatio(row.wMm, row.hMm)
    // 能不能靠仓库现有的 compact-fit 下限（0.62）真的跨进更便宜档？
    // 需要的长边比 = 档线/最长边；只要它 < 0.62，0.62 的收缩下限就**不够用**。
    row.compactFloorCanReachCheap =
      row.shrinkToCheap !== null ? row.shrinkToCheap >= COMPACT_SCALE_FLOOR : null
    row.compactFloorCanReachBase =
      row.longSideMm > 0 ? Math.min(1, SIDE_BASE_MM / row.longSideMm) >= COMPACT_SCALE_FLOOR : null
    rows.push(row)
  }

  // ── 汇总 ────────────────────────────────────────────────────────────────
  const bucketsOf = (keys, key) => {
    const out = Object.fromEntries(keys.map((k) => [k, []]))
    for (const r of rows) {
      if (!r[key]) continue
      ;(out[r[key]] || (out[r[key]] = [])).push(r)
    }
    return out
  }
  const summarise = (list, denom) => ({
    n: list.length,
    sharePct: pct(list.length, denom),
    distinctDesigns: new Set(list.map((r) => r.designName)).size,
    areaMm2: {
      median: round(median(list.map((r) => r.areaMm2)), 1),
      max: list.length ? round(Math.max(...list.map((r) => r.areaMm2)), 1) : null,
      min: list.length ? round(Math.min(...list.map((r) => r.areaMm2)), 1) : null,
    },
    costProxy: {
      median: round(median(list.map((r) => r.costProxy)), 3),
      max: list.length ? round(Math.max(...list.map((r) => r.costProxy)), 3) : null,
      min: list.length ? round(Math.min(...list.map((r) => r.costProxy)), 3) : null,
    },
  })

  const byAreaTier = bucketsOf(['within-50x50', 'within-100x100', 'over-100x100'], 'areaTier')
  const byTier = bucketsOf(['cheap', 'base', 'over'], 'tier')
  const measured = rows.length
  const denom = measured

  const causes = {}
  for (const r of rows) {
    if (!r.cause) continue
    if (!causes[r.cause]) causes[r.cause] = []
    causes[r.cause].push(r)
  }
  const causeSummary = Object.keys(causes)
    .sort()
    .map((k) => ({
      cause: k,
      n: causes[k].length,
      shareOfOverPct: pct(causes[k].length, byAreaTier['over-100x100'].length),
      examples: causes[k]
        .slice()
        .sort((a, b) => b.areaMm2 - a.areaMm2)
        .slice(0, 3)
        .map((r) => ({ dir: r.dir, areaMm2: r.areaMm2, components: r.components, strategy: r.ladder.strategy, ladderRatio: r.ladderRatio, courtyardRatio: r.courtyardRatio })),
    }))

  // 自愈阶梯计数（整库，不只贵档）
  const ladderRows = rows.filter((r) => /^expand/i.test(String(r.ladder.strategy || '')) || (r.ladderRatio !== null && r.ladderRatio > 1.01))
  const ladderHist = {}
  for (const r of ladderRows) {
    const k = r.ladderRatio === null ? '(无首次尝试记录)' : String(r.ladderRatio)
    ladderHist[k] = (ladderHist[k] || 0) + 1
  }

  // 板框来源一致性（两个参照系分开数，不揉成一个）
  const vsRunJson = rows.filter((r) => r.runJsonDelta && (Math.abs(r.runJsonDelta.width) > 0.05 || Math.abs(r.runJsonDelta.height) > 0.05))
  const vsSnapshot = rows.filter((r) => r.snapshotMismatchMm && (Math.abs(r.snapshotMismatchMm.width) > 0.05 || Math.abs(r.snapshotMismatchMm.height) > 0.05))
  const sensitivityFlipped = rows.filter((r) => r.declaredMm && areaTierOf(r.declaredMm.widthMm, r.declaredMm.heightMm) !== r.areaTier)

  // 免测：courtyard 完整度（报告要引用）
  const courtyardComplete = rows.filter((r) => r.courtyardComplete === true).length

  // 省面积区间（全库聚合）
  const savRows = rows.filter((r) => r.savings.hi !== null)
  const cheapCeil = SIDE_CHEAP_MM * SIDE_CHEAP_MM
  const baseCeil = SIDE_BASE_MM * SIDE_BASE_MM
  // 注意方向：差距只对「面积确实超过那个上限」的板有意义。长边超、面积没超的板
  // 差额会是负数，那不是「省了」，是这块板的问题不在面积上 —— 单列成一类。
  const gapCheap = rows.filter((r) => r.areaTier !== 'within-50x50' && r.areaMm2 > cheapCeil).map((r) => round(r.areaMm2 - cheapCeil, 1))
  const gapBase = rows.filter((r) => r.areaTier === 'over-100x100' && r.areaMm2 > baseCeil).map((r) => round(r.areaMm2 - baseCeil, 1))
  const baseByLongSideOnly = rows.filter((r) => r.areaTier === 'within-100x100' && r.longSideMm > SIDE_CHEAP_MM && r.areaMm2 <= cheapCeil)
  const overByLongSideOnly = rows.filter((r) => r.areaTier === 'over-100x100' && r.areaMm2 <= baseCeil)
  // 「就差一点点」：最长边刚越线 ≤2%（这种板最容易被误读成「设计大」，其实是**卡线**）
  const nearMiss = (ceilMm) => {
    const list = rows.filter((r) => r.longSideMm > ceilMm && r.longSideMm <= ceilMm * 1.02)
    return {
      n: list.length,
      excessMmMin: list.length ? round(Math.min(...list.map((r) => r.longSideMm - ceilMm)), 3) : null,
      excessMmMax: list.length ? round(Math.max(...list.map((r) => r.longSideMm - ceilMm)), 3) : null,
      lineMm: ceilMm,
      examples: list
        .slice()
        .sort((a, b) => b.areaMm2 - a.areaMm2)
        .slice(0, 3)
        .map((r) => ({ dir: r.dir, wMm: r.wMm, hMm: r.hMm, longSideMm: r.longSideMm, areaMm2: r.areaMm2, strategy: r.ladder.strategy })),
      note: `最长边越过 ${ceilMm}mm 线但只超 ≤2%：省面积没用，差的是那几毫米的边长`,
    }
  }
  const savingsSummary = {
    boardsWithHi: savRows.length,
    hiMedian: round(median(savRows.map((r) => r.savings.hi)), 4),
    loMedian: round(median(savRows.map((r) => r.savings.lo)), 4),
    loTriggered: rows.filter((r) => r.savings.lo > 0).length,
    crossTier: rows.filter((r) => r.savings.crossTier === 'yes').length,
    cropOnlyMedian: round(median(rows.map((r) => r.savings.cropOnly)), 4),
    cropOnlyOver10pct: rows.filter((r) => r.savings.cropOnly !== null && r.savings.cropOnly > 0.1).length,
    cropOnlyMeasured: rows.filter((r) => r.savings.cropOnly !== null).length,
    courtyardComplete,
    courtyardIncomplete: rows.length - courtyardComplete,
    courtyardCoverageMedianPct: round(median(rows.map((r) => (r.partsWithCourtyard && r.partsPlaced ? (100 * r.partsWithCourtyard) / r.partsPlaced : null))), 1),
    gapToCheapCeilingMm2: {
      n: gapCheap.length,
      median: round(median(gapCheap), 1),
      max: gapCheap.length ? round(Math.max(...gapCheap), 1) : null,
      min: gapCheap.length ? round(Math.min(...gapCheap), 1) : null,
      note: `每块板「面积 - ${cheapCeil}mm²（5×5cm 上限）」，只对面积确实超过上限的板有意义`,
    },
    gapToBaseCeilingMm2: {
      n: gapBase.length,
      median: round(median(gapBase), 1),
      max: gapBase.length ? round(Math.max(...gapBase), 1) : null,
      min: gapBase.length ? round(Math.min(...gapBase), 1) : null,
      note: `每块板「面积 - ${baseCeil}mm²（10×10cm 上限）」，只对面积确实超过上限的板有意义`,
    },
    // 「形状比面积更要命」的两类：面积小到本该便宜，却因为最长边超线被挡在便宜档外
    baseByLongSideOnly: {
      n: baseByLongSideOnly.length,
      shareOfBasePct: pct(baseByLongSideOnly.length, byAreaTier['within-100x100'].length),
      examples: baseByLongSideOnly
        .slice()
        .sort((a, b) => b.longSideMm - a.longSideMm)
        .slice(0, 3)
        .map((r) => ({ dir: r.dir, wMm: r.wMm, hMm: r.hMm, areaMm2: r.areaMm2, longSideMm: r.longSideMm })),
      note: `最长边 >${SIDE_CHEAP_MM}mm 但面积 ≤${cheapCeil}mm²：缩面积没用，得改长宽比才能进便宜档`,
    },
    overByLongSideOnly: {
      n: overByLongSideOnly.length,
      shareOfOverPct: pct(overByLongSideOnly.length, byAreaTier['over-100x100'].length),
      examples: overByLongSideOnly
        .slice()
        .sort((a, b) => b.longSideMm - a.longSideMm)
        .slice(0, 3)
        .map((r) => ({ dir: r.dir, wMm: r.wMm, hMm: r.hMm, areaMm2: r.areaMm2, longSideMm: r.longSideMm })),
      note: `最长边 >${SIDE_BASE_MM}mm 但面积 ≤${baseCeil}mm²：面积不大，纯粹是形状超线`,
    },
    nearMiss100: nearMiss(SIDE_BASE_MM),
    nearMiss50: nearMiss(SIDE_CHEAP_MM),
    // 由「档线 / compact-fit 下限」推出来的两个**派生阈值**：长边超过它就再也跨不进去
    compactFloorReach: {
      cheapMaxLongSideMm: round(SIDE_CHEAP_MM / COMPACT_SCALE_FLOOR, 3),
      baseMaxLongSideMm: round(SIDE_BASE_MM / COMPACT_SCALE_FLOOR, 3),
      derivation: `${SIDE_CHEAP_MM}/${COMPACT_SCALE_FLOOR}=${round(SIDE_CHEAP_MM / COMPACT_SCALE_FLOOR, 3)}mm、` +
        `${SIDE_BASE_MM}/${COMPACT_SCALE_FLOOR}=${round(SIDE_BASE_MM / COMPACT_SCALE_FLOOR, 3)}mm：` +
        '长边超过这个数，把板框缩到 0.62 之后仍然在档线之外 —— 现有 compact-fit 规则**不可能**把它送进更便宜档',
      canReachCheap: rows.filter((r) => r.compactFloorCanReachCheap === true).length,
      cannotReachCheap: rows.filter((r) => r.compactFloorCanReachCheap === false).length,
      cannotReachCheapInOverTier: rows.filter((r) => r.areaTier === 'over-100x100' && r.compactFloorCanReachCheap === false).length,
      cannotReachCheapExamples: rows
        .filter((r) => r.compactFloorCanReachCheap === false)
        .sort((a, b) => b.areaMm2 - a.areaMm2)
        .slice(0, 3)
        .map((r) => ({ dir: r.dir, longSideMm: r.longSideMm, neededScaleToCheap: r.shrinkToCheap })),
    },
  }

  return {
    kind: 'cost-tiers',
    gauge: 'test/cost-tier.mjs',
    asOf,
    root,
    settleS: settle,
    lockSeen: lockAt !== null,
    thresholds: {
      sideCheapMm: SIDE_CHEAP_MM,
      sideBaseMm: SIDE_BASE_MM,
      holeCheapMax: HOLE_CHEAP_MAX,
      holeBaseMax: HOLE_BASE_MAX,
      holeProxyRef: HOLE_PROXY_REF,
      compactScaleFloor: COMPACT_SCALE_FLOOR,
      compactSafety: COMPACT_SAFETY,
      fiveByFiveMil2: FIVExFIVE_MIL2,
    },
    sources: SOURCES,
    denominator: {
      dirsWithRunJson: allNames.length,
      afterSettle: names.length,
      inFlight,
      runJsonParseFailures: runJsonBad,
    },
    measured: {
      total: measured,
      distinctDesigns: new Set(rows.map((r) => r.designName)).size,
      geometryGerber: rows.filter((r) => r.geomSource === 'gerber').length,
      geometryDeclaredFallback: rows.filter((r) => r.geomSource === 'run-json-declared').length,
      geometryDeclaredFallbackDirs: rows.filter((r) => r.geomSource === 'run-json-declared').map((r) => r.dir),
      unmeasured: unmeasured.length,
      allowDeclared,
      unmeasuredWithDeclaredAvailable: unmeasured.filter((u) => u.declaredAvailable === true).length,
      layersMeasured: rows.filter((r) => r.layers !== null).length,
      holesMeasured: rows.filter((r) => r.holesUnique !== null).length,
      smtSidesMeasured: rows.filter((r) => r.smtSides !== null).length,
    },
    unmeasured,
    byAreaTier: Object.fromEntries(Object.entries(byAreaTier).map(([k, v]) => [k, summarise(v, denom)])),
    byTier: Object.fromEntries(Object.entries(byTier).map(([k, v]) => [k, summarise(v, denom)])),
    entireArea: summarise(rows, denom),
    causes: causeSummary,
    ladder: { n: ladderRows.length, ratioHistogram: ladderHist },
    dimsAgreement: {
      vsRunJson: {
        n: vsRunJson.length,
        examples: vsRunJson.slice(0, 5).map((r) => ({ dir: r.dir, deltaMm: r.runJsonDelta, geomSource: r.geomSource })),
      },
      vsSnapshot: {
        n: vsSnapshot.length,
        examples: vsSnapshot.slice(0, 5).map((r) => ({ dir: r.dir, mismatchMm: r.snapshotMismatchMm })),
      },
      tierSensitivityToDeclared: {
        flip: sensitivityFlipped.length,
        examples: sensitivityFlipped.slice(0, 5).map((r) => ({ dir: r.dir, gerberTier: r.areaTier, declaredTier: areaTierOf(r.declaredMm.widthMm, r.declaredMm.heightMm) })),
        note: '若改用 _run.json 声明尺寸而不是 Gerber 实测板框，有多少块板会换档。换档数=0 说明这份分布对「用哪个尺寸源」不敏感',
      },
    },
    savings: savingsSummary,
    rows,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// --selftest：把每个档位的边界（值、值±1、值±0.001）钉住
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 纯函数自检。**不碰磁盘语料**，所以 even 在空 out/ 里也能跑。
 * @returns {{pass:number, fail:number, failures:string[]}}
 */
export function selftest() {
  let pass = 0
  const failures = []
  const check = (name, cond, extra) => {
    if (cond) pass += 1
    else failures.push(`${name}${extra ? ' — ' + extra : ''}`)
  }
  const eq = (name, actual, expected) => check(name, actual === expected, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)

  // ── 档位 1：≤50×50 ────────────────────────────────────────────────────────
  eq('50×50 恰好在上限内 → within-50x50', areaTierOf(50, 50), 'within-50x50')
  eq('50×50 的 costTier → cheap', costTier({ wMm: 50, hMm: 50, layers: 2, holes: 10 }).tier, 'cheap')
  eq('49.999×50 → within-50x50（边界下侧）', areaTierOf(49.999, 50), 'within-50x50')
  eq('50.001×50 → within-100x100（边界上侧，1µm 就出档）', areaTierOf(50.001, 50), 'within-100x100')
  eq('50.001×50 的 costTier → base', costTier({ wMm: 50.001, hMm: 50, layers: 2, holes: 10 }).tier, 'base')
  eq('30×50 → within-50x50（短边不参与判档）', areaTierOf(30, 50), 'within-50x50')
  // 边界 ±1（整数毫米）：任务口径里的「边界±1」，和上面的 ±1µm 一起钉住
  eq('49×49 → within-50x50（边界 −1）', areaTierOf(49, 49), 'within-50x50')
  eq('51×51 → within-100x100（边界 +1）', areaTierOf(51, 51), 'within-100x100')
  eq('51×51 的 costTier → base（不是 cheap）', costTier({ wMm: 51, hMm: 51, layers: 2, holes: 10 }).tier, 'base')

  // ── 档位 2：≤100×100 ─────────────────────────────────────────────────────
  eq('100×100 恰好在上限内 → within-100x100', areaTierOf(100, 100), 'within-100x100')
  eq('99.999×100 → within-100x100', areaTierOf(99.999, 100), 'within-100x100')
  eq('100.001×100 → over-100x100', areaTierOf(100.001, 100), 'over-100x100')
  eq('100×100 的 costTier → base', costTier({ wMm: 100, hMm: 100, layers: 2, holes: 10 }).tier, 'base')
  eq('120×40（面积才 48cm²，但长边超 100）→ over-100x100', areaTierOf(120, 40), 'over-100x100')
  eq('99×99 → within-100x100（边界 −1）', areaTierOf(99, 99), 'within-100x100')
  eq('101×101 → over-100x100（边界 +1）', areaTierOf(101, 101), 'over-100x100')
  eq('同面积的 109.5×43.8（≈48cm²）→ over-100x100', areaTierOf(109.5, 43.8), 'over-100x100')

  // ── 面积相同、形状不同的板可以不同档（判据是边长不是面积）──────────────
  eq('50×50（2500mm²）→ cheap', costTier({ wMm: 50, hMm: 50 }).tier, 'cheap')
  eq('100×25（同 2500mm²）→ base', costTier({ wMm: 100, hMm: 25 }).tier, 'base')

  // ── 量不到 → 永不进档 ────────────────────────────────────────────────────
  for (const [name, input] of [
    ['wMm 缺失', { hMm: 10 }],
    ['hMm 缺失', { wMm: 10 }],
    ['wMm=0', { wMm: 0, hMm: 10 }],
    ['hMm=-1', { wMm: 10, hMm: -1 }],
    ['wMm=NaN', { wMm: NaN, hMm: 10 }],
    ['wMm=Infinity', { wMm: Infinity, hMm: 10 }],
    ['空对象', {}],
  ]) {
    const t = costTier(input)
    eq(`${name} → tier=unmeasured`, t.tier, 'unmeasured')
    eq(`${name} → areaTier=null（未知不并进任何档）`, t.areaTier, null)
    eq(`${name} → costProxy=null`, t.costProxy, null)
  }

  // ── 层数因子 ─────────────────────────────────────────────────────────────
  eq('2 层 layerFactor=1', costTier({ wMm: 80, hMm: 80, layers: 2 }).factors.layers, 1)
  eq('4 层 layerFactor=2', costTier({ wMm: 80, hMm: 80, layers: 4 }).factors.layers, 2)
  eq('80×80 4 层 → tier 从 base 升级到 over', costTier({ wMm: 80, hMm: 80, layers: 4, holes: 10 }).tier, 'over')
  eq('层数未测 → layerFactor 按 1 计且标 assumption', costTier({ wMm: 80, hMm: 80, layers: null }).assumptions.layers, true)
  check(
    '层数未测时 reasons 里必须出现「可能低估」',
    costTier({ wMm: 80, hMm: 80, layers: null }).reasons.some((r) => r.includes('可能低估')),
  )

  // ── 孔数因子与分档 ───────────────────────────────────────────────────────
  eq('0 孔 holeFactor=1', costTier({ wMm: 40, hMm: 40, holes: 0 }).factors.holes, 1)
  eq('500 孔 holeFactor=1.5', costTier({ wMm: 40, hMm: 40, holes: 500 }).factors.holes, 1.5)
  eq('100 孔 → 仍然 cheap', costTier({ wMm: 40, hMm: 40, holes: 100 }).tier, 'cheap')
  eq('101 孔 → 升到 base（孔数门槛上侧）', costTier({ wMm: 40, hMm: 40, holes: 101 }).tier, 'base')
  eq('300 孔 → 仍然是 base', costTier({ wMm: 40, hMm: 40, holes: 300 }).tier, 'base')
  eq('301 孔 → over（孔数门槛上侧）', costTier({ wMm: 40, hMm: 40, holes: 301 }).tier, 'over')
  eq('孔数未测 → assumption.holes=true', costTier({ wMm: 40, hMm: 40, holes: null }).assumptions.holes, true)

  // ── 面积因子：5×5cm 以下夹到 1.0（「再缩也省不到钱」）────────────────────
  eq('20×20 面积因子夹到 1', costTier({ wMm: 20, hMm: 20, layers: 2, holes: 0 }).factors.area, 1)
  eq('50×50 面积因子=1', costTier({ wMm: 50, hMm: 50, layers: 2, holes: 0 }).factors.area, 1)
  eq('100×100 面积因子=4', costTier({ wMm: 100, hMm: 100, layers: 2, holes: 0 }).factors.area, 4)

  // ── 单调性与确定性 ───────────────────────────────────────────────────────
  const a = costTier({ wMm: 60, hMm: 40, layers: 2, holes: 100 })
  const b = costTier({ wMm: 120, hMm: 80, layers: 2, holes: 100 })
  check('面积大 → costProxy 大（同层数同孔数）', b.costProxy > a.costProxy, `${a.costProxy} vs ${b.costProxy}`)
  check(
    'costProxy 是数字，不是「XX 元」这种字符串',
    typeof a.costProxy === 'number' && !String(a.costProxy).includes('元'),
  )
  const a2 = costTier({ wMm: 60, hMm: 40, layers: 2, holes: 100 })
  eq('同输入两次调用逐字段相同（确定性）', JSON.stringify(a), JSON.stringify(a2))
  check('reasons 非空（每块板都能解释自己为什么在这个档）', a.reasons.length >= 2, `len=${a.reasons.length}`)

  // ── 「还能省多少」的上下界：lo ≤ hi，且界的关系可复算 ────────────────────
  const s1 = savingsBounds({ boardAreaMm2: 60 * 45, courtyardSumMm2: 400, courtyardComplete: true, components: 13, boardWmm: 60, boardHmm: 45 })
  check('hi = 1 - courtyard/board', Math.abs(s1.hi - (1 - 400 / (60 * 45))) < 1e-3, `hi=${s1.hi}`)
  check('fill<0.5 且 器件≥8 且 面积≥1969²mil² → lo 被触发', s1.lo > 0, `lo=${s1.lo}`)
  check('lo ≤ hi（下界不能超过上界）', s1.lo <= s1.hi, `${s1.lo} > ${s1.hi}`)
  eq('fill 极低时 lo 落到 0.62 的下限', s1.loBasis, 'compact-fit-floor-0.62')
  check('lo = 1-0.62² = 0.6156', Math.abs(s1.lo - 0.6156) < 1e-6, `lo=${s1.lo}`)
  const s2 = savingsBounds({ boardAreaMm2: 40 * 30, courtyardSumMm2: 500, courtyardComplete: true, components: 5, boardWmm: 40, boardHmm: 30 })
  eq('器件数 5 < 8 → compact-fit 不触发，lo=0', s2.lo, 0)
  eq('不触发时 loBasis 明示', s2.loBasis, 'compact-fit-not-triggered')
  // 这条钉住一个**口径缺口**：仓库的 compact 触发条件是**面积** ≥1969² mil²（L1677），
  // 而「便宜档」的判据是**最长边** ≤50mm。于是 55.6×34.9（面积 1940mm² <2500，长边却 >50）
  // 既不触发紧凑优化、又不在便宜档 —— 这个洞在报告里要写明，不能被 selftest 悄悄抹平。
  const s2b = savingsBounds({ boardAreaMm2: 55.6 * 34.9, courtyardSumMm2: 300, courtyardComplete: true, components: 13, boardWmm: 55.6, boardHmm: 34.9 })
  eq('面积 <2500mm² 但长边 >50mm → compact-fit 不触发（口径缺口，已记录）', s2b.loBasis, 'compact-fit-not-triggered')
  eq('  且它确实不在便宜档', areaTierOf(55.6, 34.9), 'within-100x100')
  const s3 = savingsBounds({ boardAreaMm2: 80 * 60, courtyardSumMm2: 900, courtyardComplete: false, components: 12, boardWmm: 80, boardHmm: 60 })
  eq('courtyard 不完整 → hiBasis 标 overestimate', s3.hiBasis, 'incomplete-overestimate')
  const s4 = savingsBounds({ boardAreaMm2: 80 * 60, courtyardSumMm2: 900, courtyardComplete: true, components: 12, boardWmm: 80, boardHmm: 60 })
  eq('courtyard 完整 → hiBasis=complete', s4.hiBasis, 'complete')
  const s5 = savingsBounds({ boardAreaMm2: null, courtyardSumMm2: 100 })
  eq('板框没量到 → 区间为 null（不给假数）', s5.hi, null)
  eq('板框没量到 → lo=0', s5.lo, 0)
  // cropOnly：完全不依赖 SIZES 表的下界（只裁到铜包络）
  const s6 = savingsBounds({ boardAreaMm2: 100 * 80, copperBBoxMm2: 7600 })
  eq('cropOnly = 1 - 铜包络/板框', s6.cropOnly, 0.05)
  const s7 = savingsBounds({ boardAreaMm2: 100 * 80, copperBBoxMm2: 99999 })
  eq('铜包络比板框还大（坐标溢出）→ cropOnly 夹到 0，不出负数', s7.cropOnly, 0)
  const s8 = savingsBounds({ boardAreaMm2: 100 * 80 })
  eq('铜包络没量到 → cropOnly=null（不是 0）', s8.cropOnly, null)

  // 「进最便宜档要缩多少」：55.6mm 长边 → 50/55.6
  check('shrinkToCheapRatio(55.6, 34.9) = 50/55.6', Math.abs(shrinkToCheapRatio(55.6, 34.9) - 50 / 55.6) < 1e-6)
  eq('已经在便宜档 → ratio=1', shrinkToCheapRatio(40, 30), 1)
  eq('没量到 → null', shrinkToCheapRatio(NaN, 30), null)

  // ── 成因分类（纯函数）──────────────────────────────────────────────────
  eq(
    'strategy=expand-1.25x → ladder-expand',
    classifyCause({ ladder: { strategy: 'expand-1.25x' }, ladderRatio: null, components: 30, courtyardRatio: 0.01 }),
    'ladder-expand',
  )
  eq(
    '无 strategy 但 ladderRatio=1.5625 → ladder-expand',
    classifyCause({ ladder: { strategy: null }, ladderRatio: 1.5625, components: 30, courtyardRatio: 0.01 }),
    'ladder-expand',
  )
  eq(
    '器件 20 个且无阶梯 → many-components',
    classifyCause({ ladder: { strategy: 'smart-fit' }, ladderRatio: 1, components: 20, courtyardRatio: 0.01 }),
    'many-components',
  )
  eq(
    'fill 0.14 → low-fill',
    classifyCause({ ladder: { strategy: 'smart-fit' }, ladderRatio: 1, components: 5, courtyardRatio: 0.14 }),
    'low-fill',
  )
  eq(
    '都不命中 → other',
    classifyCause({ ladder: { strategy: 'smart-fit' }, ladderRatio: 1, components: 5, courtyardRatio: 0.3 }),
    'other',
  )

  // ── 阈值本身的来源必须写在输出里（不许是匿名魔法数）──────────────────────
  check('SOURCES.boundary50 提到 run-all.ps1', SOURCES.boundary50.includes('run-all.ps1'))
  check('SOURCES.boundary100 明确写「未证实」', SOURCES.boundary100.includes('未在本仓库内部证实'))
  check('SOURCES.d6 带 ARCHITECTURE 出处', SOURCES.d6.includes('ARCHITECTURE'))

  return { pass, fail: failures.length, failures }
}

/**
 * **薄壳层**自检：在临时目录里造一个最小语料，钉住三件只在全库扫描时才会发生的事：
 *   ① 量不到板框的目录进 `unmeasured`，**不并进任何档位、不进占比分母**；
 *   ② 默认口径下 `_run.json` 的声明尺寸**不能**顶替生产值（要宽口径必须显式 `--allow-declared`）；
 *   ③ settle 窗口会把「刚写过的目录」剔出去，并单独计数（`inFlight`）。
 *
 * 这是本量具最容易悄悄退化的地方：把 `unmeasured` 并进档位，输出会变得**更好看**
 * （分母变大、档位齐全），而没有任何人会发现。所以必须在临时语料上反向钉一次。
 *
 * @returns {Promise<{pass:number, fail:number, failures:string[]}>}
 */
export async function selftestCorpus() {
  let pass = 0
  const failures = []
  const check = (name, cond, extra) => {
    if (cond) pass += 1
    else failures.push(`${name}${extra ? ' — ' + extra : ''}`)
  }
  const eq = (name, actual, expected) => check(name, JSON.stringify(actual) === JSON.stringify(expected), `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)

  const tmp = mkdtempSync(join(tmpdir(), 'cost-tier-selftest-'))
  try {
    // 目录 A：有 _run.json + 有 Gerber.zip 但里面没有 GKO → 量不到
    // 目录 B：只有 _run.json，连 Gerber.zip 都没有 → 量不到
    // 目录 C：同上，但会被 settle 剔出去
    for (const name of ['A-no-gko', 'B-no-zip', 'C-fresh']) {
      mkdirSync(join(tmp, 'out', name), { recursive: true })
      writeFileSync(
        join(tmp, 'out', name, '_run.json'),
        JSON.stringify({ kind: 'pipeline', ok: true, boardWidthMil: 1000, boardHeightMil: 1000, components: 3 }),
        'utf8',
      )
    }
    // A 放一个「合法 ZIP 但没有 GKO」的 Gerber.zip（只放一个 GTL，STORE 方式）
    const gtl = 'G04 x*\n%FSLAX45Y45*%\n%MOMM*%\nG01X0Y0D02*\nG01X1000000Y0D01*\n'
    writeFileSync(join(tmp, 'out', 'A-no-gko', 'Gerber.zip'), makeStoredZip([['Gerber_TopLayer.GTL', Buffer.from(gtl, 'utf8')]]))

    const base = await scanCorpus({ root: tmp, settle: 0 })
    eq('分母：3 个带 _run.json 的目录', base.denominator.dirsWithRunJson, 3)
    eq('settle=0 → 一个都不剔', base.measured.total, 0)
    eq('三个全进 unmeasured', base.unmeasured.length, 3)
    eq('unmeasured 不并进任何档位（over 计数为 0）', base.byAreaTier['over-100x100'].n, 0)
    eq('unmeasured 不进占比分母（分母 0 → sharePct 是 null，不是 0 更不是 100）', base.byAreaTier['over-100x100'].sharePct, null)
    check(
      '不传 allowDeclared 时，声明尺寸不许变成档位（否则「未知」会被冒名成「量到」）',
      base.byAreaTier['within-50x50'].n + base.byAreaTier['within-100x100'].n + base.byAreaTier['over-100x100'].n === 0,
    )
    eq('三个都记录了「声明值其实可得」', base.measured.unmeasuredWithDeclaredAvailable, 3)

    const wide = await scanCorpus({ root: tmp, settle: 0, allowDeclared: true })
    eq('--allow-declared → 3 块进档位', wide.measured.total, 3)
    eq('--allow-declared → 1000×1000 mil = 25.4mm×25.4mm → 全在便宜档', wide.byAreaTier['within-50x50'].n, 3)
    eq('--allow-declared → unmeasured 归零', wide.unmeasured.length, 0)
    eq('--allow-declared → 声明回退需单独计数', wide.measured.geometryDeclaredFallback, 3)

    // settle：把 C 的 mtime 设成现在（刚写过），settle=180 应把它剔出去
    const settleRun = await scanCorpus({ root: tmp, settle: 180 })
    check('settle 剔掉了「刚写过」的目录', settleRun.denominator.inFlight.length >= 1, `inFlight=${settleRun.denominator.inFlight.length}`)
    check('settle 后分母变小', settleRun.denominator.afterSettle < settleRun.denominator.dirsWithRunJson, `${settleRun.denominator.afterSettle} vs ${settleRun.denominator.dirsWithRunJson}`)
    eq('settle 剔掉的目录不进 unmeasured（它连量都没量）', settleRun.unmeasured.length, settleRun.denominator.afterSettle === 0 ? 0 : settleRun.unmeasured.length)

    // 空 out/ → 分母 0，且**不能**报成「全部通过」
    const emptyRoot = mkdtempSync(join(tmpdir(), 'cost-tier-empty-'))
    try {
      mkdirSync(join(emptyRoot, 'out'), { recursive: true })
      const empty = await scanCorpus({ root: emptyRoot, settle: 0 })
      eq('空语料 → 分母 0', empty.denominator.dirsWithRunJson, 0)
      eq('空语料 → 量到 0（0/0 不是 100%）', empty.measured.total, 0)
      eq('空语料 → 各档 sharePct 是 null 而不是 0 更不是 100', empty.byAreaTier['within-50x50'].sharePct, null)
    } finally {
      rmSync(emptyRoot, { recursive: true, force: true })
    }

    // 没有 out/ 的根 → 必须抛 GaugeError（CLI 把它翻译成 exit 2）
    let threw = null
    try {
      await scanCorpus({ root: join(tmp, 'nope'), settle: 0 })
    } catch (e) {
      threw = e
    }
    check('没有 out/ → 抛 GaugeError（不是静默返回空报告）', threw instanceof GaugeError, threw ? threw.constructor.name : '没有抛')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  return { pass, fail: failures.length, failures }
}

/**
 * 造一个最小 ZIP（只用 STORE，不压缩）—— 薄壳自检需要「一个合法但没 GKO 的 Gerber.zip」。
 * @param {Array<[string, Buffer]>} entries
 * @returns {Buffer}
 */
function makeStoredZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data] of entries) {
    const nm = Buffer.from(name, 'utf8')
    const local = Buffer.alloc(30 + nm.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0, 6) // flags
    local.writeUInt16LE(0, 8) // method = STORE
    local.writeUInt32LE(0, 10) // time/date
    local.writeUInt32LE(0, 14) // crc（本量具不校验 CRC）
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nm.length, 26)
    local.writeUInt16LE(0, 28)
    nm.copy(local, 30)
    locals.push(local, data)

    const central = Buffer.alloc(46 + nm.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10) // method = STORE
    central.writeUInt32LE(0, 12)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nm.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42) // 本地头偏移
    nm.copy(central, 46)
    centrals.push(central)
    offset += local.length + data.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI
// ─────────────────────────────────────────────────────────────────────────────

function argValue(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null
}

function printDistribution(report) {
  const L = []
  const push = (s = '') => L.push(s)
  const d = report.denominator
  const m = report.measured
  push('cost-tier · 成本档与成本代理量（**量具**：不判定好坏、不改任何退出码、不碰 fabcheck）')
  push(`窗口 as-of: ${report.asOf}（settle=${report.settleS}s；读数随 out/ 变化，引用必须带这个 as-of）`)
  push('')
  push(`分母：out/ 下带 _run.json 的目录 ${d.dirsWithRunJson} 个；settle 后 ${d.afterSettle} 个；在飞跳过 ${d.inFlight.length} 个`)
  push(
    `板框量到：${m.total} 块（Gerber GKO ${m.geometryGerber} + _run.json 声明回退 ${m.geometryDeclaredFallback}）；` +
      `**unmeasured ${m.unmeasured}**（不并入任何档位，未知 ≠ 通过）`,
  )
  if (m.geometryDeclaredFallbackDirs.length) {
    push(`  ⚠ 按 --allow-declared 用声明值量到的目录（Gerber 缺失，生产值未知）：${m.geometryDeclaredFallbackDirs.join(' , ')}`)
  }
  if (m.unmeasuredWithDeclaredAvailable) {
    push(`  （unmeasured 里有 ${m.unmeasuredWithDeclaredAvailable} 块其实能从 _run.json 拿到声明尺寸 —— 声明值不是生产值，按规矩不进档；要看得跑 --allow-declared）`)
  }
  if (m.allowDeclared) push('  （本次按 --allow-declared 跑：声明值回退的目录已计入档位）')
  push(`层数量到 ${m.layersMeasured} / 孔数量到 ${m.holesMeasured} / 顶底面量到 ${m.smtSidesMeasured}`)
  push('')
  push('面积档（几何，按最长边判）：')
  for (const k of ['within-50x50', 'within-100x100', 'over-100x100']) {
    const b = report.byAreaTier[k]
    if (!b) continue
    push(`  ${k.padEnd(16)} ${String(b.n).padStart(4)} 块  ${String(b.sharePct ?? '-').padStart(5)}%  (${b.distinctDesigns} 个设计)  面积中位数 ${b.areaMm2.median} mm²  [${b.areaMm2.min} .. ${b.areaMm2.max}]`)
  }
  push('')
  push('成本档（复合：面积档被层数/孔数升级后的结果）：')
  for (const k of ['cheap', 'base', 'over']) {
    const b = report.byTier[k]
    if (!b) continue
    push(`  ${k.padEnd(16)} ${String(b.n).padStart(4)} 块  ${String(b.sharePct ?? '-').padStart(5)}%  (${b.distinctDesigns} 个设计)  costProxy 中位数 ${b.costProxy.median}`)
  }
  push('')
  push(`全库面积：中位数 ${report.entireArea.areaMm2.median} mm²；min ${report.entireArea.areaMm2.min} / max ${report.entireArea.areaMm2.max}`)
  push('')
  if (report.causes.length) {
    push('落在 over-100x100 的板，按成因（有先后：ladder → many-components → low-fill → other）：')
    for (const c of report.causes) {
      push(`  ${c.cause.padEnd(16)} ${String(c.n).padStart(4)} 块  ${String(c.shareOfOverPct ?? '-').padStart(5)}%  例：${c.examples.map((e) => e.dir).join(' , ')}`)
    }
    push('')
  }
  push(`自愈阶梯（expand-*）动过的板：${report.ladder.n} 块；最终面积/首次面积 分布：${JSON.stringify(report.ladder.ratioHistogram)}`)
  push(`板框来源分歧：vs _run.json 声明 ${report.dimsAgreement.vsRunJson.n} 块 / vs snapshot 声明 ${report.dimsAgreement.vsSnapshot.n} 块；改用声明尺寸会换档 ${report.dimsAgreement.tierSensitivityToDeclared.flip} 块`)
  push('')
  const s = report.savings
  push(`还能省多少（三界，各有出处；单位是「可省比例」，不是金额）：`)
  push(`  下界 cropOnly（不动布局、只裁到铜包络）= 1 - 铜包络/板框：中位数 ${s.cropOnlyMedian}（量到 ${s.cropOnlyMeasured} 块，>10% 的 ${s.cropOnlyOver10pct} 块）`)
  push(`  仓库会真试的那一档 lo（compact-fit）= 1 - max(0.62, Sqrt(fill)×1.15)²：中位数 ${s.loMedian}；触发 ${s.loTriggered} 块；缩完跨档 ${s.crossTier} 块`)
  push(`  上界 hi（器件本体面积和）= 1 - courtyard/板框：中位数 ${s.hiMedian}；courtyard 完整 ${s.courtyardComplete} 块 / 不完整 ${s.courtyardIncomplete} 块`)
  push(`  courtyard 对器件的覆盖率中位数 ${s.courtyardCoverageMedianPct}%（不完整 → hi 是高估，只当上界看）`)
  push(`  离 5×5cm 上限差（只算面积真超上限的板）：n=${s.gapToCheapCeilingMm2.n}，中位数 ${s.gapToCheapCeilingMm2.median} mm²，max ${s.gapToCheapCeilingMm2.max}`)
  push(`  离 10×10cm 上限差（只算面积真超上限的板）：n=${s.gapToBaseCeilingMm2.n}，中位数 ${s.gapToBaseCeilingMm2.median} mm²，max ${s.gapToBaseCeilingMm2.max}`)
  push(
    `  面积没超、纯被长边挡在便宜档外：base 档里 ${s.baseByLongSideOnly.n} 块（占 ${s.baseByLongSideOnly.shareOfBasePct}%）；` +
      `over 档里 ${s.overByLongSideOnly.n} 块（占 ${s.overByLongSideOnly.shareOfOverPct}%）`,
  )
  push(
    `  就差一点点：长边越过 100mm 线但只超 ≤2% 的 ${s.nearMiss100.n} 块（超 ${s.nearMiss100.excessMmMin}..${s.nearMiss100.excessMmMax}mm）；` +
      `越过 50mm 线的 ${s.nearMiss50.n} 块`,
  )
  push(
    `  派生阈值：长边 >${s.compactFloorReach.cheapMaxLongSideMm}mm 的板，靠 compact-fit(0.62) **永不可能**进 cheapest 档；` +
      `现状有 ${s.compactFloorReach.cannotReachCheap} 块属于这一档（其中 ${s.compactFloorReach.cannotReachCheapInOverTier} 块已在 over 档）`,
  )
  push('')
  push('退出码 0 = 量具跑通（与贵不贵无关）。本工具**永不用 1** 表示「太贵」。')
  return L.join('\n')
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.includes('--selftest')) {
    // 纯函数自检 + 薄壳自检（临时语料；不碰 out/）
    const r = selftest()
    const c = await selftestCorpus()
    const pass = r.pass + c.pass
    const failures = [...r.failures, ...c.failures]
    if (failures.length === 0) {
      console.log(
        `SELFTEST=PASS ${pass}/${pass}` +
          `（纯函数 ${r.pass} 项：档位边界/量不到/层数孔数升级/三界/成因；` +
          `薄壳 ${c.pass} 项：unmeasured 不并档、声明值不顶替生产值、settle 剔在飞、空语料不是 100%）`,
      )
      process.exit(0)
    }
    console.error(`SELFTEST=FAIL ${failures.length} 项失败 / ${pass + failures.length} 项：`)
    for (const f of failures) console.error('  ✗ ' + f)
    // 自检失败 = 量具本身坏了（环境/实现问题），按本仓库约定是 2，不是 1
    process.exit(2)
  }
  const settleRaw = argValue(argv, '--settle')
  const settle = settleRaw === null ? 180 : Number(settleRaw)
  if (settleRaw !== null && !Number.isFinite(settle)) {
    console.error(`--settle 需要数字，收到 ${JSON.stringify(settleRaw)}`)
    process.exit(2)
  }
  const rootArg = argValue(argv, '--root')
  const allowDeclared = argv.includes('--allow-declared')
  let report
  try {
    report = await scanCorpus({ root: rootArg || ROOT, settle, allowDeclared })
  } catch (e) {
    console.error(`量具没跑成（${e instanceof GaugeError ? '环境' : '实现'}问题）：${e && e.message}`)
    process.exit(2)
  }
  const outPath = argValue(argv, '--out') || join(ROOT, 'out', '_probe', 'cost', 'cost-tiers.last.json')
  const lines = printDistribution(report)
  if (report.denominator.afterSettle === 0) {
    // 0/0 不是 100%，是**没有样本**（docs/MEASUREMENTS.md L137 的同一类提醒）。
    console.error('')
    console.error('★ 分母 = 0：out/ 下没有已沉淀的产物目录。这不是「全部通过」，是**没有样本**。')
    console.error('  退出码仍是 0：量具本身跑通了，只是没有语料可量。')
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(lines)
    if (!argv.includes('--no-write')) {
      try {
        mkdirSync(dirname(outPath), { recursive: true })
        const tmp = outPath + '.tmp'
        writeFileSync(tmp, JSON.stringify(report, null, 2), 'utf8')
        renameSync(tmp, outPath)
        console.log(`\n明细 → ${outPath}（每块板的档位/成因/上下界都在 rows 里，报告里的数字全部可从这里复算）`)
      } catch (e) {
        console.error(`⚠ 明细写不进去（${e.message}）—— 上面的读数仍然有效，只是没有落盘`)
      }
    }
  }
  process.exit(0)
}

// 入口判定：`resolve()` 不解析符号链接，而本仓库的 D:\dsh\ws 可能是 junction，
// 直接比字符串会让「命令行调用」被判成「被 import」，于是 main() 静默不跑、
// 退出码 0 而什么也没输出 —— 那是最难发现的一类假通过。所以两边都取真实路径。
function isCliEntry() {
  if (!process.argv[1]) return false
  try {
    const a = realpathSync(resolve(process.argv[1]))
    const b = realpathSync(fileURLToPath(import.meta.url))
    return a === b
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
  }
}

if (isCliEntry()) {
  await main()
}
