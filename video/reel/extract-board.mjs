#!/usr/bin/env node
/**
 * board-reel 提取器：把一个 run 的真实导出（Gerber.zip + PnP.csv + _run.json）
 * 变成一份 `board-reel.json`，供 Remotion 渲染成片。
 *
 * 为什么从导出读、不从 EDA 实时读：
 * - 导出是**已经发生的事实**，不需要 EDA 在线、不需要跑一遍构建，也不会和正在跑的流水线
 *   抢同一个单写者；
 * - 同一份导出的渲染结果逐字节可复现（`geometryHash`）。
 *
 * 用法：
 *   node video/reel/extract-board.mjs --run out/<run目录>
 *   node video/reel/extract-board.mjs --run out/<run目录> --out video/public/reel/foo.json
 *   node video/reel/extract-board.mjs --run out/<run目录> --check      # 只打度量，不写盘
 *
 * 退出码：0 = 提取成功；1 = 输入缺失/归属率不达标；2 = 环境或参数问题（不写盘）。
 *
 * @module pcb-auto/video/reel/extract-board
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { openZip } from './lib/zip.mjs'
import {
  copperLayerOrder,
  dedupeRing,
  outlineFromGerber,
  outlineLayerFile,
  parseGerber,
  sec,
  silkLayerFiles,
} from './lib/gerber.mjs'
import {
  attributeTracks,
  buildComponents,
  buildNets,
  buildTimeline,
  mergeChains,
  MIL,
  parsePnp,
  parseProbe,
  r3,
} from './lib/analyze.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..') // pcb-auto/
const FPS = 30
const TOTAL_FRAMES = 504
const MIN_ATTRIBUTION_PCT = 95 // 低于这个值宁可退 1，也不出「大部分线没归属」的片

/** 极简参数解析：只认 `--k v` 与 `--flag`。 */
function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) out[key] = true
      else {
        out[key] = next
        i++
      }
    } else out._.push(a)
  }
  return out
}

const fail = (msg, code) => {
  console.error(`[reel] ${msg}`)
  process.exit(code)
}

const slugify = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'board'

/**
 * 解码文本文件，按 BOM 判断编码。
 *
 * 为什么必须做：2026-11-25 及更早的 run 里 `PnP.csv` 是 **UTF-16LE**（带 FF FE BOM），
 * 之后的改成 UTF-8。按 UTF-8 强解会得到一串 `D\0e\0s\0i\0g\0n\0a\0t\0o\0r`，
 * 于是报「必需列缺失 Designator」—— 那个报错看起来像文件坏了，实际是编码。
 * 实测 51/105 个 run 因此被误判。
 *
 * @param {Buffer} buf
 * @returns {string}
 */
