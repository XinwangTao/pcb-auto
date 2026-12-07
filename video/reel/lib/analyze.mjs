/**
 * 板子几何的分析层：把 Gerber 图元 + 飞针测试数据（网络名/焊盘坐标）变成
 * 「每个网络一条条走线」。
 *
 * 核心是**网络归属**：Gerber 里没有网络名（嘉立创不输出 X2 `%TO.N`），
 * 只有 `FlyingProbeTesting.json` 里有 `PIN_NAME / NET_NAME / PIN_X / PIN_Y`。
 * 所以做法是：焊盘当种子 → 把端点重合的走线用并查集连成连通块 → 连通块里只有
 * 一个网络名时才归属，多个网络名说明合错了（记 ambiguous，不猜）。
 *
 * 实测（ESP32S3_Wireless_Mic_V5 / 2026-11-30T09:49 那一次）：
 * 557 条走线、1559 mm，归属 100.0%，ambiguous 0.0%，未归属 0.0%，27 个网络有铜。
 * 之前把铺铜描边也算成走线时是 84.5% ambiguous —— 那个数字留在 README 里当反例。
 *
 * @module pcb-auto/video/reel/lib/analyze
 */

export const MIL = 0.0254

/** 坐标保留 3 位（μm 级），保证跨机跨次逐字节一致。 */
export const r3 = (v) => Math.round(v * 1000) / 1000

const POWER_RE = /^(GND|AGND|PGND|DGND|EARTH|VCC.*|VDD.*|VSS.*|VBUS|VBAT|VIN|V?\+?\d+V\d*|\d+V\d*|AVDD|DVDD|PVDD)$/i

/** 这个网络名算不算电源/地。 */
export function isPowerNet(name) {
  return POWER_RE.test(String(name || '').trim())
}

/** 电源网络的固定点亮顺序权重：数值越大越晚（GND 永远最后）。 */
function powerRank(name) {
  const n = String(name).toUpperCase()
  if (/GND|VSS|EARTH/.test(n)) return 100
  if (/5V|VBUS|VIN|VBAT/.test(n)) return 10
  if (/3V3|3\.3/.test(n)) return 20
  if (/1V8|1\.8/.test(n)) return 30
  if (/1V2|1\.2/.test(n)) return 40
  return 50
}

/** 信号网络的颜色：固定调色板，按点亮顺序取，跨次稳定。 */
const SIGNAL_COLORS = [
  '#5BE3C0', '#71C7FF', '#B49BFF', '#FF9BD2', '#D6FF7A', '#FFC46B',
  '#7DFFB0', '#8EA6FF', '#FFA8A8', '#9BE8FF', '#C8FF8E', '#FFB0F0',
]

const POWER_COLORS = { GND: '#FFB347', '3V3': '#FF6B6B', '5V': '#FFD166' }

/**
 * 读飞针测试 JSON（在 Gerber.zip 里）。这是**唯一的网络名来源**。
 * @returns {{pins: object[], netCount: number}}
 */
export function parseProbe(json) {
  if (!json || !json.pins || !Array.isArray(json.pins.fields) || !Array.isArray(json.pins.rows)) {
    throw new Error('probe: 缺少 pins.fields / pins.rows —— 导出版本可能变了')
  }
  const f = json.pins.fields
  const idx = (name) => f.indexOf(name)
  const iPin = idx('PIN_NAME')
  const iNet = idx('NET_NAME')
  const iX = idx('PIN_X')
  const iY = idx('PIN_Y')
  const iLayer = idx('LAYER')
  const iShape = idx('PAD_SHAPE')
  const iW = idx('PAD_SIZEX')
  const iH = idx('PAD_SIZEY')
  const iHole = idx('HOLE_SIZE')
  if ([iPin, iNet, iX, iY, iLayer].some((i) => i < 0)) {
    throw new Error(`probe: 必需列缺失（${f.join(',')}）`)
  }
  const pins = []
  for (const row of json.pins.rows) {
    const pinName = String(row[iPin] ?? '')
    if (!pinName) continue
    const m = pinName.match(/^(.*)_([^_]+)$/)
    pins.push({
      net: String(row[iNet] ?? '').trim(),
      x: r3(Number(row[iX]) * MIL),
      y: r3(Number(row[iY]) * MIL),
      layerName: String(row[iLayer] ?? '').toUpperCase(),
      w: r3(Number(row[iW] || 0) * MIL),
      h: r3(Number(row[iH] || 0) * MIL),
      hole: r3(Number(row[iHole] || 0) * MIL),
      shape: String(row[iShape] || 'R').toUpperCase().slice(0, 1),
      designator: m ? m[1] : pinName,
      pin: m ? m[2] : '',
    })
  }
  const nets = new Set(pins.map((p) => p.net).filter(Boolean))
  return { pins, netCount: nets.size }
}

