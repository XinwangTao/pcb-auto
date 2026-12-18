#!/usr/bin/env node
'use strict'
/**
 * pcb-auto · finish 渲染闸门（CommonJS；scripts/*.js 不许出现 ESM 语法）
 *
 *   node scripts/check-finish-gates.js              # 正常跑：校验 + 退出码 0/1/2
 *   node scripts/check-finish-gates.js --selftest   # 只证明校验器会拒绝坏数据（不需要渲染器 / Python）
 *   node scripts/check-finish-gates.js --no-extra   # 跳过 silver / tin 的冒烟渲染（默认会跑）
 *
 * 退出码（与仓库其它闸门同一约定）：
 *   0 = 全过
 *   1 = 发现了失败（渲染器/回执/阈值/确定性/flat 不满足契约）
 *   2 = 没能测（缺渲染器文件、缺带 numpy+Pillow 的 python/uv、缺夹具）
 *
 * 闸门断言：
 *   A. 注册表 `--list-finishes`：合法 JSON、六个 id（enig/hasl/osp/silver/tin/flat）、每个条目九字段齐全且类型正确。
 *   B. `--check-env`：ok=true 且 numpy / pillow 版本非空。
 *   C. enig/hasl/osp（默认另加 silver/tin 冒烟）：退出 0；三张 PNG + finish.json 落盘；
 *      finish.json 字段齐全，outputs 的 sha256/宽高与磁盘文件一致，inputSha256 与 design.json 字节哈希一致。
 *   D. 确定性：同参数跑两次 enig，preview_front/back/real.png 的 SHA-256 完全一致。
 *   E. ΔE（CIE76，逐像素，ROI 内算术平均）：
 *        焊盘 ROI：enig↔hasl、enig↔osp、hasl↔osp 三对平均 ΔE 都 ≥ 12.0；
 *        阻焊 ROI：三对平均 ΔE 都 ≤ 2.0（同一 mask 色 #2c4e8a）；
 *        焊盘不得是平色：enig/hasl/osp 焊盘 ROI 内 L* 标准差 ≥ 0.5 且不同 sRGB 颜色数 ≥ 6。
 *   F. flat：预置三张平涂小图，`--finish flat` 后逐字节不变；finish.json finish='flat' 且 outputs 哈希记录既有文件；
 *      没有既有预览时 `--finish flat` 退 2。
 *   G. 未知 --finish 与缺 --design 退 2。
 *
 * ΔE 计算方式（自包含）：本文件 spawn 同一个 python（已确认能 import numpy + PIL）执行内联脚本读
 * preview_front.png 算 CIE76 ΔE；不依赖 test 里的 unittest 文件。PNG 的宽高与哈希由 Node 直接读文件计算。
 * ROI 几何（mm，y-up，原点左下）与夹具 test/fixtures/finish/design.json、core/render/test_finish_render.py 一致：
 *   board bbox = [0,40]×[0,30]；每边 pad=2.0mm；ppmm=14；image_x=(x-minx+pad)*ppmm，image_y=(maxy-y+pad)*ppmm。
 *   焊盘 ROI（三块 8×6 大焊盘各向内收 0.8mm；只算纯焊盘面，不含边缘斜坡）：
 *     [4.8,11.2]×[20.6,25.4]  [16.8,23.2]×[20.6,25.4]  [28.8,35.2]×[20.6,25.4]
 *   阻焊 ROI（板内、非 gold/silk/hole，也不压 copper/pale/tab/silk）：
 *     [4.5,11.5]×[17.0,19.0]  [25.0,31.0]×[12.0,18.0]  [13.0,19.0]×[9.0,11.5]
 *   焊盘纹理 ROI（整块大焊盘只内收 0.1mm，含圆顶/倒角边缘明暗；用于“焊盘不是平色”的 L* 标准差 / 颜色数统计）：
 *     [4.1,11.9]×[20.1,25.9]  [16.1,23.9]×[20.1,25.9]  [28.1,35.9]×[20.1,25.9]
 *
 * `--selftest`：对纯函数校验器喂合成的坏数据（以及正向对照），证明坏 ΔE/坏注册表/坏回执/破坏确定性/破坏 flat
 * 字节都会被拒绝。退出码 0 仅当所有反例被拒绝且所有正向对照通过。
 */
const { spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const ROOT = path.resolve(__dirname, '..')
const SCRIPT = path.join(ROOT, 'core', 'render', 'finish_render.py')
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'finish', 'design.json')
const VENDOR = path.join(ROOT, 'vendor', 'anime-pcb-charm')
const OUT_BASE = path.join(ROOT, '_tmp', 'finish-tests', 'gate')

const FINISH_IDS = ['enig', 'hasl', 'osp', 'silver', 'tin', 'flat']
const REGISTRY_FIELDS = ['id', 'name', 'nameZh', 'metal', 'f0', 'roughness', 'metalness', 'thickness', 'notes']
const RECEIPT_FIELDS = [
  'finish', 'renderer', 'version', 'seed', 'maskColor', 'ppmm', 'renderPpmm',
  'inputSha256', 'outputs', 'vendorDesignFinish',
]
const OUTPUT_KEYS = ['front', 'back', 'real']
const OUTPUT_FILES = { front: 'preview_front.png', back: 'preview_back.png', real: 'preview_real.png' }

/** 阈值集中在这里；selftest 会用同样的比较器证明边界外会被拒绝。 */
const THRESHOLDS = Object.freeze({
  goldMinDE: 12.0,        // 焊盘 ROI 平均 ΔE 下限（三对工艺两两）
  maskMaxDE: 2.0,         // 阻焊 ROI 平均 ΔE 上限
  padLStdMin: 0.5,        // 焊盘非平色：L* 标准差下限
  padMinUniqueColors: 6,  // 焊盘非平色：不同 sRGB 颜色数下限
})
const DE_PAIRS = ['enig_hasl', 'enig_osp', 'hasl_osp']
const PAD_FINISHES = ['enig', 'hasl', 'osp']

const GEOM = Object.freeze({
  ppmm: 14,
  padMm: 2.0,
  minX: 0, maxX: 40, minY: 0, maxY: 30,
  goldRois: [[4.8, 11.2, 20.6, 25.4], [16.8, 23.2, 20.6, 25.4], [28.8, 35.2, 20.6, 25.4]],
  maskRois: [[4.5, 11.5, 17.0, 19.0], [25.0, 31.0, 12.0, 18.0], [13.0, 19.0, 9.0, 11.5]],
  textureRois: [[4.1, 11.9, 20.1, 25.9], [16.1, 23.9, 20.1, 25.9], [28.1, 35.9, 20.1, 25.9]],
})

