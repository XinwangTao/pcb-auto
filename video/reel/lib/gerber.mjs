/**
 * Gerber 解析器（RS-274X 子集）—— 只认 EasyEDA Pro / 嘉立创 EDA 导出实际会用到的那部分。
 *
 * 为什么需要它：silk-reel 能这么做，是因为 `.kicad_pcb` 里每条走线自带网络名；
 * PCB Auto 的产物里没有板文件，只有 Gerber。嘉立创的 Gerber 把对象**按段**排布并
 * 打了 `G04 <Section> Start/End` 标记 —— 这个标记是关键：没有它，铺铜填充的边界描边
 * 会和真实走线混在一起，归属算法会把整块板连成一个网络（实测 84.5% 的走线变成
 * 「多网络连通块」，等于没归属）。有了它，实测 557 条走线归属率 100%。
 *
 * 不认的东西（明确写出来，避免以后误以为支持）：
 * - 未加 `%AM...%` 宏定义的复杂 macro（只按顶点包围盒近似）
 * - 步进重复 `G04` 之外的 SR 块
 * - 单位英寸（只认 %MOMM%）—— 遇到 %MOIN% 直接抛
 *
 * @module pcb-auto/video/reel/lib/gerber
 */

/** 一条描边（D01）。`w` 是光圈直径/短边，用于还原走线宽度。 */
/** 一个闪光（D03）。`shape` 为 C/R/O/P/MACRO，macros 用包围盒 w/h 近似。 */
/** 一个填充区域（G36…G37）。`pts` 是闭合轮廓。 */

const NUM = (s) => Number(s)

/** 把 `FSLAX45Y45` 的 4.5 定点数转毫米。 */
function fixed(v, dec) {
  return NUM(v) / Math.pow(10, dec)
}

/** 解析 `%AM<name>*` 之后直到 `%` 结束的宏定义，返回顶点包围盒（mm）。 */
function parseMacro(header, body) {
  // body 行的格式：`4,1,8,X1,Y1,X2,Y2,...,0` —— 4 = outline primitive，
  // 第二个 1 = exposure，第三个 8 = 顶点数，之后是顶点对。
  const verts = []
  for (const line of body) {
    const parts = line.split(',')
    if (parts.length < 5) continue
    if (NUM(parts[0]) !== 4) continue
    const n = NUM(parts[2])
    if (!Number.isFinite(n) || n < 3) continue
    for (let i = 0; i < n; i++) {
      const x = NUM(parts[3 + i * 2])
      const y = NUM(parts[4 + i * 2])
      if (Number.isFinite(x) && Number.isFinite(y)) verts.push([x, y])
    }
  }
  if (!verts.length) return { w: 0, h: 0 }
  const xs = verts.map((v) => v[0])
  const ys = verts.map((v) => v[1])
  return {
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
    cx: (Math.max(...xs) + Math.min(...xs)) / 2,
    cy: (Math.max(...ys) + Math.min(...ys)) / 2,
  }
}

/**
 * 解析一份 Gerber。返回按**段**归类后的对象：
 * `{ sections: {Copper, Pad, Via, Track, Text, ...}, bounds }`，每段是
 * `{ draws: [], flashes: [], regions: [] }`。
 *
 * 段名来自 `G04 <Name> Start*` / `G04 <Name> End*`；没有段的文件（例如 GKO 板框）
 * 归到 `'_'`。
 */