/**
 * 解析 RFC4180 CSV（带引号、CRLF、BOM），分隔符自动识别。
 *
 * **不要写死逗号**：这个仓库历史上有两种 PnP.csv —— 2026-11-25 及更早的导出是
 * **制表符**分隔，之后改成逗号分隔。写死逗号的话，所有老 run 都会报「必需列缺失」，
 * 而那个报错看起来像「文件坏了」，实际是分隔符。实测 25/60 个 run 因此被误判。
 *
 * @param {string} text
 * @param {string} [delimiter] 省略时按首行的制表符/逗号数量自动选
 */
function parseCsv(text, delimiter) {
  if (!delimiter) {
    const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || ''
    delimiter = (firstLine.match(/\t/g) || []).length >= (firstLine.match(/,/g) || []).length ? '\t' : ','
  }
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += ch
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      field = ''
      rows.push(row)
      row = []
    } else if (ch === '\r') {
      // CRLF：换行交给 \n 处理
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0].trim() !== ''))
}

/** 解析 PnP.csv（RFC4180，分隔符自动识别）。值形如 `25.4mm`。 */
export function parsePnp(csv) {
  const rows = parseCsv(csv)
  if (!rows.length) throw new Error('pnp: 空文件')
  const head = rows[0].map((s) => s.trim())
  const col = (name) => head.indexOf(name)
  const iDes = col('Designator')
  const iX = col('Mid X')
  const iY = col('Mid Y')
  const iLayer = col('Layer')
  const iRot = col('Rotation')
  const iFp = col('Footprint')
  const iPins = col('Pins')
  if ([iDes, iX, iY, iLayer].some((i) => i < 0)) {
    throw new Error(`pnp: 必需列缺失（${head.join('|')}）`)
  }
  const mm = (s) => {
    const m = String(s ?? '').match(/-?\d+(\.\d+)?/)
    return m ? Number(m[0]) : NaN
  }
  const out = []
  for (const c of rows.slice(1)) {
    const designator = (c[iDes] || '').trim()
    if (!designator) continue
    const x = mm(c[iX])
    const y = mm(c[iY])
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    out.push({
      designator,
      x,
      y,
      side: String(c[iLayer] || 'T').trim().toUpperCase().startsWith('B') ? 'B' : 'T',
      rotation: Number(String(c[iRot] || '0').replace(/[^\d.-]/g, '')) || 0,
      footprint: iFp >= 0 ? (c[iFp] || '').trim() : '',
      pins: iPins >= 0 ? Number(String(c[iPins] || '0').replace(/[^\d]/g, '')) || 0 : 0,
    })
  }
  return out
}
/** 并查集，键是量化后的坐标串。 */
class UnionFind {
  constructor() {
    this.parent = new Map()
  }
  find(a) {
    if (!this.parent.has(a)) this.parent.set(a, a)
    let r = a
    while (this.parent.get(r) !== r) r = this.parent.get(r)
    let c = a
    while (this.parent.get(c) !== r) {
      const next = this.parent.get(c)
      this.parent.set(c, r)
      c = next
    }
    return r
  }
  union(a, b) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(ra, rb)
  }
}
const Q = 0.03 // 端点量化步长（mm）。3× 线宽的 1/10，远小于任何真实网距。
const qkey = (layer, x, y) => `l${layer}:${Math.round(x / Q)}:${Math.round(y / Q)}`

/**
 * 走线归属。
 *
 * 节点是**分层**的：`l<层>:<量化坐标>`。这一点是被一次真实错连逼出来的 ——
 * 顶层和底层的两条走线端点坐标恰好相同（不是过孔，只是走了同一个网格点）时，
 * 不分层就会被并成一个连通块，于是 GND 和 AMP_DIN 被连在一起（实测 8.8% 走线
 * 因此变成 ambiguous）。跨层只允许通过两种节点：过孔、通孔焊盘。
 *
 * @param {object} p
 * @param {{index:number, tracks:object[]}[]} p.layers 每层的走线（来自 Gerber Track 段）
 * @param {object[]} p.pads 焊盘（来自 parseProbe）
 * @param {{x:number,y:number}[]} p.vias 过孔
 * @returns {{traces: object[], metrics: object}}
 */
