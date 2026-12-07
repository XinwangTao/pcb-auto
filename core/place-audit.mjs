/**
 * place-audit · 布板质量的**代理量具**（读文件，不读板子）
 *
 * 背景：Near Field Notes · Note 74「How an AI agent places a board」把布板质量拆成
 * 可计算的读数：短（每网 MST 直线总长）、不交叉（不同网线段真交点）、去耦距离、
 * courtyard 填充率。原文末尾自己写了一句边界：
 *   「Nothing on this page was measured on a bench」
 * 因此这里的每个数都是**文件层面的代理指标**，不是电气 / 热 / EMC 结论，
 * 也不构成「可以下单」（可下单的唯一权威是 `fabcheck` 的退出码）。
 *
 * 输入（一个 `out/<run>/` 或 `examples/d1/` 目录）：
 *   · `_design.snapshot.json`（首选）或 `Netlist.json` —— 设计意图 / 网表
 *   · `PnP.csv` —— 器件中心坐标（mm，Y 轴负值向下）
 *   · `Gerber.zip` 里的 `Gerber_BoardOutlineLayer.GKO` —— 板框外接矩形
 *   · `scripts/relayout.mjs` 的 `SIZES` 表 —— courtyard 近似（碰撞盒，不是焊盘跨距）
 *
 * 坐标口径：所有距离都是**器件中心 → 器件中心**（center→center）。
 * 这套输入里没有逐引脚 / 逐焊盘坐标，所以不是 pad→pin，不能与 Note 74 的
 * 「6.8mm → 1.8mm」直接比较。字段名与 notes 里都写明了这一点。
 *
 * 纯 stdlib：只用 `node:fs` / `node:path` / `node:crypto` / `node:zlib` / `node:url`。
 * 本模块**不 process.exit**：返回结构化信封，让薄壳决定退出码（0 通过 / 1 结论为否 / 2 没能测）。
 *
 * 实测时刻：2026-12-07T08:58:05Z（= 2026-12-07T16:58+08:00，样本
 * `out/AI_闭环步进驱动板_58pha76-20261207-162230`）；每次调用的 `asOf` 由参数注入或取当时时刻。
 *
 * 覆盖口径：`principles` 逐条列出 Note 74 的 11 条并标 `measured` / `not-checked`；
 * `notChecked` 只包含那 6 条**未测**的（编号 + 具体为什么测不了）。
 * 两者合起来才是「11 条都交代过了」，不要只读 `notChecked` 就以为漏了 5 条。
 *
 * @module pcb-auto/place-audit
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库根：`core/` 的上一级。只用来拼默认相对路径 / 读 SIZES，不接受覆盖。 */
const REPO = resolve(join(HERE, '..'))

export const OP = 'place-audit'
export const SCHEMA_VERSION = '1.0'
export const DEFAULT_SEEDS = Object.freeze([1, 2, 3])
export const DEFAULT_MAX_NETS = 200

const MM_PER_MIL = 0.0254
const CELL_TARGET_MM = 5 // 分区填充率的目标格边长；实际 nx/ny 会被夹到 4..16

/**
 * 电源 / 地网判据（Note 74 排除了 GND, GND_USB, VDD, VDDA, +5V, VEE, VBUS_F, COM，
 * 但那是**该案的一份清单**，不是判据）。这里用「网名模式 + 连接点数」两条：
 *   1. 名字命中电源/地模式（含 VDD1 / VDDA / 3V3 / +5V / MGND 这类变体）；
 *   2. 该网连接点数 ≥ max(8, ceil(0.3 × 器件数)) —— 大扇出网通常就是电源/地平面，
 *      即使名字不像（该阈值会写进输出，换板子分母会变，所以必须能被看见）。
 * 被排除的网名会全部列在 `metrics.nets.excludedPlanes` 里，不静默丢弃。
 */
const POWER_NAME_RE = /^\+?(?:(?:A|D|P|S|M)?GND|VSS|(?:A|D)?VDD[A-Z0-9_]*|(?:A|D)?VCC[A-Z0-9_]*|VEE|VBUS[A-Z0-9_]*|VSYS|VIN[A-Z0-9_]*|VOUT[A-Z0-9_]*|VBAT[A-Z0-9_]*|VREF[A-Z0-9_]*|VM|COM\d*|\d+V\d*)$/i
/** 地网（去耦指标只排除「地」，不排除电源轨：去耦量的是电源脚回路）。 */
const GROUND_NAME_RE = /^\+?(?:(?:A|D|P|S|M)?GND|VSS|COM\d*)$/i
const CAP_RE = /^C\d+/i
const IC_RE = /^(?:U|IC|Q)\d+/i

/** 数值取整：输出要稳定、可 git diff，不要 12 位浮点尾巴。 */
const r = (n, d = 3) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null)

function median(nums) {
  if (!nums.length) return null
  const a = [...nums].sort((x, y) => x - y)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

function sha256_12(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 12)
}

/** 稳定字符串比较（按码点，不受 locale 影响）。 */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** 把绝对路径尽量缩成仓库相对路径（POSIX 分隔符）；在仓库外就保留绝对路径。 */
function relPath(p) {
  const rel = relative(REPO, p)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return p.replace(/\\/g, '/')
  return rel.replace(/\\/g, '/')
}

// ─────────────────────────────────────────────────────────────────────────────
// 极简 ZIP 读取（只读中央目录；STORE / DEFLATE 两种）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 读 ZIP → Map<name, Buffer>。**一律信中央目录**里的 csize / 本地头偏移。
 * 不校验 CRC：这里只取 Gerber 文本，CRC 错了 inflate 大概率先炸；
 * 而且 fabcheck 自己的 readZip 已经做了完整校验，量具不需要第二份。
 */