export function parseGerber(text, fileName = '') {
  const lines = text.split(/\r?\n/)
  const fmt = { xd: 5, yd: 5 }
  let unit = 'mm'
  const apertures = new Map()
  const macros = new Map()

  const sections = new Map()
  /** @param {string} name */
  const section = (name) => {
    if (!sections.has(name)) sections.set(name, { draws: [], flashes: [], regions: [] })
    return sections.get(name)
  }
  let current = '_'

  let cur = null
  let interp = 1
  let aperture = null
  let regionPts = null
  let macroName = null
  let macroBody = []
  let seenAnyDraw = false

  const finishMacro = () => {
    if (macroName) macros.set(macroName, parseMacro(macroName, macroBody))
    macroName = null
    macroBody = []
  }

  for (let raw of lines) {
    const line = raw.trim()
    if (!line) continue

    if (line.startsWith('G04')) {
      // 段标记：`G04 Copper Start*` / `G04 Track End*`
      const m = line.match(/^G04\s+([A-Za-z][A-Za-z0-9_]*)\s+(Start|End)\s*\*?$/)
      if (m) {
        current = m[2] === 'Start' ? m[1] : '_'
        regionPts = null
      }
      continue
    }

    if (line.startsWith('%')) {
      // 单行参数块；可能是 AM 宏的开头（嘉立创把整个宏压在一行里）
      if (line.startsWith('%AM')) {
        finishMacro()
        const inner = line.replace(/^%AM/, '')
        const star = inner.indexOf('*')
        if (star < 0) continue
        macroName = inner.slice(0, star).trim()
        macroBody = []
        let rest = inner.slice(star + 1)
        const endsHere = rest.endsWith('%')
        rest = rest.replace(/%$/, '')
        if (rest) macroBody.push(rest)
        if (endsHere) finishMacro()
        continue
      }
      const body = line.replace(/^%/, '').replace(/\*?%?$/, '')
      if (body.startsWith('FS')) {
        const m = body.match(/X(\d)(\d)Y(\d)(\d)/)
        if (m) {
          fmt.xd = Number(m[2])
          fmt.yd = Number(m[4])
        }
      } else if (body.startsWith('MO')) {
        if (body.includes('IN')) unit = 'in'
      } else if (body.startsWith('ADD')) {
        const m = body.match(/^ADD(\d+)([A-Za-z0-9_]+)(?:,(.*))?$/)
        if (m) {
          const params = (m[3] || '').split('X').filter((s) => s !== '').map(NUM)
          const w = params[0]
          const h = params[1] === undefined ? params[0] : params[1]
          apertures.set(Number(m[1]), { shape: m[2], w, h })
        }
      }
      continue
    }

    // 宏体：宏定义内部的行没有 `G04`，以 `*` 结尾
    if (macroName) {
      const endsHere = line.endsWith('%')
      macroBody.push(line.replace(/\*$/, '').replace(/%$/, ''))
      if (endsHere) finishMacro()
      continue
    }

    let m
    if ((m = line.match(/^(?:G54)?D(\d+)\*$/))) {
      aperture = Number(m[1])
      continue
    }
    if (line.startsWith('G36')) {
      regionPts = []
      continue
    }
    if (line.startsWith('G37')) {
      if (regionPts && regionPts.length > 2) section(current).regions.push(regionPts)
      regionPts = null
      continue
    }

    const op = line.match(
      /^(?:G0?([123]))?(?:X(-?\d+))?(?:Y(-?\d+))?(?:I(-?\d+))?(?:J(-?\d+))?(?:D0?([123]))?\*$/
    )
    if (!op) continue
    if (op[1]) interp = Number(op[1])

    const nx = op[2] !== undefined ? fixed(op[2], fmt.xd) : cur ? cur.x : 0
    const ny = op[3] !== undefined ? fixed(op[3], fmt.yd) : cur ? cur.y : 0
    const code = op[6] ? Number(op[6]) : op[2] !== undefined || op[3] !== undefined ? 1 : null

    if (code === 2) {
      cur = { x: nx, y: ny }
      if (regionPts) regionPts = [{ x: nx, y: ny }]
      continue
    }

    if (code === 3) {
      const ap = apertures.get(aperture)
      const macro = ap && ap.shape && macros.get(ap.shape)
      const w = macro ? macro.w : ap ? ap.w : 0
      const h = macro ? macro.h : ap ? ap.h : 0
      if (ap) {
        section(current).flashes.push({
          x: nx + (macro ? macro.cx : 0),
          y: ny + (macro ? macro.cy : 0),
          shape: macro ? 'M' : ap.shape,
          w,
          h,
        })
      }
      cur = { x: nx, y: ny }
      continue
    }

    if (code !== 1 || !cur) {
      cur = { x: nx, y: ny }
      continue
    }

    // D01：直线或圆弧，拆成段
    const pts = []
    if (interp === 1) {
      pts.push({ x: nx, y: ny })
    } else {
      const cx = cur.x + (op[4] !== undefined ? fixed(op[4], fmt.xd) : 0)
      const cy = cur.y + (op[5] !== undefined ? fixed(op[5], fmt.yd) : 0)
      const r = Math.hypot(cur.x - cx, cur.y - cy)
      let a0 = Math.atan2(cur.y - cy, cur.x - cx)
      let a1 = Math.atan2(ny - cy, nx - cx)
      let da = a1 - a0
      if (interp === 2 && da > 0) da -= Math.PI * 2
      if (interp === 3 && da < 0) da += Math.PI * 2
      const N = 24
      for (let i = 1; i <= N; i++) {
        const a = a0 + (da * i) / N
        pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
      }
    }

    const ap = apertures.get(aperture)
    const w = ap && Number.isFinite(ap.w) ? ap.w : 0.1
    if (regionPts) {
      regionPts.push(...pts)
    } else {
      const sec = section(current)
      let prev = cur
      for (const p of pts) {
        sec.draws.push({ x1: prev.x, y1: prev.y, x2: p.x, y2: p.y, w })
        prev = p
        seenAnyDraw = true
      }
    }
    cur = { x: nx, y: ny }
  }
  finishMacro()

  if (unit === 'in') throw new Error('gerber: %MOIN% 不支持（嘉立创导出恒为 mm）')

  // 空文件是合法的（例如底层没有丝印）。是不是「应该空」由调用方判断：
  // 铜层空 = 异常，丝印层空 = 正常。这里只如实报告。
  const sawObjects =
    [...sections.values()].some((s) => s.draws.length || s.flashes.length || s.regions.length) || seenAnyDraw

  return { sections: Object.fromEntries(sections), fileName, empty: !sawObjects }
}