const PY_ENV = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }

// ───────────────────────────── 纯校验函数（selftest 直接测它们） ─────────────────────────────
function registryItems(registry) {
  if (Array.isArray(registry)) return registry
  if (registry && typeof registry === 'object') {
    if (Array.isArray(registry.finishes)) return registry.finishes
    return Object.entries(registry)
      .filter(([, v]) => v && typeof v === 'object')
      .map(([k, v]) => ({ id: k, ...v }))
  }
  return []
}

/** @returns {string[]} 失败原因；空数组 = 通过 */
function validateRegistry(registry) {
  const failures = []
  const items = registryItems(registry)
  if (!items.length) return ['注册表不是可识别的结构（期望数组 / {finishes:[...]} / {id: spec} 映射）']
  const ids = items.map((it) => (it && typeof it === 'object' ? it.id : undefined))
  for (const id of FINISH_IDS) if (!ids.includes(id)) failures.push(`缺工艺 id: ${id}`)
  if (new Set(ids).size !== ids.length) failures.push(`存在重复 id: ${JSON.stringify(ids)}`)
  for (const it of items) {
    if (!it || typeof it !== 'object') { failures.push('注册表条目不是对象'); continue }
    const id = it.id
    for (const f of REGISTRY_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(it, f)) failures.push(`工艺 ${id} 缺字段 ${f}`)
    }
    if (typeof it.metal !== 'boolean') failures.push(`工艺 ${id}: metal 必须是布尔值`)
    if (!Array.isArray(it.f0) || it.f0.length !== 3
      || !it.f0.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
      failures.push(`工艺 ${id}: f0 必须是 3 个 [0,1] 线性 RGB 数`)
    }
    for (const k of ['roughness', 'metalness']) {
      if (typeof it[k] !== 'number' || !Number.isFinite(it[k]) || it[k] < 0 || it[k] > 1) {
        failures.push(`工艺 ${id}: ${k} 必须在 [0,1]`)
      }
    }
    if (typeof it.roughness === 'number' && !(it.roughness > 0)) failures.push(`工艺 ${id}: roughness 必须 > 0`)
    const th = it.thickness
    const thOk = (typeof th === 'number' && Number.isFinite(th)) || (typeof th === 'string' && th.trim().length > 0)
    if (!thOk) failures.push(`工艺 ${id}: thickness 必须是数值或非空字符串`)
    for (const k of ['name', 'nameZh']) {
      if (typeof it[k] !== 'string' || !it[k].trim()) failures.push(`工艺 ${id}: ${k} 必须是非空字符串`)
    }
    if (typeof it.notes !== 'string') failures.push(`工艺 ${id}: notes 必须是字符串`)
  }
  return failures
}

/**
 * @param {{gold:Object, mask:Object, flatness:Object}} de
 * @returns {string[]} 失败原因；空数组 = 通过
 */
function validateThresholds(de) {
  const failures = []
  if (!de || typeof de !== 'object') return ['ΔE 数据不是对象']
  if (!de.gold || typeof de.gold !== 'object') failures.push('缺焊盘 ROI 的 ΔE 结果 (gold)')
  if (!de.mask || typeof de.mask !== 'object') failures.push('缺阻焊 ROI 的 ΔE 结果 (mask)')
  for (const pair of DE_PAIRS) {
    const g = de.gold && de.gold[pair]
    if (typeof g !== 'number' || !Number.isFinite(g)) failures.push(`焊盘 ΔE ${pair} 不是有限数值: ${JSON.stringify(g)}`)
    else if (g < THRESHOLDS.goldMinDE) failures.push(`焊盘平均 ΔE ${pair}=${g.toFixed(3)} < 下限 ${THRESHOLDS.goldMinDE}`)
    const m = de.mask && de.mask[pair]
    if (typeof m !== 'number' || !Number.isFinite(m)) failures.push(`阻焊 ΔE ${pair} 不是有限数值: ${JSON.stringify(m)}`)
    else if (m < 0) failures.push(`阻焊 ΔE ${pair}=${m} 为负，量具异常`)
    else if (m > THRESHOLDS.maskMaxDE) failures.push(`阻焊平均 ΔE ${pair}=${m.toFixed(3)} > 上限 ${THRESHOLDS.maskMaxDE}`)
  }
  for (const fin of PAD_FINISHES) {
    const f = de.flatness && de.flatness[fin]
    if (!f || typeof f !== 'object') { failures.push(`缺焊盘纹理统计 flatness.${fin}`); continue }
    if (typeof f.L_std !== 'number' || !Number.isFinite(f.L_std) || f.L_std < THRESHOLDS.padLStdMin) {
      failures.push(`焊盘疑为平色 (${fin}): L* 标准差=${JSON.stringify(f.L_std)} < ${THRESHOLDS.padLStdMin}`)
    }
    if (typeof f.n_unique !== 'number' || !Number.isFinite(f.n_unique) || f.n_unique < THRESHOLDS.padMinUniqueColors) {
      failures.push(`焊盘疑为平色 (${fin}): 不同 sRGB 颜色数=${JSON.stringify(f.n_unique)} < ${THRESHOLDS.padMinUniqueColors}`)
    }
  }
  return failures
}

/**
 * ROI 几何自洽性。允许且要求 gold（内收 0.8mm 的焊盘 ΔE ROI）⊆ texture（整块焊盘内收 0.1mm 的纹理 ROI）；
 * 禁止 gold∩mask 与 mask∩texture（焊盘/阻焊/纹理三类样本不得互相污染）。
 * @returns {string[]} 失败原因；空数组 = 通过
 */
function validateRoiGeometry(de) {
  const failures = []
  const px = de && de.pixels
  if (!px || typeof px !== 'object') return ['缺像素统计 pixels']
  for (const k of ['gold', 'mask', 'texture']) {
    if (!(typeof px[k] === 'number' && Number.isFinite(px[k]) && px[k] > 0)) {
      failures.push(`ROI ${k} 像素数必须为正: ${JSON.stringify(px[k])}`)
    }
  }
  if (de.overlap !== 0) failures.push(`焊盘/阻焊 或 阻焊/纹理 ROI 存在重叠: overlap=${JSON.stringify(de.overlap)}`)
  if (de.gold_outside_texture !== 0) failures.push(`焊盘 ΔE ROI 有像素落在纹理 ROI 之外: gold_outside_texture=${JSON.stringify(de.gold_outside_texture)}`)
  return failures
}