function readZip(buf) {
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
// Gerber 板框（GKO）→ 外接矩形
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 解析 GKO 的坐标，取外接矩形。**这是外接矩形，不是多边形面积**：
 * 矩形板两者相等；异形板会偏大，所以 `areaKind:'bbox'` 必须一路带出去。
 * 解析口径照 `scripts/fabcheck.js`：先剥 `%...*%` 参数块与 `G04 ...*` 注释，
 * 否则 `%FSLAX45Y45*%` 里的 `X45Y45` 会被当成坐标。
 */
function parseGerberOutline(text) {
  const fsm = /%FSLAX(\d)(\d)Y(\d)(\d)\*%/.exec(text)
  const dec = fsm ? Number(fsm[2]) : 5
  const inch = /%MOIN\*%/.test(text)
  const scale = inch ? 25.4 : 1
  const body = text.replace(/%[^*]*\*%/g, ' ').replace(/G04[^*]*\*/g, ' ')
  const xs = []
  const ys = []
  for (const m of body.matchAll(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/g)) {
    const conv = (s) => (s.includes('.') ? parseFloat(s) : parseInt(s, 10) / 10 ** dec) * scale
    xs.push(conv(m[1]))
    ys.push(conv(m[2]))
  }
  if (!xs.length) return null
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  return {
    minX, maxX, minY, maxY,
    widthMm: maxX - minX,
    heightMm: maxY - minY,
    areaMm2: (maxX - minX) * (maxY - minY),
    coords: xs.length,
    unitInFile: inch ? 'in' : 'mm',
    fsDecimals: dec,
  }
}

const GKO_ENTRY_RE = /(?:BoardOutlineLayer[^/]*\.GKO|\.GKO)$/i

/** 从 Gerber.zip 取板框；没有 GKO / 解不开都返回结构化失败原因。 */
function readBoardOutline(zipPath) {
  if (!existsSync(zipPath)) return { ok: false, why: '没有 Gerber.zip（板框来源）' }
  let z
  try { z = readZip(readFileSync(zipPath)) } catch (e) { return { ok: false, why: 'Gerber.zip 解不开: ' + e.message } }
  let entry = null
  for (const [name, data] of z) {
    if (GKO_ENTRY_RE.test(name)) { entry = { name, data }; break }
  }
  if (!entry) return { ok: false, why: 'Gerber.zip 里没有 GKO（BoardOutlineLayer）' }
  const parsed = parseGerberOutline(entry.data.toString('utf8'))
  if (!parsed) return { ok: false, why: 'GKO 里没有任何坐标（板框没画出来）' }
  if (!(parsed.widthMm > 0 && parsed.heightMm > 0)) return { ok: false, why: `GKO 板框面积为 0（${parsed.widthMm}×${parsed.heightMm}mm）` }
  return { ok: true, parsed, entryName: entry.name, sha256_12: sha256_12(entry.data) }
}

// ─────────────────────────────────────────────────────────────────────────────
// PnP.csv / 设计快照 / Netlist
// ─────────────────────────────────────────────────────────────────────────────

/** 引号感知的 CSV/TSV 切行（PnP 里 Device 字段可能带引号与逗号；d1 是 UTF-16LE + TAB）。 */
function csvRows(text, sep = ',') {
  const rows = []
  let row = []
  let cur = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++ } else q = false
      } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) { row.push(cur); cur = '' }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else if (ch === '\r') { /* \r\n 的 \n 负责换行；孤立 \r 当行尾 */ if (text[i + 1] !== '\n') { row.push(cur); rows.push(row); row = []; cur = '' } }
    else cur += ch
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((x) => x.length > 1 || (x.length === 1 && x[0].trim() !== ''))
}

/**
 * 文本解码：PnP.csv 可能是 UTF-8（带/不带 BOM），也可能是 UTF-16LE（`examples/d1`
 * 实测就是 UTF-16LE + TAB）。按 BOM 判定，无 BOM 走 UTF-8 —— 不做概率猜测。
 */
function decodeTextFile(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2)
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const b = Buffer.from(buf.subarray(2))
    if (b.length % 2 === 0) b.swap16()
    return b.toString('utf16le')
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3)
  return buf.toString('utf8')
}

/** PnP 分隔符：首行里 TAB 比逗号多就当 TSV（d1 的 UTF-16 PnP 是 TAB 分隔）。 */
function pnpSeparator(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || ''
  const tabs = (firstLine.match(/\t/g) || []).length
  const commas = (firstLine.match(/,/g) || []).length
  return tabs > commas ? '\t' : ','
}

const normHead = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')

function pickCol(head, cands) {
  const map = new Map(head.map((h, i) => [normHead(h), i]))
  for (const c of cands) if (map.has(normHead(c))) return map.get(normHead(c))
  for (let i = 0; i < head.length; i++) {
    const n = normHead(head[i])
    if (cands.some((c) => n.includes(normHead(c)))) return i
  }
  return -1
}

/** `"9.74mm"` / `9.74` → 9.74；拿不到数字 → NaN（由调用方决定是缺输入还是坏输入）。 */
function num(v) {
  const m = String(v == null ? '' : v).match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : NaN
}

function layerOf(v) {
  const s = String(v || '').trim().toUpperCase()
  if (s.startsWith('B') || s === 'BL' || s.includes('BOTTOM')) return 'bottom'
  return 'top'
}

/**
 * 读 PnP.csv → [{des, x, y, layer, rotation, pins}]。
 * `Mid X` / `Mid Y` 是器件中心（mm）；Y 轴是**负值向下**（EasyEDA 坐标）。
 * 这里不做任何翻转：距离与相交在刚体平移/镜像下不变，板框 GKO 用的是同一套坐标。
 */