export function attributeTracks({ layers, pads, vias }) {
  const uf = new UnionFind()

  // 空间索引：焊盘 / 过孔。每个焊盘、每个过孔都有**自己的节点**（不按坐标合并），
  // 这样「哪条走线连到哪个焊盘」是可数的，不是靠坐标碰运气。
  const CELL = 0.3
  const grid = new Map()
  const put = (o, tag, node) => {
    const k = `${Math.floor(o.x / CELL)}:${Math.floor(o.y / CELL)}`
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push({ x: o.x, y: o.y, tag, node, ...o })
  }
  pads.forEach((p, i) => put(p, 'pad', `p${i}`))
  vias.forEach((v, i) => put(v, 'via', `v${i}`))
  const near = (x, y) => {
    const gx = Math.floor(x / CELL)
    const gy = Math.floor(y / CELL)
    const out = []
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const a = grid.get(`${gx + dx}:${gy + dy}`)
        if (a) out.push(...a)
      }
    }
    return out
  }

  const JOIN = 0.05 // 端点落在焊盘中心/过孔中心 ±0.05 mm 内视为相连
  for (const p of pads) uf.find(`p${pads.indexOf(p)}`)
  for (const v of vias) uf.find(`v${vias.indexOf(v)}`)

  let padJoins = 0
  let viaJoins = 0
  /** @type {{net:string|null, layer:number, x1:number,y1:number,x2:number,y2:number,w:number}[]} */
  const tracks = []
  for (const layer of layers) {
    for (const t of layer.tracks) {
      const a = qkey(layer.index, t.x1, t.y1)
      const b = qkey(layer.index, t.x2, t.y2)
      uf.union(a, b)
      for (const pt of [
        { x: t.x1, y: t.y1, k: a },
        { x: t.x2, y: t.y2, k: b },
      ]) {
        for (const o of near(pt.x, pt.y)) {
          if (Math.hypot(pt.x - o.x, pt.y - o.y) > JOIN) continue
          if (o.tag === 'pad') {
            // 焊盘只在本层，或通孔焊盘（有钻孔）时才允许连 —— 否则盲埋孔层会错连
            if (o.hole > 0 || o.layerIndex === layer.index) {
              uf.union(pt.k, o.node)
              padJoins++
            }
          } else {
            uf.union(pt.k, o.node)
            viaJoins++
          }
        }
      }
      tracks.push({ layer: layer.index, x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, w: t.w })
    }
  }

  // 连通块 → 网络集合
  const compNets = new Map()
  pads.forEach((p, i) => {
    if (!p.net) return
    const r = uf.find(`p${i}`)
    if (!compNets.has(r)) compNets.set(r, new Set())
    compNets.get(r).add(p.net)
  })

  let totalLen = 0
  let attributedLen = 0
  let ambiguousLen = 0
  let orphanLen = 0
  let ambiguousCount = 0
  for (const t of tracks) {
    const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1)
    totalLen += len
    const set = compNets.get(uf.find(qkey(t.layer, t.x1, t.y1)))
    if (!set || set.size === 0) {
      orphanLen += len
      t.net = null
    } else if (set.size > 1) {
      ambiguousLen += len
      ambiguousCount++
      t.net = null
    } else {
      attributedLen += len
      t.net = [...set][0]
    }
  }

  const pct = (v) => (totalLen > 0 ? Math.round((v / totalLen) * 1000) / 10 : 0)
  return {
    traces: tracks,
    metrics: {
      trackCount: tracks.length,
      trackLengthMm: r3(totalLen),
      attributedPct: pct(attributedLen),
      ambiguousPct: pct(ambiguousLen),
      orphanPct: pct(orphanLen),
      ambiguousCount,
      padJoins,
      viaJoins,
      layerCount: layers.length,
    },
  }
}

/**
 * 把线段合并成折线。同一 (net, layer, 宽度) 且端点相连的段串成一条链。
 * 输出路径顺序确定（按各自起点字典序），保证两次提取逐字节一致。
 */
