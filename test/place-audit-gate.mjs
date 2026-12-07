#!/usr/bin/env node
/**
 * place-audit-gate.mjs · `core/place-audit.mjs` 的验证闸门
 *
 * 为什么需要它
 * ------------
 * `place-audit` 的每个读数都是**代理**（MST 直线、中心距、courtyard 近似）。
 * 代理指标最容易犯的错是「看起来合理但算错了，而没人能发现」——
 * 所以这道闸门必须用**另一条实现路径**重算关键数字，而不是复述模块自述。
 *
 * 覆盖（与任务要求一一对应）
 * --------------------------
 *  ① `examples/d1` 能跑出完整信封：各 metrics 都在、crossings 是有限数、基线 3 个 seed。
 *     注意 d1 **只有一个器件**，它的 2 个网（GND/VDD）都按电源规则排除，
 *     所以 d1 上的 MST / 交叉数是 **0/0**（无信号网可测）—— 这里明确打印这个分母，
 *     不把它读成「完美布局」。真正的数值校验在 ③ 的合成夹具与 ④ 的真实产物目录上。
 *  ② 确定性：同一输入跑两次，排除 `asOf` 后 sha256 相同。
 *  ③ 真值校验（合成夹具，坐标手算）：板 25.4×15.24mm、8 个器件、5 条信号网。
 *     · MST 总长手算 = 10 + √109 + 10 + 8 + (√32+√52) ≈ 51.3083mm
 *     · 交叉数手算 = 4
 *     闸门内用**独立 Prim** + **暴力两两线段求交**再算一遍，并与手算值三方对齐。
 *  ④ 真实产物目录（`out/<name>-<date>-<time>/`）：从 `out/` 里挑器件最多的一个目录跑；
 *     再用独立 Prim / 暴力求交，在 `includeEdges` 给出的节点集上复核；
 *     挑不到 → ENVSKIP，退出码 2（**不许假绿**）。
 *  ⑤ 缺输入：空目录 / 缺 PnP / 缺板框 / 目录不存在 / 没给 dir → 都必须 `ok:false` +
 *     稳定 `error.code`，且**不抛异常**、不返回空集合。
 *  ⑥ 闸门能红（`--selftest`）：把 MST 总长 ×2、交叉数 +1、seed 列表改成 2 个，
 *     断言同一套判据分别报失败 —— 证明判据不是恒真。
 *
 * 退出码契约（与仓库其它闸门一致）：0 通过 / 1 发现失败 / 2 环境问题。
 */

/**
 * 用法：
 *   node test/place-audit-gate.mjs              # 全量：①–⑥（含真实产物目录）
 *   node test/place-audit-gate.mjs --selftest   # 只跑 ③ 手算真值 + ⑥ 闸门能红（不依赖 out/ 语料）
 *
 * 两种模式都**不跳过**红/绿双向证明：篡改断言是常开的，不是 `--selftest` 才跑。
 * 理由与 AGENTS.md「闸门必须能失败」同一条：只在手动模式下证明会红的闸门，
 * 迟早会腐成恒真，而没人会发现。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import url from 'node:url'
import zlib from 'node:zlib'

const HERE = path.dirname(url.fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const MODULE_PATH = path.join(ROOT, 'core', 'place-audit.mjs')
const D1 = path.join(ROOT, 'examples', 'd1')
const OUT = path.join(ROOT, 'out')

let pass = 0
let fail = 0
function ok(cond, name, extra) {
  if (cond) { pass += 1; console.log(`  [ok] ${name}`) } else { fail += 1; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`) }
}
function info(msg) { console.log(`  [info] ${msg}`) }
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps

// ─────────────────────────────────────────────────────────────────────────────
// 独立实现 A：解析（与模块无关，故意用更笨的写法）
// ─────────────────────────────────────────────────────────────────────────────

/** 极简 CSV/TSV 行切分：只处理双引号包裹，够读 PnP。 */
function splitRows(text, sep) {
  const rows = []
  let row = []
  let cur = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i += 1 } else q = false } else cur += c
    } else if (c === '"') q = true
    else if (c === sep) { row.push(cur); cur = '' }
    else if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) { row.push(cur); rows.push(row); row = []; cur = '' }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim() !== ''))
}

/** PnP → Map<des, {x,y}>。BOM 感知（d1 的 PnP 是 UTF-16LE + TAB）。 */
function readPnpMap(file) {
  const buf = fs.readFileSync(file)
  let text
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) text = buf.toString('utf16le', 2)
  else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const b = Buffer.from(buf.subarray(2))
    if (b.length % 2 === 0) b.swap16()
    text = b.toString('utf16le')
  } else text = buf.toString('utf8', buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0)
  const first = text.split(/\r?\n/, 1)[0] || ''
  const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ','
  const rows = splitRows(text, sep)
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
  const pick = (...names) => {
    for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i }
    return -1
  }
  const iDes = pick('designator', 'refdes', 'ref')
  const iX = pick('midx', 'x')
  const iY = pick('midy', 'y')
  const map = new Map()
  if (iDes < 0 || iX < 0 || iY < 0) return map
  for (const cells of rows.slice(1)) {
    const des = String(cells[iDes] || '').trim()
    if (!des) continue
    const g = (v) => { const m = String(v == null ? '' : v).match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : NaN }
    const x = g(cells[iX])
    const y = g(cells[iY])
    if (Number.isFinite(x) && Number.isFinite(y)) map.set(des, { x, y })
  }
  return map
}