function readPnp(pnpPath) {
  if (!existsSync(pnpPath)) return { ok: false, why: '没有 PnP.csv（器件中心坐标）' }
  const text = decodeTextFile(readFileSync(pnpPath))
  const sep = pnpSeparator(text)
  const rows = csvRows(text, sep)
  if (rows.length < 2) return { ok: false, why: 'PnP.csv 只有表头，没有器件行' }
  const head = rows[0].map((h) => h.trim())
  const iDes = pickCol(head, ['Designator', 'RefDes', 'Ref'])
  const iX = pickCol(head, ['Mid X', 'MidX', 'X'])
  const iY = pickCol(head, ['Mid Y', 'MidY', 'Y'])
  const iLayer = pickCol(head, ['Layer', 'Side'])
  const iRot = pickCol(head, ['Rotation', 'Rot'])
  const iPins = pickCol(head, ['Pins', 'PinCount'])
  if (iDes < 0 || iX < 0 || iY < 0) {
    return { ok: false, why: `PnP.csv 缺必需列（Designator/Mid X/Mid Y）；表头=${head.join(',')}` }
  }
  const out = []
  const bad = []
  const dups = []
  const seen = new Set()
  for (let k = 1; k < rows.length; k++) {
    const cells = rows[k]
    const des = String(cells[iDes] || '').trim()
    if (!des) continue
    const x = num(cells[iX])
    const y = num(cells[iY])
    if (!Number.isFinite(x) || !Number.isFinite(y)) { bad.push({ des, cellX: cells[iX], cellY: cells[iY] }); continue }
    if (seen.has(des)) { dups.push(des); continue }
    seen.add(des)
    out.push({
      des,
      x, y,
      layer: iLayer >= 0 ? layerOf(cells[iLayer]) : 'top',
      rotation: iRot >= 0 ? (Number.isFinite(num(cells[iRot])) ? Math.round(num(cells[iRot])) : 0) : 0,
      pins: iPins >= 0 && Number.isFinite(num(cells[iPins])) ? Math.round(num(cells[iPins])) : null,
    })
  }
  if (!out.length) return { ok: false, why: 'PnP.csv 里没有任何可解析的器件坐标', bad }
  return { ok: true, parts: out, badRows: bad, duplicateDesignators: dups, rowCount: rows.length - 1 }
}

/** `_design.snapshot.json` → 设计意图（带连接三元组，最干净的一份）。 */
function readSnapshot(dir) {
  const p = join(dir, '_design.snapshot.json')
  if (!existsSync(p)) return null
  let j
  try { j = JSON.parse(readFileSync(p, 'utf8')) } catch (e) { return { ok: false, why: '解析失败: ' + e.message, path: p } }
  const comps = Array.isArray(j.components) ? j.components : []
  const conns = Array.isArray(j.connections) ? j.connections : []
  return {
    ok: true,
    path: p,
    kind: 'snapshot',
    components: comps
      .map((c) => ({ des: String(c && c.des ? c.des : '').trim(), lcsc: String((c && (c.lcsc || c.lcscId)) || '').trim() || null }))
      .filter((c) => c.des),
    connections: conns
      .map((c) => ({ des: String(c && c[0] ? c[0] : '').trim(), pin: String(c && c[1] != null ? c[1] : ''), net: String(c && c[2] != null ? c[2] : '').trim() }))
      .filter((c) => c.des && c.net),
    declared: {
      widthMil: Number.isFinite(j.boardWidthMil) ? j.boardWidthMil : null,
      heightMil: Number.isFinite(j.boardHeightMil) ? j.boardHeightMil : null,
    },
    noConnect: Array.isArray(j.noConnect) ? j.noConnect.length : null,
  }
}

/** `Netlist.json` → 设计意图（components 是**对象**；pinInfoMap 给每脚网名）。 */
function readNetlist(dir) {
  const p = join(dir, 'Netlist.json')
  if (!existsSync(p)) return null
  let j
  try { j = JSON.parse(readFileSync(p, 'utf8')) } catch (e) { return { ok: false, why: '解析失败: ' + e.message, path: p } }
  if (!j || typeof j.components !== 'object' || Array.isArray(j.components)) {
    return { ok: false, why: 'Netlist.json 里 components 不是对象（形状不符）', path: p }
  }
  const components = []
  const connections = []
  for (const val of Object.values(j.components)) {
    if (!val || typeof val !== 'object') continue
    const props = val.props || {}
    const des = String(props.Designator || props.DesignatorName || '').trim()
    if (!des) continue
    const sp = String(props['Supplier Part'] || '').trim()
    components.push({ des, lcsc: /^C\d+$/i.test(sp) ? sp : null })
    const map = val.pinInfoMap && typeof val.pinInfoMap === 'object' ? val.pinInfoMap : {}
    for (const [pinNo, info] of Object.entries(map)) {
      const net = info && typeof info.net === 'string' ? info.net.trim() : ''
      if (net) connections.push({ des, pin: String(pinNo), net })
    }
  }
  return { ok: true, path: p, kind: 'netlist', components, connections, declared: { widthMil: null, heightMil: null } }
}

/**
 * 设计意图：**优先 snapshot**（连接三元组是设计意图，不会被 Netlist 的引脚展开污染），
 * 缺 snapshot 或 snapshot 没连接时退回 Netlist；两个都读不到 → 明确失败，不返回空集合。
 */
function loadDesign(dir) {
  const snap = readSnapshot(dir)
  const net = readNetlist(dir)
  if (snap && snap.ok && snap.components.length && snap.connections.length) {
    return { ok: true, design: snap, netlist: net && net.ok ? net : null, crossName: 'snapshot', why: null }
  }
  if (net && net.ok && net.components.length) {
    const why = snap && !snap.ok
      ? 'snapshot 解析失败，退回 Netlist: ' + snap.why
      : snap && snap.ok && !snap.connections.length
        ? 'snapshot 没有 connections，退回 Netlist'
        : null
    return { ok: true, design: net, netlist: null, crossName: 'netlist', why }
  }
  const reasons = []
  if (!snap && !net) reasons.push('既没有 _design.snapshot.json 也没有 Netlist.json')
  if (snap && !snap.ok) reasons.push('snapshot: ' + snap.why)
  if (snap && snap.ok && !snap.components.length) reasons.push('snapshot 没有器件')
  if (snap && snap.ok && snap.components.length && !snap.connections.length) reasons.push('snapshot 没有 connections')
  if (net && !net.ok) reasons.push('Netlist: ' + net.why)
  if (net && net.ok && !net.components.length) reasons.push('Netlist 没有器件')
  return { ok: false, error: reasons.join('；') }
}

/**
 * 从 `scripts/relayout.mjs` 的源码文本读 SIZES 表（LCSC → 本体 w/h，单位 mil）。
 * 为什么读源码文本而不是 import：`scripts/` 全是 CommonJS 且带顶层 await 的函数体，
 * 直接 import 会执行流水线逻辑。这里只要那张**声明值**，用正则取最小面。
 * 这是一张**碰撞盒**表（本体外框），不是焊盘跨距 —— 用于 courtyard 面积近似。
 */