/**
 * @param {object} receipt  finish.json 解析结果
 * @param {{designSha256?:string, expectedFinish?:string, outputs?:{front?:object,back?:object,real?:object}}} actual 磁盘实测
 * @returns {string[]} 失败原因；空数组 = 通过
 */
function validateReceipt(receipt, actual) {
  const failures = []
  const act = actual || {}
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return ['finish.json 不是 JSON 对象']
  for (const f of RECEIPT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(receipt, f)) failures.push(`finish.json 缺字段 ${f}`)
  }
  if (typeof receipt.finish !== 'string' || !receipt.finish.trim()) failures.push(`finish 字段非法: ${JSON.stringify(receipt.finish)}`)
  else if (act.expectedFinish && receipt.finish !== act.expectedFinish) failures.push(`finish=${JSON.stringify(receipt.finish)} 应为 ${JSON.stringify(act.expectedFinish)}`)
  if (typeof receipt.renderer !== 'string' || !receipt.renderer.trim()) failures.push('renderer 必须是非空字符串')
  if (typeof receipt.version !== 'string' || !receipt.version.trim()) failures.push('version 必须是非空字符串')
  if (typeof receipt.seed !== 'string' || !/^[0-9a-f]{16,}$/i.test(receipt.seed)) failures.push(`seed 必须是长 hex 字符串: ${JSON.stringify(receipt.seed)}`)
  if (typeof receipt.maskColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(receipt.maskColor)) failures.push(`maskColor 必须是 #RRGGBB: ${JSON.stringify(receipt.maskColor)}`)
  if (typeof receipt.ppmm !== 'number' || !Number.isFinite(receipt.ppmm) || receipt.ppmm <= 0) failures.push(`ppmm 非法: ${JSON.stringify(receipt.ppmm)}`)
  if (typeof receipt.renderPpmm !== 'number' || !Number.isFinite(receipt.renderPpmm) || receipt.renderPpmm < receipt.ppmm) {
    failures.push(`renderPpmm 非法（应为 ≥ ppmm 的数）: ${JSON.stringify(receipt.renderPpmm)}`)
  }
  if (!/^[0-9a-f]{64}$/i.test(String(receipt.inputSha256 || ''))) failures.push(`inputSha256 不是 sha256 hex: ${JSON.stringify(receipt.inputSha256)}`)
  else if (act.designSha256 && String(receipt.inputSha256).toLowerCase() !== String(act.designSha256).toLowerCase()) {
    failures.push('inputSha256 与 design.json 字节哈希不一致')
  }
  const outputs = receipt.outputs
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) {
    failures.push('outputs 缺失或不是对象')
    return failures
  }
  for (const key of OUTPUT_KEYS) {
    const ent = outputs[key]
    if (!ent || typeof ent !== 'object') { failures.push(`outputs.${key} 缺失`); continue }
    if (ent.file !== OUTPUT_FILES[key]) failures.push(`outputs.${key}.file=${JSON.stringify(ent.file)} 应为 ${OUTPUT_FILES[key]}`)
    if (!/^[0-9a-f]{64}$/i.test(String(ent.sha256 || ''))) failures.push(`outputs.${key}.sha256 不是 sha256 hex`)
    if (!Number.isInteger(ent.width) || ent.width <= 0) failures.push(`outputs.${key}.width 非法: ${JSON.stringify(ent.width)}`)
    if (!Number.isInteger(ent.height) || ent.height <= 0) failures.push(`outputs.${key}.height 非法: ${JSON.stringify(ent.height)}`)
    const a = act.outputs && act.outputs[key]
    if (a) {
      if (String(ent.sha256 || '').toLowerCase() !== String(a.sha256).toLowerCase()) failures.push(`outputs.${key}.sha256 与实际文件哈希不一致`)
      if (ent.width !== a.width || ent.height !== a.height) failures.push(`outputs.${key} 尺寸 ${ent.width}x${ent.height} 与实际 PNG ${a.width}x${a.height} 不一致`)
    }
  }
  return failures
}

/** @returns {string[]} 失败原因；空数组 = 通过 */
function validateDeterminism(a, b) {
  const failures = []
  for (const key of OUTPUT_KEYS) {
    if (!a || !b || !a[key] || !b[key]) { failures.push(`确定性比较缺 ${key} 的哈希`); continue }
    if (a[key] !== b[key]) failures.push(`同参数两次运行 ${OUTPUT_FILES[key]} 的 SHA-256 不同（${String(a[key]).slice(0, 12)}… vs ${String(b[key]).slice(0, 12)}…）`)
  }
  return failures
}

/** @returns {string[]} 失败原因；空数组 = 通过 */
function validateFlat(beforeSha, afterSha, receipt) {
  const failures = []
  for (const key of OUTPUT_KEYS) {
    if (!beforeSha || !afterSha || !beforeSha[key] || !afterSha[key]) { failures.push(`flat 比较缺 ${key} 的哈希`); continue }
    if (beforeSha[key] !== afterSha[key]) failures.push(`flat 改变了 ${OUTPUT_FILES[key]} 的字节（哈希变化）`)
  }
  if (!receipt || receipt.finish !== 'flat') failures.push(`flat 回执 finish 应为 'flat'，得到 ${JSON.stringify(receipt && receipt.finish)}`)
  for (const key of OUTPUT_KEYS) {
    const ent = receipt && receipt.outputs && receipt.outputs[key]
    if (!ent || typeof ent !== 'object') { failures.push(`flat 回执缺 outputs.${key}`); continue }
    if (afterSha && afterSha[key] && String(ent.sha256 || '').toLowerCase() !== String(afterSha[key]).toLowerCase()) {
      failures.push(`flat 回执 outputs.${key}.sha256 未记录既有文件的哈希`)
    }
  }
  return failures
}