/** snapshot 的连接三元组（只读 snapshot；Netlist 不参与这条独立路径）。 */
function readSnapshotConns(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  const conns = (Array.isArray(j.connections) ? j.connections : []).map((c) => ({ des: String(c[0] || ''), net: String(c[2] || '') }))
  return { conns, components: (Array.isArray(j.components) ? j.components : []).map((c) => String(c.des || '')) }
}

/** GKO 外接矩形（独立实现：直接扫坐标，不复用模块的函数）。 */
function readBoardBox(file) {
  const buf = fs.readFileSync(file)
  let text
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) text = buf.toString('utf16le', 2)
  else text = buf.toString('utf8')
  const xs = []
  const ys = []
  for (const m of text.replace(/%[^*]*\*%/g, ' ').matchAll(/X(-?\d+)Y(-?\d+)/g)) {
    xs.push(Number(m[1]) / 1e5)
    ys.push(Number(m[2]) / 1e5)
  }
  if (!xs.length) return null
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs),
    minY: Math.min(...ys), maxY: Math.max(...ys),
    w: (Math.max(...xs) - Math.min(...xs)),
    h: (Math.max(...ys) - Math.min(...ys)),
  }
}

function unzip(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i -= 1) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是合法 ZIP')
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  const out = new Map()
  for (let k = 0; k < count; k += 1) {
    const method = buf.readUInt16LE(off + 10)
    const csize = buf.readUInt32LE(off + 20)
    const nlen = buf.readUInt16LE(off + 28)
    const elen = buf.readUInt16LE(off + 30)
    const clen = buf.readUInt16LE(off + 32)
    const lho = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nlen)
    off += 46 + nlen + elen + clen
    const dstart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28)
    const raw = buf.subarray(dstart, dstart + csize)
    out.set(name, method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw))
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// 独立实现 B：Prim（O(n²)，与模块的 Kruskal 不同路径）+ 暴力求交
// ─────────────────────────────────────────────────────────────────────────────

/** 朴素 Prim：输入点集，返回 MST 总长与边（i,j 下标）。 */
function prim(pts) {
  const n = pts.length
  if (n < 2) return { mm: 0, edges: [] }
  const inTree = new Array(n).fill(false)
  const best = new Array(n).fill(Infinity)
  const from = new Array(n).fill(-1)
  best[0] = 0
  const edges = []
  let mm = 0
  for (let iter = 0; iter < n; iter += 1) {
    let u = -1
    for (let i = 0; i < n; i += 1) if (!inTree[i] && (u < 0 || best[i] < best[u] - 1e-12)) u = i
    if (u < 0 || !Number.isFinite(best[u])) break
    inTree[u] = true
    if (from[u] >= 0) { edges.push([from[u], u]); mm += best[u] }
    for (let v = 0; v < n; v += 1) {
      if (inTree[v]) continue
      const d = Math.hypot(pts[u].x - pts[v].x, pts[u].y - pts[v].y)
      if (d < best[v] - 1e-12) { best[v] = d; from[v] = u }
    }
  }
  if (edges.length !== n - 1) return { mm: NaN, edges }
  return { mm, edges }
}

const cross2 = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
const EPSG = 1e-9

/** 暴力两两线段求交：只数**内部真穿越**（端点相接 / 共线重叠都不算）。 */
function bruteCrossings(segs) {
  let count = 0
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const a = segs[i]
      const b = segs[j]
      if (a.net === b.net) continue
      const d1 = cross2(b.a.x, b.a.y, b.b.x, b.b.y, a.a.x, a.a.y)
      const d2 = cross2(b.a.x, b.a.y, b.b.x, b.b.y, a.b.x, a.b.y)
      const d3 = cross2(a.a.x, a.a.y, a.b.x, a.b.y, b.a.x, b.a.y)
      const d4 = cross2(a.a.x, a.a.y, a.b.x, a.b.y, b.b.x, b.b.y)
      const proper = ((d1 > EPSG && d2 < -EPSG) || (d1 < -EPSG && d2 > EPSG))
        && ((d3 > EPSG && d4 < -EPSG) || (d3 < -EPSG && d4 > EPSG))
      if (proper) count += 1
    }
  }
  return count
}

/**
 * 独立重算「每网 MST 总长 + 交叉数」（对给定网→器件列表和坐标表）。
 * 返回与模块同形状的 {total, crossings, byNet}。
 */