function readSizes() {
  const p = join(REPO, 'scripts', 'relayout.mjs')
  if (!existsSync(p)) return { ok: false, why: '找不到 scripts/relayout.mjs（SIZES 的唯一来源）' }
  const src = readFileSync(p, 'utf8')
  const block = /const SIZES = \{([\s\S]*?)\n\};/.exec(src)
  if (!block) return { ok: false, why: 'scripts/relayout.mjs 里找不到 `const SIZES = {...};`' }
  const sizes = new Map()
  for (const m of block[1].matchAll(/(C\d{4,}):\s*\{\s*w:\s*([\d.]+)\s*,\s*h:\s*([\d.]+)\s*\}/g)) {
    sizes.set(m[1], { wMil: Number(m[2]), hMil: Number(m[3]) })
  }
  if (!sizes.size) return { ok: false, why: 'SIZES 块里一条 w/h 都没匹配到' }
  return { ok: true, path: p, sizes, sha256_12: sha256_12(readFileSync(p)) }
}

// ─────────────────────────────────────────────────────────────────────────────
// 图算法：MST（Kruskal）/ 真交点 / PRNG
// ─────────────────────────────────────────────────────────────────────────────

/** mulberry32：自带 PRNG，固定 seed 让「打乱基线」可复现（同输入 → 同输出）。 */
function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 并查集（Kruskal 用）。 */
function unionFind(n) {
  const p = Array.from({ length: n }, (_, i) => i)
  const find = (x) => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x] } return x }
  return { find, union: (a, b) => { const ra = find(a); const rb = find(b); if (ra === rb) return false; p[rb] = ra; return true } }
}

/**
 * 每网 MST（Kruskal）。节点是**器件中心**，所以 `mm` 是 center→center 直线长度，
 * 不是走线长度，也不是 pad→pin。边的排序键是 (dist, desA, desB)，保证确定性。
 * @returns {{mm:number, edges:[number,number][]}}
 */
function mstOf(nodes, pts) {
  const n = nodes.length
  if (n < 2) return { mm: 0, edges: [] }
  const edges = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      edges.push({ i, j, d: Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) })
    }
  }
  edges.sort((a, b) => (a.d - b.d) || cmp(nodes[a.i] + '\u0000' + nodes[a.j], nodes[b.i] + '\u0000' + nodes[b.j]))
  const uf = unionFind(n)
  const picked = []
  let mm = 0
  for (const e of edges) {
    if (uf.union(e.i, e.j)) { picked.push([e.i, e.j]); mm += e.d; if (picked.length === n - 1) break }
  }
  return { mm, edges: picked }
}

/** 线段真交点（只算**内部真穿越**）：端点相接、共线重叠都不算。 */
function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}
const EPS = 1e-9

/**
 * 统计不同网的 MST 线段之间的**真交点**。
 *
 * 为什么端点相接不算交叉：两个不同网共用同一个器件中心是**正常**的
 * （例如电阻两端各连一个网），那是拓扑共享，不是「图上多缠一处」。
 * 共线重叠也不计进 count，而是单列 `collinearOverlaps` —— 那通常是两块网
 * 直接连同一对器件，长度读数会重复，交叉读数没有意义。
 */
function countCrossings(segs) {
  let count = 0
  let collinear = 0
  const nets = new Set()
  /** 共线时只有**真正重叠**才记 collinearOverlaps；同一条直线上相隔很远的段不算。 */
  const overlaps = (s1, s2) => {
    const dx = s1.b.x - s1.a.x
    const dy = s1.b.y - s1.a.y
    const len2 = dx * dx + dy * dy
    if (!(len2 > EPS)) return false
    const t = (p) => ((p.x - s1.a.x) * dx + (p.y - s1.a.y) * dy) / len2
    const t1 = t(s2.a)
    const t2 = t(s2.b)
    const lo = Math.max(0, Math.min(t1, t2))
    const hi = Math.min(1, Math.max(t1, t2))
    return (hi - lo) * Math.sqrt(len2) > 1e-6
  }
  for (let i = 0; i < segs.length; i++) {
    const s1 = segs[i]
    for (let j = i + 1; j < segs.length; j++) {
      const s2 = segs[j]
      if (s1.net === s2.net) continue
      const d1 = orient(s2.a.x, s2.a.y, s2.b.x, s2.b.y, s1.a.x, s1.a.y)
      const d2 = orient(s2.a.x, s2.a.y, s2.b.x, s2.b.y, s1.b.x, s1.b.y)
      const d3 = orient(s1.a.x, s1.a.y, s1.b.x, s1.b.y, s2.a.x, s2.a.y)
      const d4 = orient(s1.a.x, s1.a.y, s1.b.x, s1.b.y, s2.b.x, s2.b.y)
      if (Math.abs(d1) <= EPS && Math.abs(d2) <= EPS && Math.abs(d3) <= EPS && Math.abs(d4) <= EPS) {
        if (overlaps(s1, s2)) collinear += 1
        continue
      }
      const proper = ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS))
        && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
      if (proper) { count += 1; nets.add(s1.net); nets.add(s2.net) }
    }
  }
  return { count, netsInvolved: [...nets].sort(cmp), collinearOverlaps: collinear }
}

/** 一组网（已选好节点顺序）→ MST 总长 + 全部线段。 */
function graphStats(netNodes, posOf, keepEdges = false) {
  const byNet = []
  const segs = []
  let total = 0
  for (const { net, nodes } of netNodes) {
    const pts = nodes.map((des) => posOf.get(des))
    if (pts.some((p) => !p)) continue
    const { mm, edges } = mstOf(nodes, pts)
    total += mm
    const row = { net, mm: r(mm, 3), pads: nodes.length }
    if (keepEdges) {
      row.nodes = nodes.slice()
      row.edges = edges.map(([i, j]) => [{ x: r(pts[i].x, 4), y: r(pts[i].y, 4) }, { x: r(pts[j].x, 4), y: r(pts[j].y, 4) }])
    }
    byNet.push(row)
    for (const [i, j] of edges) segs.push({ net, a: pts[i], b: pts[j] })
  }
  byNet.sort((a, b) => cmp(a.net, b.net))
  return { byNet, total, segs }
}