// ───────────────────────────── selftest（不需要渲染器 / Python） ─────────────────────────────
function runSelftest() {
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
  const h = (ch) => ch.repeat(64)
  const clone = (o) => JSON.parse(JSON.stringify(o))

  const goodRegistry = {
    version: 'selftest',
    finishes: FINISH_IDS.map((id) => ({
      id, name: 'finish-' + id, nameZh: '工艺-' + id,
      metal: id !== 'flat' && id !== 'osp', f0: [0.5, 0.5, 0.5], roughness: 0.3, metalness: 0.8,
      thickness: 0.1, notes: '',
    })),
  }
  const goodThresholds = {
    gold: { enig_hasl: 20.0, enig_osp: 25.0, hasl_osp: 18.0 },
    mask: { enig_hasl: 0.8, enig_osp: 0.9, hasl_osp: 1.1 },
    flatness: {
      enig: { L_std: 3.0, L_range: 20.0, n_unique: 500 },
      hasl: { L_std: 2.0, L_range: 15.0, n_unique: 400 },
      osp: { L_std: 1.5, L_range: 10.0, n_unique: 300 },
    },
  }
  const goodActual = {
    designSha256: sha('selftest-fixture-bytes'),
    expectedFinish: 'enig',
    outputs: {
      front: { sha256: h('1'), width: 616, height: 476 },
      back: { sha256: h('2'), width: 616, height: 476 },
      real: { sha256: h('3'), width: 151, height: 117 },
    },
  }
  const goodReceipt = {
    finish: 'enig', renderer: 'finish_render.py', version: '1.0.0', seed: 'ab'.repeat(32),
    maskColor: '#2c4e8a', ppmm: 14, renderPpmm: 28, inputSha256: goodActual.designSha256,
    outputs: {
      front: { file: 'preview_front.png', sha256: h('1'), width: 616, height: 476 },
      back: { file: 'preview_back.png', sha256: h('2'), width: 616, height: 476 },
      real: { file: 'preview_real.png', sha256: h('3'), width: 151, height: 117 },
    },
    vendorDesignFinish: 'enig',
  }
  const goodHashes = { front: h('1'), back: h('2'), real: h('3') }
  const goodFlatReceipt = { ...clone(goodReceipt), finish: 'flat' }
  const goodFlatActual = { ...clone(goodActual), expectedFinish: 'flat' }

  // 各字段注入了破坏的构造器，确保「只改一个地方」也会被抓到。
  const cases = [
    { name: '正向对照：合法注册表', expect: 'accept', run: () => validateRegistry(goodRegistry) },
    { name: '正向对照：全部 ΔE 达标且焊盘有纹理', expect: 'accept', run: () => validateThresholds(goodThresholds) },
    { name: '正向对照：ROI 几何自洽（gold ⊆ tex，焊盘与阻焊不重叠）', expect: 'accept', run: () => validateRoiGeometry({ pixels: { gold: 100, mask: 200, texture: 150 }, overlap: 0, gold_outside_texture: 0 }) },
    { name: '正向对照：自洽 finish.json', expect: 'accept', run: () => validateReceipt(goodReceipt, goodActual) },
    { name: '正向对照：两次运行哈希一致', expect: 'accept', run: () => validateDeterminism(goodHashes, { ...goodHashes }) },
    { name: '正向对照：flat 字节不变 + flat 回执自洽', expect: 'accept', run: () => validateFlat(goodHashes, { ...goodHashes }, goodFlatReceipt) },
    { name: '正向对照：flat 回执通过 validateReceipt', expect: 'accept', run: () => validateReceipt(goodFlatReceipt, goodFlatActual) },

    { name: '注册表缺 tin', expect: 'reject', run: () => validateRegistry({ ...clone(goodRegistry), finishes: clone(goodRegistry).finishes.filter((f) => f.id !== 'tin') }) },
    { name: '注册表条目缺 roughness', expect: 'reject', run: () => { const r = clone(goodRegistry); delete r.finishes[0].roughness; return validateRegistry(r) } },
    { name: '注册表条目 metal 非布尔', expect: 'reject', run: () => { const r = clone(goodRegistry); r.finishes[0].metal = 'yes'; return validateRegistry(r) } },
    { name: '注册表条目 f0 只有两个分量', expect: 'reject', run: () => { const r = clone(goodRegistry); r.finishes[1].f0 = [0.5, 0.5]; return validateRegistry(r) } },
    { name: '焊盘 ΔE enig↔hasl = 11.9（低于 12 下限）', expect: 'reject', run: () => { const t = clone(goodThresholds); t.gold.enig_hasl = 11.9; return validateThresholds(t) } },
    { name: '焊盘 ΔE hasl↔osp = 0（几乎无差别）', expect: 'reject', run: () => { const t = clone(goodThresholds); t.gold.hasl_osp = 0; return validateThresholds(t) } },
    { name: '阻焊 ΔE = 2.01（超过 2.0 上限）', expect: 'reject', run: () => { const t = clone(goodThresholds); t.mask.enig_osp = 2.01; return validateThresholds(t) } },
    { name: 'ΔE 为 NaN', expect: 'reject', run: () => { const t = clone(goodThresholds); t.gold.enig_osp = NaN; return validateThresholds(t) } },
    { name: 'ΔE 为负（量具异常）', expect: 'reject', run: () => { const t = clone(goodThresholds); t.mask.enig_hasl = -0.1; return validateThresholds(t) } },
    { name: '焊盘平色：L* 标准差 0', expect: 'reject', run: () => { const t = clone(goodThresholds); t.flatness.enig.L_std = 0; return validateThresholds(t) } },
    { name: '焊盘平色：不同颜色数 1', expect: 'reject', run: () => { const t = clone(goodThresholds); t.flatness.hasl.n_unique = 1; return validateThresholds(t) } },
    { name: 'ROI 几何：焊盘 ROI 与阻焊 ROI 重叠 10 px', expect: 'reject', run: () => validateRoiGeometry({ pixels: { gold: 100, mask: 200, texture: 150 }, overlap: 10, gold_outside_texture: 0 }) },
    { name: 'ROI 几何：阻焊 ROI 与纹理 ROI 重叠（overlap 非 0）', expect: 'reject', run: () => validateRoiGeometry({ pixels: { gold: 100, mask: 200, texture: 150 }, overlap: 18360, gold_outside_texture: 0 }) },
    { name: 'ROI 几何：焊盘 ΔE ROI 落在纹理 ROI 之外 5 px', expect: 'reject', run: () => validateRoiGeometry({ pixels: { gold: 100, mask: 200, texture: 150 }, overlap: 0, gold_outside_texture: 5 }) },
    { name: 'ROI 几何：阻焊 ROI 像素数为 0（无分母）', expect: 'reject', run: () => validateRoiGeometry({ pixels: { gold: 100, mask: 0, texture: 150 }, overlap: 0, gold_outside_texture: 0 }) },
    { name: '回执 outputs.front.sha256 与实际文件不符', expect: 'reject', run: () => { const a = clone(goodActual); a.outputs.front.sha256 = h('f'); return validateReceipt(goodReceipt, a) } },
    { name: '回执 outputs.real 尺寸与实际 PNG 不符', expect: 'reject', run: () => { const a = clone(goodActual); a.outputs.real.height = 113; return validateReceipt(goodReceipt, a) } },
    { name: '回执缺 renderPpmm 字段', expect: 'reject', run: () => { const r = clone(goodReceipt); delete r.renderPpmm; return validateReceipt(r, goodActual) } },
    { name: '回执 inputSha256 与 design.json 字节哈希不符', expect: 'reject', run: () => { const a = clone(goodActual); a.designSha256 = sha('other-bytes'); return validateReceipt(goodReceipt, a) } },
    { name: '回执 seed 不是 hex', expect: 'reject', run: () => { const r = clone(goodReceipt); r.seed = 'not-a-hex-seed'; return validateReceipt(r, goodActual) } },
    { name: '回执 finish 与期望不符（enig vs hasl）', expect: 'reject', run: () => { const a = clone(goodActual); a.expectedFinish = 'hasl'; return validateReceipt(goodReceipt, a) } },
    { name: '确定性：back 的一次哈希不同', expect: 'reject', run: () => validateDeterminism(goodHashes, { ...goodHashes, back: h('9') }) },
    { name: 'flat：real 图字节被改写', expect: 'reject', run: () => validateFlat(goodHashes, { ...goodHashes, real: h('9') }, goodFlatReceipt) },
    { name: 'flat：回执 finish 仍是 enig', expect: 'reject', run: () => validateFlat(goodHashes, { ...goodHashes }, goodReceipt) },
    { name: 'flat：回执 outputs.front.sha256 未记录既有文件', expect: 'reject', run: () => { const r = clone(goodFlatReceipt); r.outputs.front.sha256 = h('9'); return validateFlat(goodHashes, { ...goodHashes }, r) } },
  ]

  console.log('check-finish-gates --selftest：用合成数据证明校验器会拒绝坏输入（不需要渲染器 / Python）\n')
  let acceptTotal = 0; let acceptOk = 0; let rejectTotal = 0; let rejectOk = 0
  let allOk = true
  for (const c of cases) {
    let failures
    try { failures = c.run() } catch (e) { failures = ['校验器抛异常: ' + (e && e.message ? e.message : String(e))] }
    if (!Array.isArray(failures)) failures = ['校验器没有返回失败数组: ' + JSON.stringify(failures)]
    const pass = c.expect === 'accept' ? failures.length === 0 : failures.length > 0
    if (c.expect === 'accept') { acceptTotal += 1; if (pass) acceptOk += 1 } else { rejectTotal += 1; if (pass) rejectOk += 1 }
    if (!pass) allOk = false
    const verdict = c.expect === 'accept' ? '应通过' : '应拒绝'
    console.log(`  ${pass ? 'PASS' : 'FAIL'}  [${verdict}] ${c.name}  -> failures=${failures.length}${failures.length ? '  (' + failures[0] + ')' : ''}`)
  }
  console.log(`\nselftest 汇总：反例被拒绝 ${rejectOk}/${rejectTotal}；正向对照通过 ${acceptOk}/${acceptTotal}；共 ${cases.length} 例`)
  console.log('结论：' + (allOk ? 'PASS —— 校验器对坏数据会红、对好数据不误伤' : 'FAIL —— 有反例没被拒绝或正向对照被误伤'))
  return allOk
}