export function mergeChains(tracks) {
  const groups = new Map()
  for (const t of tracks) {
    if (!t.net) continue
    const key = `${t.net}|${t.layer}|${Math.round(t.w * 1000)}`
    if (!groups.has(key)) groups.set(key, { net: t.net, layer: t.layer, w: t.w, segs: [] })
    groups.get(key).segs.push(t)
  }

  const chains = []
  for (const g of [...groups.values()].sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.layer - b.layer))) {
    const node = (x, y) => `${Math.round(x * 1000)}:${Math.round(y * 1000)}`
    const adj = new Map()
    g.segs.forEach((s, i) => {
      const a = node(s.x1, s.y1)
      const b = node(s.x2, s.y2)
      if (!adj.has(a)) adj.set(a, [])
      if (!adj.has(b)) adj.set(b, [])
      adj.get(a).push({ other: b, seg: i, from: 'a' })
      adj.get(b).push({ other: a, seg: i, from: 'b' })
    })
    const used = new Set()
    const starts = [...adj.entries()]
      .filter(([, es]) => es.length === 1)
      .map(([k]) => k)
      .sort()
    const allNodes = [...adj.keys()].sort()

    const walk = (startKey) => {
      const pts = []
      let cur = startKey
      let guard = 0
      let prev = null
      while (guard++ < g.segs.length * 2 + 8) {
        const es = (adj.get(cur) || []).filter((e) => !used.has(e.seg))
        if (!es.length) break
        const e = es[0]
        const s = g.segs[e.seg]
        used.add(e.seg)
        const from = e.from === 'a' ? { x: s.x1, y: s.y1 } : { x: s.x2, y: s.y2 }
        const to = e.from === 'a' ? { x: s.x2, y: s.y2 } : { x: s.x1, y: s.y1 }
        if (!pts.length) pts.push(from)
        pts.push(to)
        prev = cur
        cur = e.other
        if (cur === startKey) break
      }
      return pts
    }

    const made = []
    for (const s of starts) {
      if (used.has([...adj.get(s)][0]?.seg)) continue
      const pts = walk(s)
      if (pts.length >= 2) made.push(pts)
    }
    // 剩下的环
    for (const k of allNodes) {
      const es = adj.get(k) || []
      if (es.every((e) => used.has(e.seg)) || !es.length) continue
      const pts = walk(k)
      if (pts.length >= 2) made.push(pts)
    }
    for (const pts of made) {
      const clean = dedupePts(pts)
      if (clean.length < 2) continue
      chains.push({ net: g.net, layer: g.layer, widthMm: r3(g.w), pts: clean.map((p) => [r3(p.x), r3(p.y)]) })
    }
  }
  return chains
}

function dedupePts(pts) {
  const out = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.x - p.x) > 1e-6 || Math.abs(last.y - p.y) > 1e-6) out.push(p)
  }
  return out
}

/**
 * 网络汇总 + 点亮顺序 + 颜色。
 *
 * 顺序的叙事：**先信号、后电源、最后地**（真实布线也是这个次序：铺铜/地最后填）。
 * 信号按长度从长到短，长的先亮，视觉上有「从芯片向外铺开」的势能。
 */
export function buildNets(traces, pads, layerCount) {
  const acc = new Map()
  for (const t of traces) {
    if (!t.net) continue
    if (!acc.has(t.net)) acc.set(t.net, { name: t.net, lengthMm: 0, segments: 0, pads: 0, layers: new Set() })
    const a = acc.get(t.net)
    a.lengthMm += Math.hypot(t.x2 - t.x1, t.y2 - t.y1)
    a.segments++
    a.layers.add(t.layer)
  }
  for (const p of pads) {
    if (!p.net || !acc.has(p.net)) continue
    acc.get(p.net).pads++
  }

  const all = [...acc.values()]
  const signals = all.filter((n) => !isPowerNet(n.name)).sort((a, b) => b.lengthMm - a.lengthMm || (a.name < b.name ? -1 : 1))
  const power = all.filter((n) => isPowerNet(n.name)).sort((a, b) => powerRank(a.name) - powerRank(b.name) || (a.name < b.name ? -1 : 1))

  const ordered = [...signals, ...power]
  let sig = 0
  return ordered.map((n, i) => {
    const netClass = isPowerNet(n.name) ? 'power' : 'signal'
    const color = netClass === 'power' ? POWER_COLORS[n.name] || '#FF8F5E' : SIGNAL_COLORS[sig++ % SIGNAL_COLORS.length]
    return {
      name: n.name,
      order: i,
      class: netClass,
      lengthMm: r3(n.lengthMm),
      segments: n.segments,
      pads: n.pads,
      layers: [...n.layers].sort((a, b) => a - b),
      color,
    }
  })
}

const IC_FP = /QFN|BGA|SOP|SOIC|SOT|LQFP|TQFP|TSSOP|WROOM|WROVER|QFP|DFN|MSOP/i
const PASSIVE_FP = /^[CRD]?[012]\d{3}$/i
const CONN_FP = /P=2\.5|P=2\.54|Connector|TYPE-C|USB|SMD-2P|HDR|Header/i