// ─────────────────────────────────────────────────────────────────────────────
// 指标
// ─────────────────────────────────────────────────────────────────────────────

function buildNets(components, connections) {
  const map = new Map() // net -> { pads:Set<des>, points:number }
  for (const c of connections) {
    if (!map.has(c.net)) map.set(c.net, { pads: new Set(), points: 0 })
    map.get(c.net).pads.add(c.des)
    map.get(c.net).points += 1
  }
  const threshold = Math.max(8, Math.ceil(components.length * 0.3))
  const all = []
  const excluded = []
  const signal = []
  for (const [net, v] of map) {
    const item = { net, nodes: [...v.pads].sort(cmp), points: v.points }
    all.push(item)
    const byName = POWER_NAME_RE.test(net)
    const byFanout = v.points >= threshold
    if (byName || byFanout) excluded.push({ net, byName, byFanout, points: v.points })
    else signal.push(item)
  }
  all.sort((a, b) => cmp(a.net, b.net))
  excluded.sort((a, b) => cmp(a.net, b.net))
  signal.sort((a, b) => cmp(a.net, b.net))
  return { all, signal, excluded, threshold }
}

/** 去耦：电容 ↔ 同网 IC 的中心距（含电源轨，排除地网；单位 center→center）。 */
function decouplingPairs(allNets, posOf) {
  const pairs = []
  for (const { net, nodes } of allNets) {
    if (GROUND_NAME_RE.test(net)) continue
    const caps = nodes.filter((d) => CAP_RE.test(d))
    const ics = nodes.filter((d) => IC_RE.test(d))
    for (const cap of caps) {
      for (const ic of ics) {
        const a = posOf.get(cap)
        const b = posOf.get(ic)
        if (!a || !b) continue
        pairs.push({ cap, ic, net, mm: r(Math.hypot(a.x - b.x, a.y - b.y), 3) })
      }
    }
  }
  // 去重：同一个 (cap, ic, net) 只算一次
  const uniq = new Map()
  for (const p of pairs) uniq.set(`${p.cap}|${p.ic}|${p.net}`, p)
  const list = [...uniq.values()].sort((a, b) => cmp(a.cap, b.cap) || cmp(a.ic, b.ic) || cmp(a.net, b.net))
  const mm = list.map((p) => p.mm)
  const worst = [...list].sort((a, b) => (b.mm - a.mm) || cmp(a.cap, b.cap) || cmp(a.ic, b.ic)).slice(0, 5)
  const med = median(mm)
  return {
    pairs: list,
    worst,
    median: Number.isFinite(med) ? r(med, 3) : null,
    denominator: list.length,
    unit: 'center→center',
    notes: [
      '这是器件中心→器件中心的代理，不是 pad→pin：本输入没有逐引脚坐标，不能和 Note 74 的 6.8mm→1.8mm 直接比。',
      '分母 = 设计里共享同一网（不含地网）的 电容×IC 组合数；为 0 时中位距不存在（不是 0）。',
    ],
  }
}

/**
 * 分区填充率：把板框外接矩形切成 ≈5mm 的格子，按 courtyard 面积（SIZES 碰撞盒）
 * 对格子做裁剪求和。双面**合并**成单平面（Note 74 的口径；不是每面单独算）。
 */