// ───────────────────────────── 运行期工具 ─────────────────────────────
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function tail(s, n = 600) {
  const t = String(s || '').trim()
  return t.length <= n ? t : t.slice(-n)
}

function parseJsonLoose(text) {
  const t = String(text || '').trim()
  if (!t) throw new Error('empty output')
  try { return JSON.parse(t) } catch { /* next */ }
  const lines = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]) } catch { /* next */ }
  }
  const a = t.indexOf('{'); const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)) } catch { /* fallthrough */ }
  }
  throw new Error('输出不是合法 JSON: ' + t.slice(0, 200).replace(/\s+/g, ' '))
}

function envFail(reason) {
  console.log(`\nFINISH-GATES=ENVSKIP  ${reason}`)
  console.log('（退出码 2 = 没能测：环境缺依赖 / 缺被测文件，不是契约失败。失败了才是 1。）')
  process.exit(2)
}

function findPython() {
  const venvDir = path.join(VENDOR, '.venv')
  const cands = process.platform === 'win32'
    ? [path.join(venvDir, 'Scripts', 'python.exe')]
    : [path.join(venvDir, 'bin', 'python'), path.join(venvDir, 'bin', 'python3')]
  for (const c of cands) {
    if (!fs.existsSync(c)) continue
    const r = spawnSync(c, ['-c', 'import numpy, PIL'], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: PY_ENV })
    if (!r.error && r.status === 0) return { cmd: c, base: [], label: c }
  }
  const uv = spawnSync('uv', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  if (!uv.error && uv.status === 0) {
    const label = `uv run python (${String(uv.stdout || '').trim()})`
    for (const extra of [['--no-sync'], []]) {
      const base = ['run', ...extra, '--directory', VENDOR, 'python']
      const r = spawnSync('uv', [...base, '-c', 'import numpy, PIL'], { encoding: 'utf8', windowsHide: true, timeout: 120000, env: PY_ENV })
      if (!r.error && r.status === 0) return { cmd: 'uv', base, label }
    }
  }
  return null
}

function runRenderer(py, args, timeout = 300000) {
  return spawnSync(py.cmd, [...py.base, SCRIPT, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true, env: PY_ENV, maxBuffer: 16 * 1024 * 1024,
  })
}

function runFinish(py, finish, outDir, extra = []) {
  fs.mkdirSync(outDir, { recursive: true })
  return runRenderer(py, ['--design', FIXTURE, '--out-dir', outDir, '--finish', finish, '--quiet', ...extra])
}

function pngDims(buf) {
  if (!buf || buf.length < 24) return null
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (!buf.subarray(0, 8).equals(sig)) return null
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  if (!(width > 0) || !(height > 0)) return null
  return { width, height }
}

function hashesOf(outDir) {
  const out = {}
  for (const key of OUTPUT_KEYS) {
    out[key] = sha256(fs.readFileSync(path.join(outDir, OUTPUT_FILES[key])))
  }
  return out
}

function actualOutputs(outDir) {
  const out = {}
  for (const key of OUTPUT_KEYS) {
    const name = OUTPUT_FILES[key]
    const p = path.join(outDir, name)
    if (!fs.existsSync(p)) throw new Error(`缺产物 ${name}，无法核对 outputs.${key}`)
    const buf = fs.readFileSync(p)
    const dims = pngDims(buf)
    if (!dims) throw new Error(`${name} 不是合法 PNG（签名 / IHDR 损坏），无法核对 outputs.${key}`)
    out[key] = { sha256: sha256(buf), width: dims.width, height: dims.height }
  }
  return out
}