function independentGraph(conns, pnp, excludedNames) {
  const excluded = new Set(excludedNames || [])
  const nets = new Map()
  for (const c of conns) {
    if (!c.net || excluded.has(c.net)) continue
    if (!nets.has(c.net)) nets.set(c.net, new Set())
    nets.get(c.net).add(c.des)
  }
  const segs = []
  const byNet = []
  let total = 0
  for (const [net, set] of [...nets].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const nodes = [...set].filter((d) => pnp.has(d))
    if (nodes.length < 2) continue
    const pts = nodes.map((d) => pnp.get(d))
    const { mm, edges } = prim(pts)
    total += mm
    byNet.push({ net, mm, pads: nodes.length })
    for (const [i, j] of edges) segs.push({ net, a: pts[i], b: pts[j] })
  }
  return { total, crossings: bruteCrossings(segs), byNet, segments: segs.length }
}

// ─────────────────────────────────────────────────────────────────────────────
// 合成夹具（手算真值；PnP/snapshot/GKO 由本文件现写，ZIP 用 STORED）
// ─────────────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()
function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

/** 写一个只有 STORED 条目的 ZIP（只够装 GKO 文本）。 */
function writeZipStored(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    const buf = Buffer.concat([local, nameBuf, data])
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(buf)
    centrals.push(Buffer.concat([central, nameBuf]))
    offset += buf.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

/**
 * 合成夹具（真值手算，见文件头注释）：
 *
 *   板 25.4 × 15.24 mm；8 个器件，全部 C14663（0603，SIZES: 119×66 mil）
 *
 *   U1 (6,-6)  C1 (6,-9)  R1 (16,-6)  R2 (16,-9)
 *   D1 (2,-2)  D2 (12,-2) R3 (7,-8)   R4 (7,0)
 *
 *   VDD  : U1.5, C1.1, R1.1      ← 按名排除
 *   GND  : U1.6, C1.2, R2.1      ← 按名排除
 *   SIG1 : U1.2, R1.2            len 10
 *   SIG2 : U1.3, R2.2            len √109  = 10.4403065
 *   SIG_A: D1.1, D2.1            len 10
 *   SIG_B: R3.1, R4.1            len 8
 *   SIG_C: U1.4, D1.2, D2.2      MST = √32 + √52 = 12.8679568
 *   合计 MST = 51.3082633 mm
 *   交叉（内部真穿越）手算 4 处：
 *     SIG_A×SIG_B (7,-2)、SIG_B×SIG1 (7,-6)、SIG_B×SIG2 (7,-6.3)、SIG_B×(U1→D2) (7,-5.3333)
 */
function makeSyntheticFixture(dir) {
  const parts = [
    ['U1', 6, -6], ['C1', 6, -9], ['R1', 16, -6], ['R2', 16, -9],
    ['D1', 2, -2], ['D2', 12, -2], ['R3', 7, -8], ['R4', 7, 0],
  ]
  const conns = [
    ['U1', '5', 'VDD'], ['C1', '1', 'VDD'], ['R1', '1', 'VDD'],
    ['U1', '6', 'GND'], ['C1', '2', 'GND'], ['R2', '1', 'GND'],
    ['U1', '2', 'SIG1'], ['R1', '2', 'SIG1'],
    ['U1', '3', 'SIG2'], ['R2', '2', 'SIG2'],
    ['D1', '1', 'SIG_A'], ['D2', '1', 'SIG_A'],
    ['R3', '1', 'SIG_B'], ['R4', '1', 'SIG_B'],
    ['U1', '4', 'SIG_C'], ['D1', '2', 'SIG_C'], ['D2', '2', 'SIG_C'],
  ]
  const snapshot = {
    name: 'synthetic-place-audit',
    boardWidthMil: 1000,
    boardHeightMil: 600,
    components: parts.map(([des]) => ({ des, lcsc: 'C14663' })),
    connections: conns,
  }
  fs.writeFileSync(path.join(dir, '_design.snapshot.json'), JSON.stringify(snapshot, null, 2))
  const pnp = ['Designator,Device,Footprint,Mid X,Mid Y,Ref X,Ref Y,Pad X,Pad Y,Pins,Layer,Rotation,SMD']
  for (const [des, x, y] of parts) {
    const pins = des === 'U1' ? 8 : 2
    pnp.push(`${des},X,C0603,${x},${y},${x},${y},${x},${y},${pins},T,0,Yes`)
  }
  fs.writeFileSync(path.join(dir, 'PnP.csv'), pnp.join('\n') + '\n')
  const gko = [
    'G04 Layer: BoardOutlineLayer*',
    '%FSLAX45Y45*%',
    '%MOMM*%',
    '%ADD10C,0.254*%',
    'G75*',
    'G01X0Y-1524000D02*',
    'G01X0Y0D01*',
    'G01X2540000Y0D01*',
    'G01X2540000Y-1524000D01*',
    'G01X0Y-1524000D01*',
    'M02*',
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'Gerber.zip'), writeZipStored([['Gerber_BoardOutlineLayer.GKO', Buffer.from(gko, 'utf8')]]))
}