function fillMetrics(board, placed, sizes, boardRect) {
  const missingSizes = []
  const boxes = []
  for (const p of placed) {
    const s = p.lcsc ? sizes.get(p.lcsc) : null
    if (!s) { missingSizes.push(p.des); continue }
    let w = s.wMil * MM_PER_MIL
    let h = s.hMil * MM_PER_MIL
    if (Math.abs(p.rotation) % 180 === 90) { const t = w; w = h; h = t }
    boxes.push({ des: p.des, x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2, area: w * h })
  }
  const courtyardSum = boxes.reduce((s, b) => s + b.area, 0)

  const nx = Math.min(16, Math.max(4, Math.round(board.widthMm / CELL_TARGET_MM) || 4))
  const ny = Math.min(16, Math.max(4, Math.round(board.heightMm / CELL_TARGET_MM) || 4))
  const cw = board.widthMm / nx
  const ch = board.heightMm / ny
  const cellArea = cw * ch
  const cells = new Array(nx * ny).fill(0)
  let partsOutsideBoard = 0
  for (const b of boxes) {
    const cx = (b.x0 + b.x1) / 2
    const cy = (b.y0 + b.y1) / 2
    if (cx < boardRect.minX || cx > boardRect.maxX || cy < boardRect.minY || cy > boardRect.maxY) partsOutsideBoard += 1
    if (!(cellArea > 0)) continue
    const i0 = Math.max(0, Math.floor((b.x0 - boardRect.minX) / cw))
    const i1 = Math.min(nx - 1, Math.floor((b.x1 - boardRect.minX) / cw))
    const j0 = Math.max(0, Math.floor((b.y0 - boardRect.minY) / ch))
    const j1 = Math.min(ny - 1, Math.floor((b.y1 - boardRect.minY) / ch))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x0 = boardRect.minX + i * cw
        const x1 = x0 + cw
        const y0 = boardRect.minY + j * ch
        const y1 = y0 + ch
        const ox = Math.max(0, Math.min(b.x1, x1) - Math.max(b.x0, x0))
        const oy = Math.max(0, Math.min(b.y1, y1) - Math.max(b.y0, y0))
        cells[j * nx + i] += ox * oy
      }
    }
  }
  const fills = cells.map((a) => (cellArea > 0 ? a / cellArea : 0))
  const maxCellFill = fills.length ? Math.max(...fills) : 0
  const cellsOver80pct = fills.filter((f) => f > 0.8).length
  return {
    boardAreaMm2: r(board.areaMm2, 3),
    areaKind: 'bbox',
    plane: 'both-sides-merged',
    partsOnTop: placed.filter((p) => p.layer === 'top').length,
    partsOnBottom: placed.filter((p) => p.layer === 'bottom').length,
    partsPlaced: placed.length,
    courtyardSumMm2: r(courtyardSum, 3),
    courtyardRatio: courtyardSum > 0 && board.areaMm2 > 0 ? r(courtyardSum / board.areaMm2, 4) : null,
    // 分子只含命中 SIZES 的器件，所以占比是**下界**；`courtyardRatioComplete` 明示能不能当全集读。
    courtyardRatioComplete: boxes.length === placed.length,
    courtyardDenominator: {
      partsWithCourtyard: boxes.length,
      partsPlaced: placed.length,
      sizesTableEntries: sizes.size,
    },
    missingSizes: missingSizes.sort(cmp),
    gridCells: nx * ny,
    gridNx: nx,
    gridNy: ny,
    cellWidthMm: r(cw, 3),
    cellHeightMm: r(ch, 3),
    cellAreaMm2: r(cellArea, 3),
    maxCellFill: r(maxCellFill, 4),
    cellsOver80pct,
    partsOutsideBoard,
    note: '格子边长目标 5mm（nx/ny 夹到 4..16，所以格子会略大于或略小于 5mm）；大于一格的器件会把格子填到 1.0 —— 那表示「该格被这件完全盖住」，不是板子 100% 塞满。',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 11 条原则的覆盖表（measured / partial / not-checked，逐条对应，不合并）
// ─────────────────────────────────────────────────────────────────────────────

function principleCoverage() {
  return [
    { n: 1, title: 'Blocks first：布板前先有粗块划分', status: 'not-checked', why: '输入里没有「块划分」这一层（snapshot 只有器件与连接，没有功能块/区域预算）；要检查它必须先有一个块计划文件，本量具不发明一个。' },
    { n: 2, title: 'Does it fit：courtyard 面积 ÷ 板面积', status: 'measured', metric: 'metrics.fill.courtyardSumMm2 / metrics.fill.boardAreaMm2（分母分开给：partsWithCourtyard / partsPlaced）' },
    { n: 3, title: '三分法：大件手摆 / 成排 pattern / 小件 grid placer', status: 'not-checked', why: '这是布局**策略**，产物目录里看不出器件当初是被谁摆的；没有 placer 日志就没有判据。' },
    { n: 4, title: 'Pull-in pass：小件挪到该网 MST 最短的空位', status: 'not-checked', why: '本量具只**测量**不改坐标；pull-in 是一个会写盘的重布局步骤，不在只读量具的职责里。可用的量是 metrics.mstLengthMm（当前摆法）。' },
    { n: 5, title: '去耦电容必须最靠引脚', status: 'measured', metric: 'metrics.decoupling（center→center 代理；不是 pad→pin）' },
    { n: 6, title: '布局前先读数据手册 layout 章节', status: 'not-checked', why: '本机没有 datasheet 解析器，也不会把 PDF 里的布局注记与器件坐标对齐；这项只能人工。' },
    { n: 7, title: '两个代理指标：短 + 不交叉（含随机打乱基线）', status: 'measured', metric: 'metrics.mstLengthMm / metrics.crossings / metrics.shuffledBaseline' },
    { n: 8, title: '短与不交叉不总同向，两个都要报', status: 'measured', metric: '两项分开输出，不做加权合并（notes 里写死这条边界）' },
    { n: 9, title: '布局前先要这些量具', status: 'measured', metric: '本模块本身就是这组量具：mst / crossings / decoupling / fill / density' },
    { n: 10, title: '布线前要人看布局', status: 'not-checked', why: '「人看」不可自动化；本模块给的是会让人的注意力有落点的读数，不替代眼睛。' },
    { n: 11, title: '板子变了就重想周边', status: 'not-checked', why: '这是流程纪律（板框变化后重排），产物里没有「上一次布局」的坐标差分，无法测。' },
  ]
}

// ─────────────────────────────────────────────────────────────────────────────
// 入口
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{dir?: string, seeds?: number[], maxNets?: number, asOf?: string}} [args]
 * @returns {Promise<object>} 结构化信封；**不抛异常、不退出**，缺输入时 ok:false
 */