function readJson(p) {
  if (!fs.existsSync(p)) throw new Error(`缺文件 ${p}`)
  const text = fs.readFileSync(p, 'utf8')
  try { return JSON.parse(text) } catch (e) { throw new Error(`${path.basename(p)} 不是合法 JSON: ${e.message}`) }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0
  let c = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFf] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td), 0)
  return Buffer.concat([len, td, crc])
}

/** 纯 Node 写一张最小的 RGB PNG（8-bit，不过滤），给 flat 用例预置“平涂小图”。 */
function makeFlatPng(w, h, base, accent) {
  const stride = w * 3 + 1
  const raw = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) {
    const off = y * stride
    raw[off] = 0
    for (let x = 0; x < w; x++) {
      let r = base[0]; let g = base[1]; let b = base[2]
      if (x >= Math.floor(w / 4) && x < Math.floor(w / 2) && y >= Math.floor(h / 4) && y < Math.floor(h / 2)) {
        r = accent[0]; g = accent[1]; b = accent[2]
      }
      if (x === 0 && y === 0) { r = 247; g = 246; b = 242 }
      raw[off + 1 + x * 3] = r
      raw[off + 2 + x * 3] = g
      raw[off + 3 + x * 3] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8   // bit depth
  ihdr[9] = 2   // colour type: truecolour RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

// 内联 Python：读三张 preview_front.png，按 ROI 掩膜算 CIE76 ΔE 与焊盘纹理统计，输出一行 JSON。
const DELTA_E_PY = String.raw`
import json, os, sys
import numpy as np
from PIL import Image

PPMM = 14.0
PAD = 2.0
MINX, MAXX, MINY, MAXY = 0.0, 40.0, 0.0, 30.0
GOLD = [[4.8, 11.2, 20.6, 25.4], [16.8, 23.2, 20.6, 25.4], [28.8, 35.2, 20.6, 25.4]]
MASK = [[4.5, 11.5, 17.0, 19.0], [25.0, 31.0, 12.0, 18.0], [13.0, 19.0, 9.0, 11.5]]
TEXTURE = [[4.1, 11.9, 20.1, 25.9], [16.1, 23.9, 20.1, 25.9], [28.1, 35.9, 20.1, 25.9]]
PAIRS = [('enig', 'hasl'), ('enig', 'osp'), ('hasl', 'osp')]

def load_lab(path):
    rgb = np.asarray(Image.open(path).convert('RGB'), dtype=np.uint8)
    c = rgb.astype(np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    x = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b
    y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    z = 0.0193339 * r + 0.1191920 * g + 0.9503041 * b
    xn, yn, zn = 0.95047, 1.0, 1.08883
    d = 6.0 / 29.0
    def f(t):
        return np.where(t > d ** 3, np.cbrt(t), t / (3.0 * d * d) + 4.0 / 29.0)
    fx, fy, fz = f(x / xn), f(y / yn), f(z / zn)
    lab = np.stack([116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)], axis=-1)
    return rgb, lab

def roi_mask(h, w, rois):
    xs = (np.arange(w, dtype=np.float64) + 0.5) / PPMM - PAD + MINX
    ys = MAXY + PAD - (np.arange(h, dtype=np.float64) + 0.5) / PPMM
    m = np.zeros((h, w), dtype=bool)
    for x0, x1, y0, y1 in rois:
        m |= ((xs >= x0) & (xs <= x1))[None, :] & ((ys >= y0) & (ys <= y1))[:, None]
    return m

names = ['enig', 'hasl', 'osp']
rgbs = {}
labs = {}
shapes = []
for n, d in zip(names, sys.argv[1:4]):
    rgb, lab = load_lab(os.path.join(d, 'preview_front.png'))
    rgbs[n] = rgb
    labs[n] = lab
    shapes.append(rgb.shape[:2])
if len(set(shapes)) != 1:
    raise SystemExit('front image shapes differ: %r' % (shapes,))
h, w = shapes[0]
gold = roi_mask(h, w, GOLD)
mask = roi_mask(h, w, MASK)
tex = roi_mask(h, w, TEXTURE)
out = {
    'shape': [int(h), int(w)],
    'pixels': {'gold': int(gold.sum()), 'mask': int(mask.sum()), 'texture': int(tex.sum())},
    # 禁止的重叠只有两类：焊盘 ROI 与阻焊 ROI、阻焊 ROI 与纹理 ROI。
    # 纹理 ROI 是整块大焊盘（内收 0.1mm），本来就包含 ΔE 用的焊盘 ROI（内收 0.8mm），
    # 所以 gold & tex 是设计使然；改为断言 gold ROI ⊆ tex ROI（gold_outside_texture == 0）。
    'overlap': int((gold & mask).sum()) + int((mask & tex).sum()),
    'gold_outside_texture': int((gold & ~tex).sum()),
    'roi_pixels': {
        'gold': [int(roi_mask(h, w, [r]).sum()) for r in GOLD],
        'mask': [int(roi_mask(h, w, [r]).sum()) for r in MASK],
        'texture': [int(roi_mask(h, w, [r]).sum()) for r in TEXTURE],
    },
    'gold': {},
    'mask': {},
    'flatness': {},
}
for a, b in PAIRS:
    key = a + '_' + b
    diff = labs[a] - labs[b]
    de = np.sqrt((diff * diff).sum(axis=-1))
    out['gold'][key] = float(de[gold].mean())
    out['mask'][key] = float(de[mask].mean())
for n in names:
    L = labs[n][..., 0][tex]
    cols = rgbs[n][tex].astype(np.int32)
    packed = (cols[:, 0] << 16) | (cols[:, 1] << 8) | cols[:, 2]
    out['flatness'][n] = {
        'L_std': float(L.std()),
        'L_range': float(L.max() - L.min()),
        'n_unique': int(np.unique(packed).size),
    }
print(json.dumps(out))
`

function fmtPairs(obj) {
  return DE_PAIRS.map((k) => `${k}=${typeof obj[k] === 'number' ? obj[k].toFixed(2) : String(obj[k])}`).join(' ')
}

// ───────────────────────────── 正常闸门路径 ─────────────────────────────
function main() {
  const argv = process.argv.slice(2)
  if (argv.includes('--selftest')) process.exit(runSelftest() ? 0 : 1)
  const withExtra = !argv.includes('--no-extra')

  // ① 环境检测：缺东西归 2（没能测），不是 1
  if (!fs.existsSync(SCRIPT)) envFail(`缺渲染器文件: ${SCRIPT}`)
  if (!fs.existsSync(FIXTURE)) envFail(`缺夹具文件: ${FIXTURE}`)
  const py = findPython()
  if (!py) {
    envFail('找不到可用的 Python（需能 import numpy + Pillow）：vendor/anime-pcb-charm/.venv 缺失或依赖不全，`uv run` 也不可用')
  }
  console.log(`ENV ok: python=${py.label}; renderer=${SCRIPT}`)
  console.log(`夹具: ${FIXTURE}；开始 ${new Date().toISOString()}`)

  const designBuf = fs.readFileSync(FIXTURE)
  const designSha = sha256(designBuf)
  const runDir = path.join(OUT_BASE, `run-${Date.now()}-${process.pid}`)
  fs.mkdirSync(runDir, { recursive: true })

  const results = []
  const check = (name, fn) => {
    try {
      const detail = fn()
      results.push({ name, ok: true, detail: detail || '' })
      console.log(`  PASS  ${name}${detail ? '  — ' + detail : ''}`)
    } catch (e) {
      const msg = e && e.message ? e.message : String(e)
      results.push({ name, ok: false, detail: msg })
      console.log(`  FAIL  ${name}\n        ${msg.split('\n').join('\n        ')}`)
    }
  }
  const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
  const assertNoFailures = (failures, prefix) => {
    if (failures && failures.length) throw new Error((prefix ? prefix + ' | ' : '') + failures.join('; '))
  }

  // ② 注册表 + 环境回执
  console.log('\n[1] 注册表与环境')
  check('--list-finishes 输出合法 JSON：六工艺齐全、九字段齐全、类型正确', () => {
    const r = runRenderer(py, ['--list-finishes'], 120000)
    assert(r.status === 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
    const reg = parseJsonLoose(r.stdout)
    const failures = validateRegistry(reg)
    assertNoFailures(failures)
    const items = registryItems(reg)
    return `${items.length} 个条目 × ${REGISTRY_FIELDS.length} 字段；ids=${items.map((it) => it.id).join(',')}`
  })
  check('--check-env：ok=true 且 numpy / pillow 版本非空', () => {
    const r = runRenderer(py, ['--check-env'], 120000)
    assert(r.status === 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
    const env = parseJsonLoose(r.stdout)
    assert(env && typeof env === 'object', '输出不是 JSON 对象')
    assert(env.ok === true, `ok 应为 true: ${JSON.stringify(env.ok)}`)
    for (const k of ['numpy', 'pillow']) {
      assert(typeof env[k] === 'string' && env[k].trim(), `缺 ${k} 版本字符串: ${JSON.stringify(env[k])}`)
    }
    return `numpy=${env.numpy} pillow=${env.pillow}`
  })

  // ③ 渲染各工艺 + 回执校验
  const RUNS = withExtra ? ['enig', 'hasl', 'osp', 'silver', 'tin'] : ['enig', 'hasl', 'osp']
  console.log(`\n[2] 渲染与 finish.json 校验（${RUNS.join(' / ')}）`)
  const dirs = {}
  for (const fin of RUNS) {
    const out = path.join(runDir, fin)
    dirs[fin] = out
    let proc = null
    check(`--finish ${fin}：退出 0，三张 PNG + finish.json 均存在且非空`, () => {
      proc = runFinish(py, fin, out)
      assert(proc.status === 0, `exit ${proc.status}; stderr=${tail(proc.stderr)}`)
      for (const name of [...OUTPUT_KEYS.map((k) => OUTPUT_FILES[k]), 'finish.json']) {
        const p = path.join(out, name)
        assert(fs.existsSync(p), `缺产物 ${name}`)
        assert(fs.statSync(p).size > 0, `${name} 是空文件`)
      }
      return `exit 0${proc.error ? '' : ''}`
    })
    if (proc && proc.status === 0) {
      check(`--finish ${fin}：finish.json 字段齐全，outputs 哈希/尺寸与磁盘一致，inputSha256 对齐夹具`, () => {
        const rec = readJson(path.join(out, 'finish.json'))
        const actual = { designSha256: designSha, expectedFinish: fin, outputs: actualOutputs(out) }
        const failures = validateReceipt(rec, actual)
        assertNoFailures(failures)
        return `finish=${rec.finish} renderer=${rec.renderer} version=${rec.version} seed=${String(rec.seed).slice(0, 12)}… ppmm=${rec.ppmm}/${rec.renderPpmm} maskColor=${rec.maskColor}`
      })
    }
  }

  // ④ 确定性
  console.log('\n[3] 确定性')
  check('enig 同参数跑两次：preview_front/back/real.png 的 SHA-256 完全一致', () => {
    assert(fs.existsSync(path.join(dirs.enig, OUTPUT_FILES.front)), '第一次 enig 渲染没有成功，无法比较确定性')
    const out2 = path.join(runDir, 'enig-repeat')
    const r = runFinish(py, 'enig', out2)
    assert(r.status === 0, `第二次 enig exit ${r.status}; stderr=${tail(r.stderr)}`)
    const a = hashesOf(dirs.enig)
    const b = hashesOf(out2)
    const failures = validateDeterminism(a, b)
    assertNoFailures(failures)
    return `front=${a.front.slice(0, 12)}… back=${a.back.slice(0, 12)}… real=${a.real.slice(0, 12)}…`
  })

  // ⑤ ΔE 阈值（焊盘与阻焊）
  console.log('\n[4] ΔE 阈值（CIE76；焊盘 ROI 平均 ≥ 12；阻焊 ROI 平均 ≤ 2.0）')
  check('enig/hasl/osp 两两 ΔE：焊盘达标、阻焊不漂、焊盘非平色', () => {
    for (const fin of PAD_FINISHES) {
      assert(fs.existsSync(path.join(dirs[fin], OUTPUT_FILES.front)), `缺 ${fin} 的 ${OUTPUT_FILES.front}，无法算 ΔE`)
    }
    const r = spawnSync(py.cmd, [...py.base, '-c', DELTA_E_PY, dirs.enig, dirs.hasl, dirs.osp], {
      cwd: ROOT, encoding: 'utf8', timeout: 180000, windowsHide: true, env: PY_ENV, maxBuffer: 16 * 1024 * 1024,
    })
    assert(!r.error, `起不了 ΔE 分析子进程: ${r.error && r.error.message}`)
    assert(r.status === 0, `ΔE 分析脚本 exit ${r.status}: ${tail(r.stderr)}`)
    const de = parseJsonLoose(r.stdout)
    const roiFailures = validateRoiGeometry(de)
    assertNoFailures(roiFailures, `ROI 像素统计=${JSON.stringify(de.pixels)} overlap=${JSON.stringify(de.overlap)} gold_outside_texture=${JSON.stringify(de.gold_outside_texture)}`)
    const note = `gold px=${de.pixels.gold} (${(de.roi_pixels.gold || []).join('+')}); mask px=${de.pixels.mask} (${(de.roi_pixels.mask || []).join('+')}); `
      + `tex px=${de.pixels.texture} (${(de.roi_pixels.texture || []).join('+')}); `
      + `gold ΔE: ${fmtPairs(de.gold)}; mask ΔE: ${fmtPairs(de.mask)}; `
      + `pad L*std: ${PAD_FINISHES.map((f) => `${f}=${Number(de.flatness && de.flatness[f] && de.flatness[f].L_std).toFixed(2)}`).join(' ')}`
    const failures = validateThresholds(de)
    assertNoFailures(failures, note)
    return note
  })

  // ⑥ flat：原样保留既有三图；缺预览退 2
  console.log('\n[5] flat：原样保留既有三图')
  check('预置三张平涂小图 → --finish flat：逐字节不变，finish.json finish=flat 且哈希自洽', () => {
    const out = path.join(runDir, 'flat-ok')
    fs.mkdirSync(out, { recursive: true })
    const presets = [
      ['front', OUTPUT_FILES.front, 64, 40, [44, 78, 138], [201, 161, 66]],
      ['back', OUTPUT_FILES.back, 64, 40, [34, 60, 108], [228, 215, 186]],
      ['real', OUTPUT_FILES.real, 40, 25, [210, 200, 180], [150, 60, 50]],
    ]
    const beforeSha = {}
    const beforeBytes = {}
    for (const [key, name, w, h, base, accent] of presets) {
      const buf = makeFlatPng(w, h, base, accent)
      fs.writeFileSync(path.join(out, name), buf)
      beforeSha[key] = sha256(buf)
      beforeBytes[name] = buf
    }
    const r = runFinish(py, 'flat', out)
    assert(r.status === 0, `flat exit ${r.status}; stderr=${tail(r.stderr)}`)
    for (const name of Object.values(OUTPUT_FILES)) {
      const after = fs.readFileSync(path.join(out, name))
      assert(after.equals(beforeBytes[name]), `flat 改写了 ${name} 的字节`)
    }
    const afterSha = hashesOf(out)
    const rec = readJson(path.join(out, 'finish.json'))
    const failures = [
      ...validateFlat(beforeSha, afterSha, rec),
      ...validateReceipt(rec, { designSha256: designSha, expectedFinish: 'flat', outputs: actualOutputs(out) }),
    ]
    assertNoFailures(failures)
    return `三图字节未变（sha256 前缀 ${OUTPUT_KEYS.map((k) => `${k}=${beforeSha[k].slice(0, 8)}`).join(' ')}）；finish=${rec.finish}`
  })
  check('--finish flat 在 out-dir 没有既有 preview 时退 2', () => {
    const out = path.join(runDir, 'flat-empty')
    fs.mkdirSync(out, { recursive: true })
    const r = runFinish(py, 'flat', out)
    assert(r.status === 2, `预期 exit 2，实际 exit ${r.status}; stderr=${tail(r.stderr)}`)
    return 'exit 2'
  })

  // ⑦ CLI 错误输入退 2
  console.log('\n[6] 错误输入')
  check('未知 --finish 与缺 --design 均退 2', () => {
    const r1 = runRenderer(py, ['--design', FIXTURE, '--out-dir', path.join(runDir, 'bad-finish'), '--finish', 'bogus', '--quiet'])
    assert(r1.status === 2, `未知 --finish 预期 exit 2，实际 ${r1.status}; stderr=${tail(r1.stderr)}`)
    assert(String(r1.stderr || r1.stdout || '').trim().length > 0, '未知 --finish 没有任何错误说明')
    const r2 = runRenderer(py, ['--out-dir', path.join(runDir, 'bad-design'), '--finish', 'enig', '--quiet'])
    assert(r2.status === 2, `缺 --design 预期 exit 2，实际 ${r2.status}; stderr=${tail(r2.stderr)}`)
    return 'bogus finish → 2；缺 --design → 2'
  })

  // ⑧ 汇总：分母 / 样本说明
  const failed = results.filter((r) => !r.ok)
  console.log('\n── 汇总 ──')
  console.log(`通过 ${results.length - failed.length}/${results.length} 项；失败 ${failed.length} 项`)
  if (failed.length) {
    console.log('失败项：')
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`)
  }
  console.log('分母 / 样本说明：')
  console.log(`  · 夹具：test/fixtures/finish/design.json（合成板 40×30 mm 整板，bbox [0,40]×[0,30]，mask #2c4e8a，design.json 字节 sha256=${designSha.slice(0, 16)}…）`)
  console.log('  · 焊盘 ROI：3 块 8×6 mm 大焊盘各向内收 0.8 mm → [4.8,11.2]×[20.6,25.4] / [16.8,23.2]×[20.6,25.4] / [28.8,35.2]×[20.6,25.4]；实际像素数见 [4] 输出')
  console.log('  · 阻焊 ROI：3 块纯阻焊底色矩形 → [4.5,11.5]×[17.0,19.0] / [25.0,31.0]×[12.0,18.0] / [13.0,19.0]×[9.0,11.5]；实际像素数见 [4] 输出')
  console.log('  · 焊盘纹理 ROI：整块大焊盘各向内收 0.1 mm → [4.1,11.9]×[20.1,25.9] / [16.1,23.9]×[20.1,25.9] / [28.1,35.9]×[20.1,25.9]（是焊盘 ΔE ROI 的超集；只用于非平色统计）')
  console.log(`  · 平均 ΔE = ROI 掩膜内逐像素 CIE76（sRGB→线性→XYZ D65→Lab）的算术平均；样本 = 三对工艺（${DE_PAIRS.join(', ')}）；阈值为本闸门开头 THRESHOLDS 常量`)
  console.log(`  · 渲染采样：${RUNS.length} 个工艺各 1 次 + enig 复跑 1 次 + flat 2 次（成功 1 / 缺图 1）+ 错误输入 2 次；时间 ${new Date().toISOString()}`)
  console.log(`  · 临时输出目录：${runDir}`)
  process.exit(failed.length ? 1 : 0)
}

if (require.main === module) main()

module.exports = {
  FINISH_IDS,
  REGISTRY_FIELDS,
  RECEIPT_FIELDS,
  OUTPUT_FILES,
  THRESHOLDS,
  GEOM,
  DE_PAIRS,
  registryItems,
  validateRegistry,
  validateThresholds,
  validateRoiGeometry,
  validateReceipt,
  validateDeterminism,
  validateFlat,
}