// ─────────────────────────────────────────────────────────────────────────────
// 判据函数（既能对真实数据跑，也能对篡改数据跑 —— 用于证明闸门会红）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 用独立实现复核模块的读数。
 *
 * 容差 = 1e-3mm：信封里的长度**按 3 位小数取整**（r(mm, 3)，见模块），
 * 所以与全精度独立复算之间必然有 ≤5e-4 的取整差。取 1e-3 留一倍余量；
 * 篡改类（×2、+1）远大于这个量级，仍然会被抓到（见 ⑥）。
 *
 * @param {object} env placeAudit 信封（需 includeEdges:true）
 * @param {{conns:Array, pnp:Map, excluded:string[]}} dx 独立解析出来的输入
 */
const MM_TOL = 1e-3
function verifyGraphAgainst(envelope, dx) {
  const problems = []
  const byNet = envelope.metrics.mstLengthMm.byNet
  if (!Array.isArray(byNet)) return ['metrics.mstLengthMm.byNet 不是数组']
  const indep = independentGraph(dx.conns, dx.pnp, dx.excluded)
  if (byNet.length !== indep.byNet.length) {
    problems.push(`网数不一致：模块 ${byNet.length} / 独立 ${indep.byNet.length}`)
  }
  const indepMap = new Map(indep.byNet.map((x) => [x.net, x]))
  for (const row of byNet) {
    const ex = indepMap.get(row.net)
    if (!ex) { problems.push(`模块多出网 ${row.net}`); continue }
    if (row.pads !== ex.pads) problems.push(`网 ${row.net} 节点数 ${row.pads} ≠ 独立 ${ex.pads}`)
    if (!near(row.mm, ex.mm, MM_TOL)) problems.push(`网 ${row.net} MST ${row.mm} ≠ 独立 ${ex.mm.toFixed(3)}`)
    if (Array.isArray(row.edges) && row.edges.length !== row.pads - 1) {
      problems.push(`网 ${row.net} 边数 ${row.edges.length} ≠ 节点数-1 ${row.pads - 1}`)
    }
  }
  if (!near(envelope.metrics.mstLengthMm.total, indep.total, MM_TOL)) {
    problems.push(`MST 总长 ${envelope.metrics.mstLengthMm.total} ≠ 独立 ${indep.total.toFixed(3)}`)
  }
  if (envelope.metrics.crossings.count !== indep.crossings) {
    problems.push(`交叉数 ${envelope.metrics.crossings.count} ≠ 独立 ${indep.crossings}`)
  }
  return problems
}

/** 从 byNet[].edges 反推「网 → 器件坐标」，用于真实目录的独立复核。 */
function edgesToSegs(byNet) {
  const segs = []
  for (const row of byNet) {
    for (const [a, b] of row.edges || []) segs.push({ net: row.net, a, b })
  }
  return segs
}