function decodeTextFile(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2)
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2))
    swapped.swap16()
    return swapped.toString('utf16le')
  }
  return buf.toString('utf8').replace(/^\uFEFF/, '')
}
/** 读 run 目录里的必需产物。 */
function loadRun(runDir) {
  const need = ['Gerber.zip', 'PnP.csv', '_run.json']
  const missing = need.filter((f) => !existsSync(join(runDir, f)))
  if (missing.length) fail(`run 目录缺文件：${missing.join(', ')}（${basename(runDir)}）`, 1)

  const run = JSON.parse(readFileSync(join(runDir, '_run.json'), 'utf8'))
  const entries = openZip(readFileSync(join(runDir, 'Gerber.zip')))
  const names = [...entries.keys()]
  const read = (name) => entries.get(name)().toString('utf8')
  return { run, entries, names, read, pnpCsv: decodeTextFile(readFileSync(join(runDir, 'PnP.csv'))) }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const runArg = args.run || args._[0]
  if (!runArg) fail('缺少 --run <run目录>（例如 --run out/ESP32S3_Wireless_Mic_V5-20261130-094908）', 2)
  const runDir = resolve(process.cwd(), runArg)
  if (!existsSync(runDir) || !statSync(runDir).isDirectory()) fail(`run 目录不存在：${runArg}`, 2)

  const { run, names, read, pnpCsv } = loadRun(runDir)

  // ── 板框 ────────────────────────────────────────────────────────────────
  const gko = outlineLayerFile(names)
  if (!gko) fail('Gerber.zip 里没有板框层（*.GKO）', 1)
  const outlineParsed = parseGerber(read(gko), gko)
  const outline = outlineFromGerber(outlineParsed)
  outline.outer = dedupeRing(outline.outer)

  // ── 铜层 ────────────────────────────────────────────────────────────────
  const layerFiles = copperLayerOrder(names)
  if (!layerFiles.length) fail('Gerber.zip 里没有铜层（*.GTL / *.GBL）', 1)

  const silk = { top: silkLayerFiles(names).top, bottom: silkLayerFiles(names).bottom }
  const probeRaw = (() => {
    const probeName = names.find((n) => /FlyingProbe/i.test(n))
    if (!probeName) fail('Gerber.zip 里没有 FlyingProbeTesting.json —— 没有网络名就无法归属走线', 1)
    try {
      return JSON.parse(read(probeName))
    } catch (e) {
      fail(`FlyingProbeTesting.json 解析失败：${e.message}`, 1)
    }
  })()
  const { pins, netCount } = parseProbe(probeRaw)

  const layerCount = layerFiles.length
  const layerIndexOfSide = (side) => (side === 'B' ? layerCount - 1 : 0)
  const pads = pins.map((p) => ({ ...p, layerIndex: layerIndexOfSide(p.layerName) }))

  // 单面板（底层没有走线）是**合法**的，不能因为某一层空就拒绝出片。
  // 只有「整块板一条 Track 都没有」才说明导出结构变了 —— 见下面 totalTrackDraws 断言。

  // 丝印：把所有段的描边都当丝印笔画（GTO 里 Text/Polygon/… 都是笔画）
  const readSilk = (file) => {
    if (!file) return []
    const parsed = parseGerber(read(file), file)
    const lines = []
    for (const sectionName of Object.keys(parsed.sections)) {
      for (const d of parsed.sections[sectionName].draws) {
        lines.push([[r3(d.x1), r3(d.y1)], [r3(d.x2), r3(d.y2)], r3(d.w)])
      }
    }
    // 板外的东西（图纸标题、层名标注）不参与成片：夹到板框 bbox 外扩 1 mm 以内
    const bb = {
      x0: Math.min(...outline.outer.map(([x]) => x)) - 1,
      x1: Math.max(...outline.outer.map(([x]) => x)) + 1,
      y0: Math.min(...outline.outer.map(([, y]) => y)) - 1,
      y1: Math.max(...outline.outer.map(([, y]) => y)) + 1,
    }
    return lines.filter(([[x1, y1], [x2, y2]]) => {
      const inBox = (x, y) => x >= bb.x0 && x <= bb.x1 && y >= bb.y0 && y <= bb.y1
      return inBox(x1, y1) || inBox(x2, y2)
    })
  }
  // 单面板（底层没有走线）是**合法**的，不能因为某一层空就拒绝出片。
  // 只有「整块板一条 Track 都没有」才说明导出结构变了。
  let totalTrackDraws = 0
  const countTracks = (parsed) => {
    const tracks = sec(parsed, 'Track').draws.length
    totalTrackDraws += tracks
    return tracks
  }
  const layers = []
  for (const lf of layerFiles) {
    const parsed = parseGerber(read(lf.file), lf.file)
    countTracks(parsed)
    const tracks = sec(parsed, 'Track').draws.map((d) => ({ x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, w: d.w }))
    const padsLayer = sec(parsed, 'Pad').flashes.map((f) => ({ x: r3(f.x), y: r3(f.y), w: r3(f.w), h: r3(f.h), shape: f.shape }))
    const viasLayer = sec(parsed, 'Via').flashes.map((f) => ({ x: r3(f.x), y: r3(f.y), dia: r3(f.w) }))
    const copper = sec(parsed, 'Copper').regions.map((ring) => ring.map((p) => [r3(p.x), r3(p.y)]))

    layers.push({
      index: lf.index,
      name: lf.name,
      tracks,
      padsLayer,
      viasLayer,
      copper,
    })
  }

  for (const l of layers) {
    const side = l.index === 0 ? 'top' : l.index === layerCount - 1 ? 'bottom' : null
    l.silk = side ? readSilk(side === 'top' ? silk.top : silk.bottom) : []
  }

  if (totalTrackDraws === 0) fail('所有铜层都没有 Track 段 —— 嘉立创导出结构可能变了', 1)

  // ── 过孔（两面重复出现，按坐标去重） ───────────────────────────────────
  const viaMap = new Map()
  for (const l of layers) {
    for (const v of l.viasLayer) {
      const k = `${Math.round(v.x * 1000)}:${Math.round(v.y * 1000)}`
      if (!viaMap.has(k)) viaMap.set(k, { x: v.x, y: v.y, diaMm: v.dia, from: 0, to: layerCount - 1 })
    }
  }
  const vias = [...viaMap.values()].sort((a, b) => a.y - b.y || a.x - b.x)

  // ── 归属 ────────────────────────────────────────────────────────────────
  const { traces: rawTracks, metrics } = attributeTracks({
    layers: layers.map((l) => ({ index: l.index, tracks: l.tracks })),
    pads,
    vias,
  })
  const chains = mergeChains(rawTracks)
  if (!chains.length) fail('没有任何归属成功的走线 —— 拒绝出片（见 lib/analyze.mjs 归属算法）', 1)
  if (metrics.attributedPct < MIN_ATTRIBUTION_PCT) {
    fail(
      `走线归属率 ${metrics.attributedPct}% < ${MIN_ATTRIBUTION_PCT}% 门槛（${metrics.trackCount} 条，` +
        `ambiguous ${metrics.ambiguousPct}%）—— 不出「一半线不亮」的片`,
      1
    )
  }

  // ── 网络 / 元件 / 时间轴 ────────────────────────────────────────────────
  const nets = buildNets(rawTracks, pads, layerCount)
  const components = buildComponents(parsePnp(pnpCsv), pads)
  const timeline = buildTimeline(nets, { fps: FPS, totalFrames: TOTAL_FRAMES })

  const routedNetCount = nets.length
  const trackLengthMm = r3(nets.reduce((s, n) => s + n.lengthMm, 0))

  // 包围盒：板框 ∪ 所有图元（海报取景用）
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const eat = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  // 取景框 = 板框（成片的主体是这块板，不是图纸上的标注）
  for (const [x, y] of outline.outer) eat(x, y)
  const boardOnlyBbox = [r3(minX), r3(minY), r3(maxX), r3(maxY)]
  for (const c of layers) {
    for (const ring of c.copper) for (const [x, y] of ring) eat(x, y)
    for (const s of c.silk) for (const [x, y] of s.slice(0, 2)) eat(x, y)
    for (const p of c.padsLayer) {
      eat(p.x - p.w / 2, p.y - p.h / 2)
      eat(p.x + p.w / 2, p.y + p.h / 2)
    }
  }
  for (const c of components) {
    eat(c.bx - c.w / 2, c.by - c.h / 2)
    eat(c.bx + c.w / 2, c.by + c.h / 2)
  }

  const outlineW = Math.max(...outline.outer.map(([x]) => x)) - Math.min(...outline.outer.map(([x]) => x))
  const outlineH = Math.max(...outline.outer.map(([, y]) => y)) - Math.min(...outline.outer.map(([, y]) => y))

  const designName = String(run.designName || basename(runDir).replace(/-\d{8}-\d{6}$/, ''))
  const board = {
    name: designName.replace(/_/g, ' '),
    slug: slugify(designName),
    sourceRun: basename(runDir),
    generatedAt: new Date().toISOString(),
    bbox: boardOnlyBbox,
    widthMm: r3(outlineW),
    heightMm: r3(outlineH),
    layerCount,
    drillCount: vias.length,
    netCount,
    routedNetCount,
    componentCount: components.length,
    trackLengthMm,
    attribution: {
      attributedPct: metrics.attributedPct,
      ambiguousPct: metrics.ambiguousPct,
      trackCount: metrics.trackCount,
      viaCount: vias.length,
    },
    facts: {
      drcPassed: Boolean(run.gates && run.gates.drcPassed),
      drcLeaves: run.gates ? run.gates.drcLeafCount ?? null : null,
      exportsOk: run.gates ? run.gates.exportsOk ?? null : null,
      elapsedSec: run.elapsedMs ? Math.round(run.elapsedMs / 1000) : null,
      connections: run.connections ?? null,
      idea: typeof run.idea === 'string' ? run.idea.slice(0, 240) : null,
    },
  }

  const payload = {
    schema: 'pcb-auto.board-reel/1',
    board,
    outline: { outer: outline.outer.map(([x, y]) => [r3(x), r3(y)]), cutouts: outline.cutouts.map((c) => c.map(([x, y]) => [r3(x), r3(y)])) },
    layers: layers.map((l) => ({
      index: l.index,
      name: l.name,
      copper: l.copper,
      silk: l.silk,
      pads: l.padsLayer,
    })),
    nets,
    traces: chains.sort(
      (a, b) =>
        (a.net < b.net ? -1 : a.net > b.net ? 1 : 0) ||
        a.layer - b.layer ||
        a.widthMm - b.widthMm ||
        (a.pts[0][0] - b.pts[0][0]) ||
        (a.pts[0][1] - b.pts[0][1])
    ),
    pads: pads.map((p) => ({
      net: p.net,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      shape: p.shape,
      layer: p.layerIndex,
      designator: p.designator,
      pin: p.pin,
    })),
    vias,
    components,
    timeline,
  }

  // ── 几何哈希（忽略溯源字段） ────────────────────────────────────────────
  const hashPayload = JSON.parse(JSON.stringify(payload))
  delete hashPayload.board.generatedAt
  delete hashPayload.board.sourceRun
  const geometryHash = createHash('sha256').update(JSON.stringify(hashPayload)).digest('hex').slice(0, 16)

  const outPath = resolve(process.cwd(), args.out || join(REPO, 'video', 'public', 'reel', `${board.slug}.json`))
  const report = {
    ok: true,
    out: outPath,
    geometryHash,
    board: {
      name: board.name,
      sizeMm: [board.widthMm, board.heightMm],
      layers: board.layerCount,
      nets: board.netCount,
      routedNets: board.routedNetCount,
      components: board.componentCount,
      tracks: metrics.trackCount,
      traceChains: payload.traces.length,
      trackLengthMm: board.trackLengthMm,
      attributionPct: metrics.attributedPct,
      ambiguousPct: metrics.ambiguousPct,
      vias: vias.length,
    },
    timeline: { fps: timeline.fps, frames: timeline.totalFrames, seconds: timeline.totalFrames / timeline.fps, netBeats: timeline.netBeats.length },
    facts: board.facts,
  }

  if (args.check) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(JSON.stringify(report, null, 2))
}

main()