export async function placeAudit(args = {}) {
  const asOf = typeof args.asOf === 'string' && args.asOf ? args.asOf : new Date().toISOString()
  const rawDir = typeof args.dir === 'string' ? args.dir.trim() : ''
  const base = { op: OP, schemaVersion: SCHEMA_VERSION, dir: rawDir, asOf }

  /** 统一失败信封：明确 code，绝不用空集合冒充「没有」的测量结果。 */
  const fail = (code, message, detail = {}) => ({
    ...base,
    ok: false,
    error: { code, message, detail },
  })

  if (!rawDir) return fail('MISSING_INPUT', '必须给 dir（产物目录）', { arg: 'dir' })
  const candidates = isAbsolute(rawDir) ? [rawDir] : [resolve(process.cwd(), rawDir), resolve(REPO, rawDir)]
  const dir = candidates.find((p) => existsSync(p))
  if (!dir) return fail('MISSING_INPUT', `目录不存在：${rawDir}`, { dir: rawDir, tried: candidates })
  try { if (!statSync(dir).isDirectory()) return fail('MISSING_INPUT', `不是一个目录：${rawDir}`, { dir }) } catch (e) {
    return fail('MISSING_INPUT', `读不到目录：${rawDir}`, { dir, why: e.message })
  }

  // ── 设计意图 ──────────────────────────────────────────────────────────────
  const designRes = loadDesign(dir)
  if (!designRes.ok) return fail('MISSING_INPUT', designRes.error, { dir })
  const design = designRes.design

  // ── PnP ──────────────────────────────────────────────────────────────────
  const pnpPath = join(dir, 'PnP.csv')
  const pnpRes = readPnp(pnpPath)
  if (!pnpRes.ok) return fail('MISSING_INPUT', pnpRes.why, { dir, pnp: pnpPath, badRows: pnpRes.bad || null })

  // ── 板框 ─────────────────────────────────────────────────────────────────
  const zipPath = join(dir, 'Gerber.zip')
  const outlineRes = readBoardOutline(zipPath)
  if (!outlineRes.ok) return fail('MISSING_INPUT', outlineRes.why, { dir, gerber: zipPath })
  const board = outlineRes.parsed
  const boardRect = { minX: board.minX, maxX: board.maxX, minY: board.minY, maxY: board.maxY }

  // ── SIZES（courtyard 近似）────────────────────────────────────────────────
  const sizesRes = readSizes()
  if (!sizesRes.ok) return fail('ENV_MISSING', sizesRes.why, { expected: 'scripts/relayout.mjs 的 SIZES 表' })
  const sizes = sizesRes.sizes

  // ── 设计 × PnP 对账（不静默丢器件）────────────────────────────────────────
  const posOf = new Map(pnpRes.parts.map((p) => [p.des, { x: p.x, y: p.y }]))
  const lcscOf = new Map(design.components.map((c) => [c.des, c.lcsc]))
  const placed = pnpRes.parts.map((p) => ({ ...p, lcsc: lcscOf.get(p.des) || null }))
  const designDes = design.components.map((c) => c.des).sort(cmp)
  const pnpDes = pnpRes.parts.map((p) => p.des).sort(cmp)
  const designSet = new Set(designDes)
  const pnpSet = new Set(pnpDes)
  const missingPositions = designDes.filter((d) => !pnpSet.has(d))
  const pnpNotInDesign = pnpDes.filter((d) => !designSet.has(d))

  // ── 网表 / 信号网选择 ─────────────────────────────────────────────────────
  const netInfo = buildNets(design.components, design.connections)
  const maxNets = Number.isInteger(args.maxNets) && args.maxNets > 0 ? args.maxNets : DEFAULT_MAX_NETS
  const includeEdges = args.includeEdges === true
  const signalWithPos = netInfo.signal
    .map((x) => ({ net: x.net, nodes: x.nodes.filter((d) => posOf.has(d)) }))
    .filter((x) => x.nodes.length >= 2)
  const droppedNoPosition = netInfo.signal
    .filter((x) => x.nodes.filter((d) => posOf.has(d)).length < 2)
    .map((x) => x.net)
    .sort(cmp)
  const analyzableSignal = signalWithPos.length
  const netNodes = signalWithPos.slice(0, maxNets) // 已按网名排序，截断可复现
  const truncated = analyzableSignal > netNodes.length
    ? { candidates: analyzableSignal, analyzed: netNodes.length, maxNets }
    : null

  // ── 短 + 不交叉 ───────────────────────────────────────────────────────────
  const actual = graphStats(netNodes, posOf, includeEdges)
  const crossings = countCrossings(actual.segs)

  // ── 随机打乱基线（固定 seed；位置集合随机分配给同一批器件）────────────────
  const seeds = [...new Set((Array.isArray(args.seeds) && args.seeds.length ? args.seeds : DEFAULT_SEEDS)
    .map((s) => Number(s)).filter((s) => Number.isInteger(s)))].sort((a, b) => a - b)
  const seedList = seeds.length ? seeds : [...DEFAULT_SEEDS]
  const placedDes = placed.map((p) => p.des).sort(cmp)
  const basePositions = placedDes.map((d) => posOf.get(d))
  const baseline = []
  for (const seed of seedList) {
    const rnd = mulberry32(seed)
    const order = placedDes.map((_, i) => i)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      const t = order[i]; order[i] = order[j]; order[j] = t
    }
    const shuffledPos = new Map()
    placedDes.forEach((d, i) => shuffledPos.set(d, basePositions[order[i]]))
    const st = graphStats(netNodes, shuffledPos)
    const cx = countCrossings(st.segs)
    baseline.push({ seed, crossings: cx.count, mstTotalMm: r(st.total, 3), collinearOverlaps: cx.collinearOverlaps })
  }
  const baselineCrossings = baseline.map((b) => b.crossings)
  const crossingsMedian = r(median(baselineCrossings) ?? NaN, 3)
  const mstLengthMedianMm = r(median(baseline.map((b) => b.mstTotalMm)) ?? NaN, 3)
  const baselineEnvelope = {
    seeds: seedList,
    positionsShuffled: placedDes.length,
    crossings: baselineCrossings,
    crossingsBySeed: Object.fromEntries(baseline.map((b) => [String(b.seed), b.crossings])),
    crossingsMedian,
    crossingsMin: baselineCrossings.length ? Math.min(...baselineCrossings) : null,
    crossingsMax: baselineCrossings.length ? Math.max(...baselineCrossings) : null,
    mstLengthMedianMm,
    ratio: crossingsMedian && crossingsMedian > 0 ? r(crossings.count / crossingsMedian, 3) : null,
    unit: 'center→center',
    note: '基线 = 同一批器件的位置集合随机重排（焊盘与旋转随器件一起走；本输入只有中心点，所以等价于打乱中心点）；固定 seed 可复现。',
  }

  // ── 去耦 / 填充 / 密度 ───────────────────────────────────────────────────
  const decoupling = decouplingPairs(netInfo.all, posOf)
  const fill = fillMetrics(board, placed, sizes, boardRect)
  const boardAreaCm2 = board.areaMm2 / 100
  const pins = placed.reduce((s, p) => s + (Number.isFinite(p.pins) ? p.pins : 0), 0)
  const density = {
    partsPerCm2: boardAreaCm2 > 0 ? r(placed.length / boardAreaCm2, 3) : null,
    partsPlaced: placed.length,
    boardAreaCm2: r(boardAreaCm2, 3),
    pins,
    pinsWithKnown: placed.filter((p) => Number.isFinite(p.pins)).length,
    connections: design.connections.length,
  }

  // ── 板框与声明尺寸对账（Gerber 是生产权威；snapshot 只是声明）────────────
  const declared = design.declared || { widthMil: null, heightMil: null }
  const declaredMm = declared.widthMil && declared.heightMil
    ? { widthMm: r(declared.widthMil * MM_PER_MIL, 3), heightMm: r(declared.heightMil * MM_PER_MIL, 3) }
    : null
  const mismatchMm = declaredMm
    ? { width: r(board.widthMm - declaredMm.widthMm, 3), height: r(board.heightMm - declaredMm.heightMm, 3) }
    : null

  const principles = principleCoverage()
  const notChecked = principles
    .filter((p) => p.status === 'not-checked')
    .map((p) => ({ principle: p.n, why: p.why }))

  const netRule = {
    nameRegex: POWER_NAME_RE.source,
    fanoutAtLeast: netInfo.threshold,
    fanoutBasis: `max(8, ceil(0.3 × 器件数 ${design.components.length}))`,
    note: '名字命中电源/地模式，或该网连接点数 ≥ fanoutAtLeast 的网，按 Note 74 口径从「短/不交叉」里排除；被排除的名字全部列在 excludedPlanes。',
  }

  return {
    ...base,
    ok: true,
    inputs: {
      design: { path: relPath(design.path), sha256_12: sha256_12(readFileSync(design.path)), kind: designRes.crossName },
      netlist: designRes.netlist
        ? { path: relPath(designRes.netlist.path), sha256_12: sha256_12(readFileSync(designRes.netlist.path)), role: 'cross-check' }
        : null,
      pnp: { path: relPath(pnpPath), sha256_12: sha256_12(readFileSync(pnpPath)) },
      boardOutline: {
        source: 'Gerber.zip:' + outlineRes.entryName,
        sha256_12: outlineRes.sha256_12,
        widthMm: r(board.widthMm, 3),
        heightMm: r(board.heightMm, 3),
        areaMm2: r(board.areaMm2, 3),
        areaKind: 'bbox',
        declared: declaredMm,
        mismatchMm,
        unitInFile: board.unitInFile,
      },
      sizes: { path: relPath(sizesRes.path), sha256_12: sizesRes.sha256_12, entries: sizes.size, unit: 'mil（碰撞盒，不是焊盘跨距）' },
      crossCheck: {
        designComponents: design.components.length,
        pnpRows: pnpRes.parts.length,
        designMissingFromPnp: missingPositions,
        pnpNotInDesign,
        duplicateDesignators: pnpRes.duplicateDesignators,
        badPnpRows: pnpRes.badRows,
        netlistComponents: designRes.netlist ? designRes.netlist.components.length : null,
      },
    },
    metrics: {
      nets: {
        total: netInfo.all.length,
        signal: netInfo.signal.length,
        analyzableSignal,
        analyzed: netNodes.length,
        excludedPlanes: netInfo.excluded.map((x) => x.net),
        excludedDetail: netInfo.excluded.map((x) => ({ net: x.net, points: x.points, byName: x.byName, byFanout: x.byFanout })),
        droppedNoPosition,
        rule: netRule,
        truncated,
        connectionPoints: design.connections.length,
      },
      mstLengthMm: {
        total: r(actual.total, 3),
        unit: 'center→center',
        byNet: actual.byNet,
        denominator: { netsAnalyzed: actual.byNet.length, componentsOnAnalyzedNets: netNodes.reduce((s, x) => s + x.nodes.length, 0) },
        note: '每网按器件中心连 MST 直线；不是走线长度，也不是 pad→pin。includeEdges=true 时 byNet[].edges 会带上每条边的两端坐标（闸门复核用；默认关闭以保持信封小）。',
      },
      crossings: {
        ...crossings,
        unit: 'count',
        definition: '不同网的 MST 线段在内部**真穿越**的交点对数；端点相接与共线重叠不计入 count（单列 collinearOverlaps）。',
        denominators: { segments: actual.segs.length, netsAnalyzed: actual.byNet.length },
      },
      shuffledBaseline: baselineEnvelope,
      decoupling,
      fill,
      density,
    },
    principles,
    notChecked,
    notes: [
      '短（MST 总长）与不交叉（真交点数）是「这张图有多缠」的代理，不是布线成本：不区分层、不计线宽/禁布区/过孔。',
      '短与不交叉不总同向（Note 74 实测：让布线通道 长度 +11.6% / 交叉 +1.1%；移位寄存器 长度 −3.1% / 交叉 −13.3%），所以两个都要报，不合并成单一分数。',
      '所有距离都是器件中心→器件中心；本输入没有逐引脚坐标，不是 pad→pin。',
      '器件中心口径会把「多引脚连接器 / 多脚 IC」的所有网压到同一个点：同一对中心承载的多条网，其线段完全重合，按共线处理不计入 crossings（单列 collinearOverlaps），所以交叉数会**低估**这类结构；同理 MST 总长会把同一对中心按每网各算一次。',
      'boardAreaMm2 是 GKO 板框的**外接矩形**面积（矩形板时等于板面积）；异形板会偏大，areaKind=bbox 一路带着。',
      'courtyard 用 scripts/relayout.mjs 的 SIZES 碰撞盒近似，未命中器件列在 fill.missingSizes，命中/未命中的分母在 fill.courtyardDenominator；courtyardRatio 的分子只含命中器件，所以是下界（courtyardRatioComplete 明示是否全覆盖）。',
      '这不是电气 / 热 / EMC 结论，也不是「可以下单」—— 可下单的唯一权威是 fabcheck 的退出码。原文边界：Nothing on this page was measured on a bench。',
      'randomised baseline 的 seeds 固定、PRNG 自带（mulberry32）：同一输入两次调用，除 asOf 外 JSON.stringify 必须逐字节一致。',
      'notChecked 只列 6 条未测原则；11 条的总覆盖在 principles（measured 5 条：2/5/7/8/9；not-checked 6 条：1/3/4/6/10/11），两者合起来才是完整交代。',
    ],
  }
}

export default placeAudit

/**
 * 信封 → 退出码，给薄壳（CLI / MCP / 插件）用的一份实现，避免三处各写一遍。
 *
 * **本量具不产生 exit 1**：它输出读数，不做「通过 / 不通过」判定 —— 阈值一旦写进模块，
 * 就会变成一个没人维护的假结论。所以只有两种结局：
 *   0 = 量到了（信封 ok:true）
 *   2 = 没能测（缺输入 / 缺依赖），信封里带稳定 `error.code`
 * 如果将来要加判定标准，必须同时给出「分子 / 分母 / 阈值来源」，并新开一个 op，不要改这里。
 *
 * @param {{ok?: boolean}} env
 * @returns {0|2}
 */
export function exitCodeFor(env) {
  return env && env.ok === true ? 0 : 2
}