/**
 * 元件（器件）几何：位置/朝向来自 PnP，包围盒由**该器件自己的焊盘**反推。
 * 不用 PnP 的 Ref X/Y —— 那是器件原点，不是包围盒。
 */
export function buildComponents(pnp, pads) {
  const byDes = new Map()
  for (const p of pads) {
    if (!byDes.has(p.designator)) byDes.set(p.designator, [])
    byDes.get(p.designator).push(p)
  }
  const comps = pnp.map((c) => {
    const ps = byDes.get(c.designator) || []
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of ps) {
      minX = Math.min(minX, p.x - p.w / 2)
      maxX = Math.max(maxX, p.x + p.w / 2)
      minY = Math.min(minY, p.y - p.h / 2)
      maxY = Math.max(maxY, p.y + p.h / 2)
    }
    const has = ps.length > 0 && Number.isFinite(minX)
    const kind = IC_FP.test(c.footprint) || c.pins > 8
      ? 'ic'
      : PASSIVE_FP.test(c.footprint)
        ? 'passive'
        : CONN_FP.test(c.footprint) || c.pins <= 2
          ? 'connector'
          : 'other'
    return {
      designator: c.designator,
      x: r3(c.x),
      y: r3(c.y),
      w: has ? r3(maxX - minX) : 2,
      h: has ? r3(maxY - minY) : 2,
      bx: has ? r3((minX + maxX) / 2) : r3(c.x),
      by: has ? r3((minY + maxY) / 2) : r3(c.y),
      rotation: c.rotation,
      layer: c.side === 'B' ? 1 : 0,
      kind,
      pins: ps.length,
      hero: false,
    }
  })
  // hero：管脚最多的器件；平局取位号字典序最小，保证确定
  const hero = comps.slice().sort((a, b) => b.pins - a.pins || (a.designator < b.designator ? -1 : 1))[0]
  if (hero) hero.hero = true
  return comps
}

/**
 * 时间轴：把「帧」算成数据，渲染器不自己发明时刻。
 *
 * 96 帧的骨架（30fps / 384 帧 = 12.8s）：
 * 板框 0–24 · 铜箔底 24–42 · 网络逐个点亮 42–258 · 翻面 258–288 ·
 * 铺铜 288–306 · 丝印 306–324 · 贴片落位 324–342 · 上电 342–354 · 海报 354–384
 */
export function buildTimeline(nets, { fps = 30, totalFrames = 504 } = {}) {
  const netFrom = 42
  const netTo = 258
  const span = netTo - netFrom
  const weights = nets.map((n) => Math.sqrt(n.lengthMm) + 2)
  const totalW = weights.reduce((a, b) => a + b, 0) || 1
  const MIN = 4
  let frames = weights.map((w) => Math.max(MIN, Math.round((span * w) / totalW)))
  let sum = frames.reduce((a, b) => a + b, 0)
  // 修正到恰好 span
  let i = 0
  while (sum < span) {
    frames[i % frames.length]++
    sum++
    i++
  }
  while (sum > span) {
    if (frames[i % frames.length] > MIN) {
      frames[i % frames.length]--
      sum--
    }
    i++
    if (i > frames.length * 64) break
  }

  const netBeats = []
  let cursor = netFrom
  nets.forEach((n, k) => {
    netBeats.push({ net: n.name, fromFrame: cursor, toFrame: cursor + frames[k] })
    cursor += frames[k]
  })

  // 转台段：354..474 共 120 帧（4 s @30fps），由 Remotion 逐帧贴 EDA 真 3D 渲染图
  // （video/public/reel/3d/turn/f0000..f0119.png，3°/帧，转满 360°）。
  // 之后 474..504 的 poster（30 帧 = 1 s）把最后一帧停住压标题。
  const segments = [
    { id: 'outline', fromFrame: 0, toFrame: 24 },
    { id: 'copper', fromFrame: 24, toFrame: 42 },
    { id: 'nets', fromFrame: netFrom, toFrame: netTo },
    { id: 'flip', fromFrame: 258, toFrame: 288 },
    { id: 'pour', fromFrame: 288, toFrame: 306 },
    { id: 'silk', fromFrame: 306, toFrame: 324 },
    { id: 'parts', fromFrame: 324, toFrame: 342 },
    { id: 'power', fromFrame: 342, toFrame: 354 },
    { id: 'turntable', fromFrame: 354, toFrame: 474, frames: 120, fps: 30, azimuthStep: 3 },
    { id: 'poster', fromFrame: 474, toFrame: totalFrames },
  ]
  return { fps, totalFrames, segments, netBeats }
}