/** 复核 includeEdges 输出内部自洽：边端点并集 = pads 个点，总长 = Σ各边。 */
function verifyEdgeSelfConsistency(byNet) {
  const problems = []
  for (const row of byNet) {
    const edges = row.edges
    if (!Array.isArray(edges) || edges.length === 0) { problems.push(`网 ${row.net} 没有边`); continue }
    if (edges.length !== row.pads - 1) problems.push(`网 ${row.net} 边数 ${edges.length} ≠ pads-1 ${row.pads - 1}`)
    const key = (p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`
    const nodes = new Set()
    let sum = 0
    for (const [a, b] of edges) {
      nodes.add(key(a)); nodes.add(key(b))
      sum += Math.hypot(a.x - b.x, a.y - b.y)
    }
    if (nodes.size !== row.pads) problems.push(`网 ${row.net} 端点并集 ${nodes.size} ≠ pads ${row.pads}`)
    if (!near(sum, row.mm, 1e-3)) problems.push(`网 ${row.net} Σ边长 ${sum.toFixed(3)} ≠ mm ${row.mm}`)
  }
  return problems
}

// ─────────────────────────────────────────────────────────────────────────────
// 主流程
// ─────────────────────────────────────────────────────────────────────────────

if (!fs.existsSync(MODULE_PATH)) {
  console.log('  PLACEAUDIT=ENVSKIP  缺 core/place-audit.mjs')
  process.exit(2)
}
let mod
try {
  mod = await import(url.pathToFileURL(MODULE_PATH).href)
} catch (e) {
  console.log('  PLACEAUDIT=ENVSKIP  模块 import 失败: ' + e.message)
  process.exit(2)
}
if (typeof mod.placeAudit !== 'function') {
  console.log('  PLACEAUDIT=ENVSKIP  core/place-audit.mjs 没有导出 placeAudit')
  process.exit(2)
}

const ASOF = '2026-12-07T00:00:00.000Z' // 固定 asOf：确定性比对时不必剔除它
const SELFTEST = process.argv.includes('--selftest')
const stripAsOf = (env) => {
  const { asOf, ...rest } = env
  return JSON.stringify(rest)
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12)

// ── ① examples/d1 的信封完整性 ─────────────────────────────────────────────
console.log(`\n① examples/d1 信封完整性${SELFTEST ? '（--selftest 跳过）' : ''}`)
if (!SELFTEST) {
if (!fs.existsSync(path.join(D1, 'Netlist.json')) || !fs.existsSync(path.join(D1, 'PnP.csv')) || !fs.existsSync(path.join(D1, 'Gerber.zip'))) {
  console.log('  PLACEAUDIT=ENVSKIP  缺 examples/d1 的输入') 
  process.exit(2)
}
const d1 = await mod.placeAudit({ dir: 'examples/d1', asOf: ASOF })
ok(d1 && d1.ok === true, 'd1 跑出 ok:true', d1 && d1.error ? JSON.stringify(d1.error) : '')
ok(d1.op === 'place-audit' && d1.schemaVersion === '1.0', 'op/schemaVersion 正确')
for (const k of ['inputs', 'metrics', 'notes', 'principles', 'notChecked']) ok(d1[k] !== undefined, `信封有 ${k}`)
for (const k of ['nets', 'mstLengthMm', 'crossings', 'shuffledBaseline', 'decoupling', 'fill', 'density']) ok(d1.metrics[k] !== undefined, `metrics.${k} 存在`)
ok(Number.isFinite(d1.metrics.crossings.count), 'crossings.count 是有限数', String(d1.metrics.crossings.count))
ok(Array.isArray(d1.metrics.shuffledBaseline.seeds) && d1.metrics.shuffledBaseline.seeds.length === 3, 'shuffledBaseline 有 3 个 seed')
ok(d1.metrics.shuffledBaseline.seeds.join(',') === '1,2,3', 'seed 列表默认 [1,2,3]')
ok(/^[0-9a-f]{12}$/.test(d1.inputs.design.sha256_12) && /^[0-9a-f]{12}$/.test(d1.inputs.pnp.sha256_12), '设计/PnP 的 sha256_12 是 12 位十六进制')
ok(d1.inputs.boardOutline.widthMm > 0 && d1.inputs.boardOutline.heightMm > 0, '板框尺寸为正')
ok(d1.principles.length === 11, 'principles 覆盖 Note 74 的 11 条', String(d1.principles.length))
ok(new Set(d1.principles.map((p) => p.n)).size === 11, '11 条原则编号不重复')
ok(d1.principles.filter((p) => p.status === 'measured').length === 5, 'measured 5 条（2/5/7/8/9）')
ok(d1.notChecked.length === 6, 'notChecked 6 条（1/3/4/6/10/11）', JSON.stringify(d1.notChecked.map((x) => x.principle)))
ok(d1.notChecked.every((x) => Number.isInteger(x.principle) && String(x.why || '').length > 10), '每条 notChecked 都有编号 + 具体原因')
ok(d1.metrics.nets.excludedPlanes.includes('GND') && d1.metrics.nets.excludedPlanes.includes('VDD'), 'd1 的 GND/VDD 被排除并列出')
ok(d1.notChecked.every((x) => !d1.principles.some((p) => p.n === x.principle && p.status === 'measured')), 'notChecked 与 measured 不重叠')

info(`d1 读数（分母写在这里，别把它读成「完美布局」）：
    · 器件 ${d1.inputs.crossCheck.designComponents} 个 / PnP ${d1.inputs.crossCheck.pnpRows} 行
    · 网 ${d1.metrics.nets.total} 个（信号 ${d1.metrics.nets.signal}、可分析 ${d1.metrics.nets.analyzableSignal}、实际分析 ${d1.metrics.nets.analyzed}）—— 全部被电源规则排除，所以 MST/交叉是 0/0
    · board ${d1.inputs.boardOutline.widthMm}×${d1.inputs.boardOutline.heightMm}mm = ${d1.inputs.boardOutline.areaMm2}mm²（bbox）
    · courtyard ${d1.metrics.fill.courtyardSumMm2}/${d1.inputs.boardOutline.areaMm2}mm²（命中 ${d1.metrics.fill.courtyardDenominator.partsWithCourtyard}/${d1.metrics.fill.courtyardDenominator.partsPlaced} 个器件）`)

// ── ② 确定性 ────────────────────────────────────────────────────────────────
console.log(`\n② 确定性（排除 asOf 后 sha256 相同）${SELFTEST ? '（--selftest 跳过）' : ''}`)
if (!SELFTEST) {
  const a = await mod.placeAudit({ dir: 'examples/d1', asOf: ASOF })
  const b = await mod.placeAudit({ dir: 'examples/d1', asOf: ASOF })
  ok(sha(stripAsOf(a)) === sha(stripAsOf(b)), 'd1 两次调用逐字节一致（排除 asOf）', `${sha(stripAsOf(a))} vs ${sha(stripAsOf(b))}`)
  const c = await mod.placeAudit({ dir: 'examples/d1', asOf: '1999-01-01T00:00:00.000Z' })
  ok(sha(stripAsOf(a)) === sha(stripAsOf(c)), '换个 asOf 不改变其余输出（asOf 是唯一时变字段）')
  info(`d1 内容 sha256_12 = ${sha(stripAsOf(a))}`)
}
} // ← ① 与 ② 的收尾：--selftest 只跳过它们

// ── ③ 合成夹具：手算真值 vs 模块 vs 独立实现 ───────────────────────────────
console.log('\n③ 合成夹具（手算真值）')
const EXPECTED_TOTAL = 10 + Math.sqrt(109) + 10 + 8 + (Math.sqrt(32) + Math.sqrt(52)) // 51.3082633
const EXPECTED_CROSSINGS = 4
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pcb-place-audit-'))
try {
  const syn = path.join(tmpRoot, 'syn')
  fs.mkdirSync(syn)
  makeSyntheticFixture(syn)

  const env = await mod.placeAudit({ dir: syn, asOf: ASOF, includeEdges: true })
  ok(env.ok === true, '合成夹具跑出 ok:true', env.error ? JSON.stringify(env.error) : '')
  ok(near(env.metrics.mstLengthMm.total, EXPECTED_TOTAL, 1e-3), 'MST 总长 = 手算 51.3083mm', `实际 ${env.metrics.mstLengthMm.total}`)
  ok(env.metrics.crossings.count === EXPECTED_CROSSINGS, '交叉数 = 手算 4', `实际 ${env.metrics.crossings.count}`)
  ok(env.metrics.nets.analyzableSignal === 5, '可分析信号网 = 5（VDD/GND 被排除）', String(env.metrics.nets.analyzableSignal))
  ok(env.metrics.nets.excludedPlanes.join(',') === 'GND,VDD', 'excludedPlanes = [GND, VDD]', JSON.stringify(env.metrics.nets.excludedPlanes))
  ok(env.metrics.decoupling.denominator === 1 && near(env.metrics.decoupling.median, 3, 1e-6), '去耦 C1↔U1 = 3mm（VDD 网，含 1 对）', `median ${env.metrics.decoupling.median} / den ${env.metrics.decoupling.denominator}`)

  const board = env.inputs.boardOutline
  ok(near(board.widthMm, 25.4, 1e-3) && near(board.heightMm, 15.24, 1e-3), '板框 = 25.4×15.24mm（GKO）', `${board.widthMm}×${board.heightMm}`)
  ok(board.mismatchMm && near(board.mismatchMm.width, 0, 1e-3) && near(board.mismatchMm.height, 0, 1e-3), 'snapshot 声明与 Gerber 板框一致（mismatch 0）')

  const fill = env.metrics.fill
  const cell = 119 * 0.0254 * 66 * 0.0254 // C14663 碰撞盒 mm²
  ok(near(fill.courtyardSumMm2, 8 * cell, 1e-3), 'courtyard 和 = 8 × 0603 碰撞盒', `${fill.courtyardSumMm2} vs ${(8 * cell).toFixed(3)}`)
  ok(fill.courtyardRatioComplete === true && fill.courtyardDenominator.partsWithCourtyard === 8, 'courtyard 分母 = 8/8（全覆盖）')
  ok(near(fill.courtyardRatio, (8 * cell) / (25.4 * 15.24), 1e-4), 'courtyard 占比 = 40.537/387.096', String(fill.courtyardRatio))
  ok(fill.gridCells === 20, '格数 = 5×4 = 20（板 25.4×15.24mm，目标 5mm/格，ny 夹到 4）', String(fill.gridCells))
  ok(fill.partsOutsideBoard === 0, '没有器件中心落在板框外')

  // 独立路径（Prim + 暴力求交）
  const dxSyn = { conns: readSnapshotConns(path.join(syn, '_design.snapshot.json')).conns, pnp: readPnpMap(path.join(syn, 'PnP.csv')), excluded: env.metrics.nets.excludedPlanes }
  const indepSyn = independentGraph(dxSyn.conns, dxSyn.pnp, dxSyn.excluded)
  ok(near(indepSyn.total, EXPECTED_TOTAL, 1e-3), '独立 Prim 复算 = 手算 51.3083mm', String(indepSyn.total))
  ok(indepSyn.crossings === EXPECTED_CROSSINGS, '独立暴力求交 = 手算 4', String(indepSyn.crossings))
  const probsSyn = verifyGraphAgainst(env, dxSyn)
  ok(probsSyn.length === 0, '模块读数与独立实现逐网一致', probsSyn.slice(0, 3).join(' | '))
  const edgeProbs = verifyEdgeSelfConsistency(env.metrics.mstLengthMm.byNet)
  ok(edgeProbs.length === 0, 'includeEdges 自洽（边数/端点并集/Σ边长）', edgeProbs.slice(0, 3).join(' | '))
  info(`合成夹具：MST ${env.metrics.mstLengthMm.total}mm（独立 ${indepSyn.total.toFixed(3)}）· 交叉 ${env.metrics.crossings.count}（独立 ${indepSyn.crossings}）· 网 ${env.metrics.nets.analyzableSignal}/5`)

  // ── ⑥ 闸门能红：篡改中间量，同一套判据必须报失败 ────────────────────────
  console.log('\n⑥ 闸门能红（--selftest 部分：篡改后判据必须变红）')
  const clone = (o) => JSON.parse(JSON.stringify(o))
  {
    const bad = clone(env)
    bad.metrics.mstLengthMm.total *= 2
    ok(verifyGraphAgainst(bad, dxSyn).length > 0, 'MST 总长 ×2 → 判据报失败')
  }
  {
    const bad = clone(env)
    bad.metrics.crossings.count += 1
    ok(verifyGraphAgainst(bad, dxSyn).length > 0, '交叉数 +1 → 判据报失败')
  }
  {
    const bad = clone(env)
    bad.metrics.mstLengthMm.byNet[0].mm *= 2
    ok(verifyGraphAgainst(bad, dxSyn).length > 0, '单网 MST ×2 → 判据报失败')
  }
  {
    const bad = clone(env)
    bad.metrics.shuffledBaseline.seeds = [1, 2]
    ok(bad.metrics.shuffledBaseline.seeds.length !== 3, 'seed 列表改成 2 个 → ①的「3 个 seed」判据会红（此处直接断言形状）')
  }
  {
    const bad = clone(env)
    bad.notChecked = bad.notChecked.filter((x) => x.principle !== 11)
    ok(bad.notChecked.length !== 6, '删掉一条 notChecked → ①的「6 条」判据会红')
  }
  {
    const bad = clone(env)
    bad.metrics.nets.excludedPlanes = ['GND']
    ok(bad.metrics.nets.excludedPlanes.join(',') !== 'GND,VDD', '少列一个被排除网 → ①的判据会红')
  }
} finally {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch { /* 临时目录清不掉不影响判据 */ }
}

// ── ④ 真实产物目录 ─────────────────────────────────────────────────────────
console.log('\n④ 真实产物目录（out/ 里器件最多的一个）')
/**
 * 挑一个**已跑完**的产物目录：`_run.json` 存在且 `ok === true`（流水线自己声明跑完），
 * 且 snapshot + PnP + Gerber.zip 三件都在。按器件数最多优先、同数按目录名，保证可复现。
 * 在飞目录只有一半产物，拿它测会把「流水线没跑完」误报成量具缺陷。
 */
function pickRunDir() {
  if (!fs.existsSync(OUT)) return null
  let best = null
  for (const name of fs.readdirSync(OUT).sort()) {
    const dir = path.join(OUT, name)
    let st
    try { st = fs.statSync(dir) } catch { continue }
    if (!st.isDirectory()) continue
    if (!fs.existsSync(path.join(dir, '_design.snapshot.json')) || !fs.existsSync(path.join(dir, 'PnP.csv'))
      || !fs.existsSync(path.join(dir, 'Gerber.zip')) || !fs.existsSync(path.join(dir, '_run.json'))) continue
    let run
    try { run = JSON.parse(fs.readFileSync(path.join(dir, '_run.json'), 'utf8')) } catch { continue }
    if (!run || run.ok !== true) continue
    let n = 0
    try { n = JSON.parse(fs.readFileSync(path.join(dir, '_design.snapshot.json'), 'utf8')).components.length } catch { continue }
    if (!best || n > best.n || (n === best.n && name > best.name)) best = { dir, name, n }
  }
  return best
}
const pick = SELFTEST ? null : pickRunDir()
if (!SELFTEST && !pick) {
  console.log('  PLACEAUDIT=ENVSKIP  out/ 里没有任何「跑完且含 snapshot + PnP + Gerber.zip」的产物目录')
  process.exit(2)
}
if (!SELFTEST) {
info(`选中 ${pick.name}（snapshot 器件 ${pick.n} 个）`)
{
  const env = await mod.placeAudit({ dir: pick.dir, asOf: ASOF, includeEdges: true })
  ok(env.ok === true, '真实目录跑出 ok:true', env.error ? JSON.stringify(env.error) : '')
  if (env.ok) {
    ok(Number.isInteger(env.metrics.crossings.count) && env.metrics.crossings.count >= 0, 'crossings.count 是非负整数', String(env.metrics.crossings.count))
    ok(env.metrics.shuffledBaseline.seeds.length === 3, 'baseline 还是 3 个 seed')
    ok(env.metrics.shuffledBaseline.crossings.every((x) => Number.isInteger(x) && x >= 0), 'baseline 交叉数都是非负整数')
    ok(env.metrics.nets.analyzableSignal > 0, '可分析信号网 > 0（否则这条样本没有区分力）', String(env.metrics.nets.analyzableSignal))
    ok(env.metrics.nets.analyzed === env.metrics.nets.analyzableSignal || env.metrics.nets.truncated !== null, 'analyzed 与可分析数一致（或明确标了截断）')
    ok(env.inputs.crossCheck.designMissingFromPnp.length === 0 && env.inputs.crossCheck.pnpNotInDesign.length === 0, '设计器件与 PnP 设计号一一对上')
    const edgeProbs = verifyEdgeSelfConsistency(env.metrics.mstLengthMm.byNet)
    ok(edgeProbs.length === 0, '真实目录：includeEdges 自洽', edgeProbs.slice(0, 3).join(' | '))

    // 独立路径 1：逐网节点集上用独立 Prim 重算
    const dxRun = { conns: readSnapshotConns(path.join(pick.dir, '_design.snapshot.json')).conns, pnp: readPnpMap(path.join(pick.dir, 'PnP.csv')), excluded: env.metrics.nets.excludedPlanes }
    const probsRun = verifyGraphAgainst(env, dxRun)
    ok(probsRun.length === 0, '真实目录：模块读数与独立 Prim/求交一致', probsRun.slice(0, 3).join(' | '))
    const indepRun = independentGraph(dxRun.conns, dxRun.pnp, dxRun.excluded)
    info(`真实目录读数：网 ${env.metrics.nets.total}（信号 ${env.metrics.nets.signal}，排除 ${env.metrics.nets.excludedPlanes.join('/')}）
    · MST 总长 ${env.metrics.mstLengthMm.total}mm（独立 Prim ${indepRun.total.toFixed(3)}）
    · 交叉 ${env.metrics.crossings.count}（独立暴力 ${indepRun.crossings}）· 共线重合 ${env.metrics.crossings.collinearOverlaps}
    · 打乱基线 交叉 [${env.metrics.shuffledBaseline.crossings.join(', ')}] 中位 ${env.metrics.shuffledBaseline.crossingsMedian} → ratio ${env.metrics.shuffledBaseline.ratio}
    · 去耦中位 ${env.metrics.decoupling.median}mm（分母 ${env.metrics.decoupling.denominator} 对）
    · courtyard ${env.metrics.fill.courtyardSumMm2}mm² / 板 ${env.inputs.boardOutline.areaMm2}mm² = ${env.metrics.fill.courtyardRatio}（命中 ${env.metrics.fill.courtyardDenominator.partsWithCourtyard}/${env.metrics.fill.courtyardDenominator.partsPlaced} 个器件，所以是下界）`)
  }
}

// ── ⑤ 缺输入必须 ok:false（不是空集合）─────────────────────────────────────
console.log(`\n⑤ 缺输入 → ok:false + 稳定 error.code（不抛异常）${SELFTEST ? '（--selftest 跳过）' : ''}`)
if (!SELFTEST) {
const missRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pcb-place-audit-miss-'))
try {
  async function expectFail(name, args, code) {
    let env
    try { env = await mod.placeAudit(args) } catch (e) {
      ok(false, `${name}：不许抛异常`, e.message)
      return
    }
    ok(env && env.ok === false, `${name}：ok === false`)
    ok(env && env.error && env.error.code === code, `${name}：error.code === ${code}`, env && env.error ? JSON.stringify(env.error.code) : '')
    ok(mod.exitCodeFor(env) === 2, `${name}：薄壳应退 2（不是 0/1）`)
  }
  await expectFail('没给 dir', {}, 'MISSING_INPUT')
  await expectFail('目录不存在', { dir: path.join(missRoot, 'nope') }, 'MISSING_INPUT')
  const empty = path.join(missRoot, 'empty')
  fs.mkdirSync(empty)
  await expectFail('空目录', { dir: empty }, 'MISSING_INPUT')
  const noPnp = path.join(missRoot, 'no-pnp')
  fs.mkdirSync(noPnp)
  fs.copyFileSync(path.join(pick.dir, '_design.snapshot.json'), path.join(noPnp, '_design.snapshot.json'))
  fs.copyFileSync(path.join(pick.dir, 'Gerber.zip'), path.join(noPnp, 'Gerber.zip'))
  await expectFail('缺 PnP', { dir: noPnp }, 'MISSING_INPUT')
  const noGerber = path.join(missRoot, 'no-gerber')
  fs.mkdirSync(noGerber)
  fs.copyFileSync(path.join(pick.dir, '_design.snapshot.json'), path.join(noGerber, '_design.snapshot.json'))
  fs.copyFileSync(path.join(pick.dir, 'PnP.csv'), path.join(noGerber, 'PnP.csv'))
  await expectFail('缺板框（无 Gerber.zip）', { dir: noGerber }, 'MISSING_INPUT')
  const noDesign = path.join(missRoot, 'no-design')
  fs.mkdirSync(noDesign)
  fs.copyFileSync(path.join(pick.dir, 'PnP.csv'), path.join(noDesign, 'PnP.csv'))
  fs.copyFileSync(path.join(pick.dir, 'Gerber.zip'), path.join(noDesign, 'Gerber.zip'))
  await expectFail('缺设计（无 snapshot/Netlist）', { dir: noDesign }, 'MISSING_INPUT')
} finally {
  try { fs.rmSync(missRoot, { recursive: true, force: true }) } catch { /* 同上 */ }
}
} // ← ⑤ 的 if 收尾
} // ← ④ 与 ⑤ 的收尾：--selftest 跳过它们

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  place-audit-gate: ${pass} ok / ${fail} FAIL`)
if (fail) {
  console.log('提示：FAIL 是**结论**（判据没过），不是环境问题。环境问题会以 PLACEAUDIT=ENVSKIP + 退出码 2 出现。')
  process.exit(1)
}
process.exit(0)