/** 取某段，缺省返回空段。 */
export function sec(parsed, name) {
  return parsed.sections[name] || { draws: [], flashes: [], regions: [] }
}

/**
 * 从 Gerber 文件名推断铜层顺序。
 * 嘉立创：GTL=顶层，GBL=底层，内部层 G1/G2/… 或 GP1…
 * @returns {{index:number, name:string}[]} 按 index 升序
 */
export function copperLayerOrder(fileNames) {
  const found = []
  for (const f of fileNames) {
    const ext = f.split('.').pop().toUpperCase()
    if (ext === 'GTL') found.push({ index: 0, name: 'TopLayer', file: f })
    else if (ext === 'GBL') found.push({ index: 1e6, name: 'BottomLayer', file: f })
    else if (/^(G|GP)\d+$/.test(ext)) found.push({ index: Number(ext.replace(/^GP?/, '')), name: `Inner${ext}`, file: f })
  }
  found.sort((a, b) => a.index - b.index)
  // 内部层插在顶/底之间
  const inners = found.filter((f) => f.index !== 0 && f.index !== 1e6)
  const top = found.filter((f) => f.index === 0)
  const bot = found.filter((f) => f.index === 1e6)
  const ordered = [...top, ...inners, ...bot]
  ordered.forEach((l, i) => (l.index = i))
  return ordered
}

/** 丝印层：GTO 顶层 / GBO 底层。返回 {top, bottom} 的文件名。 */
export function silkLayerFiles(fileNames) {
  const pick = (ext) => fileNames.find((f) => f.toUpperCase().endsWith('.' + ext)) || null
  return { top: pick('GTO'), bottom: pick('GBO') }
}

/** 板框层 GKO。 */
export function outlineLayerFile(fileNames) {
  return fileNames.find((f) => f.toUpperCase().endsWith('.GKO')) || null
}

/**
 * 从板框 Gerber 里取外框与挖槽。
 *
 * 板框文件的画法有两种：`G04 Rect Start/End`（坐标四点）或 `G04 PolygonModel`
 * （圆弧/多边形），两者都只会出现在 `'_'` 段里，所以直接用 draws 重建闭合环。
 */
export function outlineFromGerber(parsed) {
  // GKO 里板框常被包在 `G04 Rect Start/End` 这类段里，不能只读 `'_'`。
  const all = { draws: [], regions: [], flashes: [] }
  for (const s of Object.values(parsed.sections)) {
    all.draws.push(...s.draws)
    all.regions.push(...s.regions)
    all.flashes.push(...s.flashes)
  }
  /** @type {[number,number][][]} */
  const rings = all.regions.map((r) => r.map((p) => [p.x, p.y]))
  // 用 draws 串成环：端点相连即成环
  const eps = 1e-4
  const k = (x, y) => `${Math.round(x / eps)}:${Math.round(y / eps)}`
  const adj = new Map()
  for (const d of all.draws) {
    const a = k(d.x1, d.y1)
    const b = k(d.x2, d.y2)
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a).push({ to: b, d })
    adj.get(b).push({ to: a, d })
  }
  const used = new Set()
  for (const start of adj.keys()) {
    if (used.has(start)) continue
    const pts = []
    let node = start
    let guard = 0
    while (guard++ < 100000) {
      pts.push(node)
      const edges = adj.get(node) || []
      const next = edges.find((e) => !used.has(e.d))
      if (!next) break
      used.add(next.d)
      node = next.to
      if (node === start) break
    }
    if (pts.length >= 3) {
      rings.push(pts.map((key) => key.split(':').map((v) => Number(v) * eps)))
    }
  }
  if (!rings.length) throw new Error('gerber: 板框层没有可闭合的环')
  const area = (ring) => {
    let s = 0
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i]
      const [x2, y2] = ring[(i + 1) % ring.length]
      s += x1 * y2 - x2 * y1
    }
    return Math.abs(s) / 2
  }
  const sorted = rings.slice().sort((a, b) => area(b) - area(a))
  return { outer: dedupeRing(sorted[0]), cutouts: sorted.slice(1).map(dedupeRing) }
}

/** 去掉相邻重复点与首尾重复点（闭合环） */
export function dedupeRing(ring) {
  const out = []
  for (const p of ring) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) out.push(p)
  }
  while (
    out.length > 1 &&
    Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-6 &&
    Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-6
  ) {
    out.pop()
  }
  return out
}
