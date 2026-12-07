#!/usr/bin/env node
/**
 * export-twin.mjs —— 把「一次真实构建的产物目录」压成一份 **board-twin.json**，
 * 供 `video-matrix-pipeline` 的代码渲染引擎（EDA 数字孪生 + 3D 板卡）消费。
 *
 * 为什么要有它
 * ------------
 * 视频侧的成片必须做到「**每一个数字、每一段铜、每一根飞线都能指回产物文件**」。
 * 如果渲染器自己再去解析 Gerber，就会出现两套实现，然后必然漂移（老仓库的教训）。
 * 所以这里只做三件事：
 *
 *   1. **复用**：几何（板框 / 走线 / 焊盘 / 过孔 / 元件）直接调
 *      `video/reel/extract-board.mjs`（已在 100% 归属率下验证过的唯一实现），
 *      不复制它的解析逻辑 —— 复制出来的第二份一定会和第一份分叉。
 *   2. **补齐**：`Netlist.json` 给原理图模块与网络端点；`_log.json` 给 16 个真实阶段的
 *      耗时；`_run.json` 给自述事实。
 *   3. **可下单性是 fabcheck 的退出码**：绝不把 `_run.json.ok` 当结论
 *      （见 `pcb-auto/AGENTS.md` 三条不许 #2）。所以这里真的跑 fabcheck，
 *      并把它的 verdict / 阻断数 / 警告数原样带进 twin。
 *
 * 用法
 * ----
 *   node video/export-twin.mjs --run out/<run目录>
 *   node video/export-twin.mjs --run out/<run目录> --out video/public/twin/x.json
 *   node video/export-twin.mjs --run out/<run目录> --check          # 只打印摘要，不写盘
 *   node video/export-twin.mjs --run out/<run目录> --no-fabcheck    # 跳过 fabcheck（快，但没可下单结论）
 *
 * 退出码（仓库契约，一个码一个含义）
 *   0 = 提取成功且（若跑了 fabcheck）可下单
 *   1 = 提取成功但 fabcheck 有阻断 / 归属率不达标 —— 数据没问题，是这块板不能下单
 *   2 = 环境或输入缺失（目录不在 / 缺产物文件 / 解析器跑不起来 / 参数错）——
 *       「测不了」不是「不合格」
 *
 * 只读保证：不改 `out/<run>/` 里任何文件；临时文件写在系统临时目录并在 finally 删掉。
 *
 * @module pcb-auto/video/export-twin
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..') // pcb-auto/
const EXTRACT = join(REPO, 'video', 'reel', 'extract-board.mjs')

export const SCHEMA_ID = 'pcb-auto.board-twin/1'

//: 原理图模块的位号前缀 → 中文标签。顺序即渲染顺序（先器件再无源件）。
//: 这张表只做**显示归类**，不参与任何判据；判据永远是产物文件本身。
const MODULE_ORDER = [
  { prefix: 'U', id: 'ic', label: 'IC / 模组', en: 'IC & MODULES' },
  { prefix: 'Q', id: 'mos', label: '开关管', en: 'MOSFET / BJT' },
  { prefix: 'LED', id: 'led', label: '指示灯', en: 'LED INDICATORS' },
  { prefix: 'D', id: 'diode', label: '二极管', en: 'DIODES' },
  { prefix: 'SW', id: 'switch', label: '按键', en: 'SWITCHES' },
  { prefix: 'H', id: 'hdr', label: '接口 / 排针', en: 'CONNECTORS' },
  { prefix: 'J', id: 'jack', label: '接口', en: 'JACKS' },
  { prefix: 'C', id: 'cap', label: '电容', en: 'CAPACITORS' },
  { prefix: 'R', id: 'res', label: '电阻', en: 'RESISTORS' },
  { prefix: 'L', id: 'ind', label: '电感', en: 'INDUCTORS' },
  { prefix: 'Y', id: 'xtal', label: '晶振', en: 'CRYSTALS' },
  { prefix: 'F', id: 'fuse', label: '保险', en: 'FUSES' },
]

/** 阶段 id → 成片里的「动作名」。四段主线的归属在这里定，别在渲染器里另写一份。 */
const PHASE_GROUPS = [
  { id: 'schematic', label: '原理图', en: 'SCHEMATIC', phases: ['resolveParts', 'createProject', 'createBoard', 'placeParts', 'netlistCheck'] },
  { id: 'layout', label: '布局', en: 'PLACEMENT', phases: ['pcbImport', 'autoLayout', 'preVia'] },
  { id: 'route', label: '布线', en: 'ROUTING', phases: ['copperPour', 'autoRouting', 'snapEnds', 'stitchGaps', 'fixClearance', 'patchDrc'] },
  { id: 'drc', label: 'DRC', en: 'DRC', phases: ['drc'] },
  { id: 'export', label: '出板', en: 'EXPORT', phases: ['export'] },
]

const USAGE = `用法: node video/export-twin.mjs --run <out/run目录> [--out <twin.json>] [--check] [--no-fabcheck]
退出码: 0 成功且可下单 / 1 fabcheck 有阻断 / 2 环境或输入缺失`

const fail = (msg, code) => {
  console.error(`[twin] ${msg}`)
  console.error(USAGE)
  process.exit(code)
}

/** 仓库相对 POSIX 路径；在仓库外则给 basename —— 绝不把本机绝对路径写进产物。 */
function repoRel(abs) {
  const rel = relative(REPO, abs)
  if (!rel.startsWith('..') && !/^[A-Za-z]:/.test(rel)) return rel.split(sep).join('/')
  return basename(abs)
}

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) {
      out._.push(a)
      continue
    }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[key] = true
    else {
      out[key] = next
      i++
    }
  }
  return out
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

/**
 * 调 extract-board.mjs 拿几何。**不 import 它的模块**（它是个 CLI，main() 在顶层执行）；
 * 用它当唯一实现，本文件只消费它的 JSON 输出。
 */
function runExtract(runDir) {
  const tmp = mkdtempSync(join(tmpdir(), 'pcb-twin-'))
  const outPath = join(tmp, 'board-reel.json')
  try {
    execFileSync(process.execPath, [EXTRACT, '--run', runDir, '--out', outPath], {
      cwd: REPO,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
    })
    return readJson(outPath)
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* 临时目录删不掉不影响产物 */
    }
  }
}

/** 跑 fabcheck 拿「能不能下单」的唯一权威。返回 null = 没跑/跑不起来（不是通过）。 */
function runFabcheck(runDir, skip) {
  if (skip) return null
  const res = { ran: true, exitCode: null, orderable: false, verdict: 'UNKNOWN', blockers: [], warnings: [], passes: 0, notes: 0, raw: '' }
  try {
    const stdout = execFileSync(process.execPath, [join(REPO, 'scripts', 'fabcheck.js'), runDir], {
      cwd: REPO,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    })
    res.exitCode = 0
    res.stdout = stdout
  } catch (e) {
    res.exitCode = typeof e.status === 'number' ? e.status : null
    res.stdout = String(e.stdout || '')
    if (res.exitCode === null) {
      res.ran = false
      res.raw = String(e.message || e).slice(0, 500)
      return res
    }
  }
  try {
    const j = JSON.parse(res.stdout)
    res.orderable = res.exitCode === 0
    res.verdict = String(j.verdict || (res.exitCode === 0 ? 'PASS' : 'FAIL'))
    res.blockers = (Array.isArray(j.blockers) ? j.blockers : []).map((b) => ({
      id: String(b.id || '?'),
      msg: String(b.msg || '').slice(0, 240),
    }))
    res.warnings = (Array.isArray(j.warnings) ? j.warnings : []).map((w) => ({
      id: String(w.id || '?'),
      msg: String(w.msg || '').slice(0, 240),
    }))
    // passes / notes 的 **id 列表**要留着：成片里的 DRC 表格要逐条念出真实的检查项，
    // 只给个「14 项通过」的数字就没法证明是哪 14 项（也就退化成装饰）。
    res.passIds = (Array.isArray(j.passes) ? j.passes : []).map((p) => String((p && p.id) || '?'))
    res.noteIds = (Array.isArray(j.notes) ? j.notes : []).map((n) => String((n && n.id) || '?'))
    res.passes = res.passIds.length
    res.notes = res.noteIds.length
  } catch {
    // 退出码 2 时不保证是 JSON。**不要**把解析失败当成通过。
    res.ran = false
    res.raw = res.stdout.slice(0, 500)
  }
  return res
}

/**
 * `_log.json` → 阶段列表。
 *
 * 条目形状：`{"s":"PHASE","v":{"n":"autoLayout","ms":68665},"ms":...}`。
 * `ms` 是**累计**时刻，所以单段耗时要用相邻差 —— 直接把 ms 当段耗时会让
 * 17 段加起来是 330 万毫秒（一个看起来很正常、其实差两个数量级的数字）。
 */
function parsePhases(logDoc) {
  const entries = Array.isArray(logDoc && logDoc.entries) ? logDoc.entries : []
  const marks = []
  for (const e of entries) {
    if (!e || e.s !== 'PHASE' || !e.v || typeof e.v.n !== 'string') continue
    const at = Number(e.v.ms)
    if (!Number.isFinite(at)) continue
    marks.push({ name: e.v.n, at })
  }
  const phases = []
  for (let i = 0; i < marks.length; i++) {
    const from = marks[i].at
    const to = i + 1 < marks.length ? marks[i + 1].at : from
    phases.push({ name: marks[i].name, fromMs: from, toMs: to, ms: Math.max(0, to - from) })
  }
  return phases
}

/** 阶段 → 五条主线（原理图 / 布局 / 布线 / DRC / 出板），顺序固定。 */
function groupPhases(phases) {
  const byName = new Map(phases.map((p) => [p.name, p]))
  const used = new Set()
  const groups = []
  for (const g of PHASE_GROUPS) {
    let ms = 0
    let fromMs = Infinity
    let toMs = -Infinity
    const inner = []
    for (const name of g.phases) {
      const p = byName.get(name)
      if (!p) continue
      used.add(name)
      ms += p.ms
      fromMs = Math.min(fromMs, p.fromMs)
      toMs = Math.max(toMs, p.toMs)
      inner.push({ name: p.name, ms: p.ms, fromMs: p.fromMs, toMs: p.toMs })
    }
    groups.push({
      id: g.id,
      label: g.label,
      en: g.en,
      ms,
      fromMs: Number.isFinite(fromMs) ? fromMs : null,
      toMs: Number.isFinite(toMs) ? toMs : null,
      phases: inner,
    })
  }
  // 没被任何主线认领的中间阶段也留一条（否则「阶段数对不上」无法解释）
  const orphan = phases.filter((p) => !used.has(p.name))
  if (orphan.length) {
    groups.push({
      id: 'other',
      label: '其它',
      en: 'OTHER',
      ms: orphan.reduce((s, p) => s + p.ms, 0),
      fromMs: Math.min(...orphan.map((p) => p.fromMs)),
      toMs: Math.max(...orphan.map((p) => p.toMs)),
      phases: orphan,
    })
  }
  return groups
}

/**
 * `Netlist.json` → 原理图模块 + 网络端点。
 *
 * 唯一真源：`components[*].props.Designator`（位号）、`pinInfoMap`（每个脚的 net）。
 * 不做电气推断、不猜封装 —— 显示归类只按位号前缀，这是 BOM 里就有的东西。
 */
function buildSchematic(netlist) {
  const comps = netlist && typeof netlist.components === 'object' && netlist.components ? netlist.components : {}
  const items = []
  for (const key of Object.keys(comps)) {
    const c = comps[key] || {}
    const props = c.props || {}
    const des = String(props.Designator || '').trim()
    if (!des) continue
    const pins = []
    const pinMap = c.pinInfoMap || {}
    for (const pinNo of Object.keys(pinMap)) {
      const info = pinMap[pinNo] || {}
      const net = String(info.net || '').trim()
      if (!net) continue
      pins.push({ pin: String(info.number || pinNo), name: String(info.name || ''), net })
    }
    items.push({
      des,
      lcsc: String(props['Supplier Part'] || ''),
      mpn: String(props['Manufacturer Part'] || ''),
      value: String(props.Value || props.Name || ''),
      package: String(props['Supplier Footprint'] || props.FootprintName || ''),
      klass: String(props['JLCPCB Part Class'] || ''),
      layer: String(props['PCB Layer'] || ''),
      pins,
    })
  }
  items.sort((a, b) => a.des.localeCompare(b.des, 'en', { numeric: true }))

  // 位号前缀：取开头连续的「非数字」部分（LED6 → LED、SW1 → SW、U12 → U）
  const prefixOf = (des) => (des.match(/^[A-Za-z]+/) || ['?'])[0].toUpperCase()

  const buckets = new Map()
  for (const item of items) {
    const p = prefixOf(item.des)
    if (!buckets.has(p)) buckets.set(p, [])
    buckets.get(p).push(item)
  }
  const known = new Map(MODULE_ORDER.map((m, i) => [m.prefix, { ...m, order: i }]))
  const modules = []
  for (const [prefix, list] of buckets) {
    const meta = known.get(prefix) || { prefix, id: prefix.toLowerCase(), label: `${prefix} 类`, en: prefix, order: 99 }
    const nets = new Set()
    let pinCount = 0
    for (const it of list) {
      pinCount += it.pins.length
      for (const p of it.pins) nets.add(p.net)
    }
    modules.push({
      id: meta.id,
      prefix,
      label: meta.label,
      en: meta.en,
      order: meta.order,
      refs: list.map((i) => i.des),
      count: list.length,
      pins: pinCount,
      nets: [...nets].sort(),
    })
  }
  modules.sort((a, b) => a.order - b.order || a.prefix.localeCompare(b.prefix))

  // 网络 → 端点（设计ator.pin）。原理图动画按这个长线，不按坐标（Netlist 没有坐标）。
  const netMap = new Map()
  for (const it of items) {
    for (const p of it.pins) {
      if (!netMap.has(p.net)) netMap.set(p.net, [])
      netMap.get(p.net).push({ des: it.des, pin: p.pin, name: p.name, module: prefixOf(it.des) })
    }
  }
  const netList = [...netMap.entries()]
    .map(([net, eps]) => ({
      net,
      endpoints: eps,
      pinCount: eps.length,
      modules: [...new Set(eps.map((e) => e.module))].sort(),
    }))
    .sort((a, b) => b.pinCount - a.pinCount || (a.net < b.net ? -1 : 1))

  return {
    componentCount: items.length,
    pinCount: items.reduce((s, i) => s + i.pins.length, 0),
    netCount: netList.length,
    modules,
    nets: netList,
    components: items,
  }
}

/**
 * 产物清单：**交付给用户的那些文件**，带真实字节数。
 *
 * 为什么成片需要它：参考片结尾那 4 张「交付物卡」是全片可信度最高的地方 ——
 * 观众看到的不是「6 个文件」这种数字，而是 `Gerber.zip 111,278 B`。
 * 只要这里给出的是 `statSync` 读到的真数，卡片就不可能撒谎。
 */
const ARTIFACT_ORDER = [
  { name: 'Gerber.zip', label: 'Gerber 制造包', en: 'GERBER' },
  { name: 'BOM.xlsx', label: '物料清单', en: 'BOM' },
  { name: 'PnP.csv', label: '贴片坐标', en: 'PICK & PLACE' },
  { name: 'Netlist.json', label: '网表', en: 'NETLIST' },
  { name: 'Board.pdf', label: '原理图 PDF', en: 'SCHEMATIC PDF' },
  { name: 'TestPoints.xlsx', label: '测试点', en: 'TEST POINTS' },
  { name: '成本估算.md', label: '成本估算', en: 'COST' },
  { name: '打样检查清单.md', label: '打样检查清单', en: 'FAB CHECKLIST' },
  { name: '装配说明.md', label: '装配说明', en: 'ASSEMBLY' },
]

function listArtifacts(runDir) {
  const out = []
  for (const spec of ARTIFACT_ORDER) {
    const p = join(runDir, spec.name)
    if (!existsSync(p)) continue
    let bytes = 0
    try {
      bytes = statSync(p).size
    } catch {
      continue
    }
    out.push({ name: spec.name, label: spec.label, en: spec.en, bytes })
  }
  return out
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const runArg = args.run || args._[0]
  if (!runArg || typeof runArg !== 'string') fail('缺少 --run <run目录>（例如 --run out/<名字>-YYYYMMDD-HHMMSS）', 2)

  const runDir = resolve(process.cwd(), runArg)
  if (!existsSync(runDir) || !statSync(runDir).isDirectory()) fail(`run 目录不存在：${runArg}`, 2)

  const required = ['Gerber.zip', 'PnP.csv', 'Netlist.json', '_run.json']
  const missing = required.filter((f) => !existsSync(join(runDir, f)))
  if (missing.length) fail(`run 目录缺文件：${missing.join(', ')}（${basename(runDir)}）`, 1)

  const run = readJson(join(runDir, '_run.json'))
  const netlist = readJson(join(runDir, 'Netlist.json'))
  const logPath = join(runDir, '_log.json')
  const logDoc = existsSync(logPath) ? readJson(logPath) : null

  let reel
  try {
    reel = runExtract(runDir)
  } catch (e) {
    const detail = (e && (e.stderr || e.stdout || e.message)) || String(e)
    fail(`extract-board.mjs 失败（几何解析这一层测不了，不是「板子不合格」）：\n${String(detail).slice(0, 1500)}`, 2)
  }

  const fabcheck = runFabcheck(runDir, Boolean(args['no-fabcheck']))
  const phases = parsePhases(logDoc)
  const groups = groupPhases(phases)
  const schematic = buildSchematic(netlist)
  const artifacts = listArtifacts(runDir)

  const advisories = []
  if (fabcheck && !fabcheck.ran) advisories.push('fabcheck 跑不起来：本 twin 没有「可下单」结论（不是通过）')
  if (!fabcheck) advisories.push('--no-fabcheck：本 twin 不含「可下单」结论')
  if (!logDoc) advisories.push('缺 _log.json：没有阶段耗时，HUD 上的时间条将不可用')
  if (!phases.length) advisories.push('_log.json 里没有 PHASE 条目：阶段耗时为空')

  const board = reel.board || {}
  const telemetry = {
    buildMs: Number(run.elapsedMs) || null,
    buildSec: run.elapsedMs ? Math.round(run.elapsedMs / 100) / 10 : null,
    phases,
    phaseCount: phases.length,
    groups,
    components: Number(run.components) || board.componentCount || 0,
    connections: Number(run.connections) || null,
    nets: board.netCount ?? null,
    routedNets: board.routedNetCount ?? null,
    pads: Array.isArray(reel.pads) ? reel.pads.length : 0,
    vias: Array.isArray(reel.vias) ? reel.vias.length : 0,
    trackSegments: reel.board && reel.board.attribution ? Number(reel.board.attribution.trackCount) || 0 : 0,
    traceChains: Array.isArray(reel.traces) ? reel.traces.length : 0,
    trackLengthMm: board.trackLengthMm ?? null,
    drcPassed: Boolean(run.gates && run.gates.drcPassed),
    drcLeaves: run.gates ? (run.gates.drcLeafCount ?? null) : null,
    drcTotal: run.gates ? (run.gates.drcTotalCount ?? null) : null,
    warns: run.gates ? (Number(run.gates.warns) || 0) : null,
    exportsOk: run.gates ? (run.gates.exportsOk ?? null) : null,
    exportsTotal: run.gates ? (run.gates.exportsTotal ?? null) : null,
    boardWidthMil: Number(run.boardWidthMil) || null,
    boardHeightMil: Number(run.boardHeightMil) || null,
    boardMm: [board.widthMm ?? null, board.heightMm ?? null],
    attribution: board.attribution || null,
    strategy: typeof run.strategy === 'string' ? run.strategy : null,
    placementMode: typeof run.placementMode === 'string' ? run.placementMode : null,
    orderable: fabcheck ? Boolean(fabcheck.orderable) : null,
  }

  const twin = {
    schema: SCHEMA_ID,
    generatedAt: new Date().toISOString(),
    generator: 'pcb-auto/video/export-twin.mjs',
    source: {
      runDir: repoRel(runDir),
      runName: basename(runDir),
      designName: String(run.designName || board.name || '').trim(),
      idea: typeof run.idea === 'string' ? run.idea : '',
      projectUuid: typeof run.projectUuid === 'string' ? run.projectUuid : '',
      generatedAt: typeof run.generatedAt === 'string' ? run.generatedAt : '',
      fabricated: false,
      fabcheck: fabcheck
        ? {
            ran: fabcheck.ran,
            exitCode: fabcheck.exitCode,
            orderable: Boolean(fabcheck.orderable),
            verdict: fabcheck.verdict,
            blockerCount: fabcheck.blockers.length,
            warningCount: fabcheck.warnings.length,
            passCount: fabcheck.passes,
            noteCount: fabcheck.notes,
            blockers: fabcheck.blockers.slice(0, 20),
            warnings: fabcheck.warnings.slice(0, 20),
            passIds: (fabcheck.passIds || []).slice(0, 40),
            noteIds: (fabcheck.noteIds || []).slice(0, 40),
            scope: '本闸门不查电气间距/短路/连通性，只查产物可制造性',
            raw: fabcheck.ran ? '' : fabcheck.raw,
          }
        : { ran: false, orderable: null, verdict: 'NOT_RUN', reason: '--no-fabcheck 或未执行' },
    },
    board,
    outline: reel.outline,
    layers: reel.layers,
    nets: reel.nets,
    traces: reel.traces,
    pads: reel.pads,
    vias: reel.vias,
    components: reel.components,
    timeline: reel.timeline,
    telemetry,
    schematic,
    artifacts,
    advisories,
  }

  const summary = {
    ok: true,
    runName: twin.source.runName,
    designName: twin.source.designName,
    boardMm: telemetry.boardMm,
    layers: board.layerCount,
    components: telemetry.components,
    nets: telemetry.nets,
    routedNets: telemetry.routedNets,
    traces: telemetry.traceChains,
    trackSegments: telemetry.trackSegments,
    pads: telemetry.pads,
    vias: telemetry.vias,
    trackLengthMm: telemetry.trackLengthMm,
    buildSec: telemetry.buildSec,
    phases: telemetry.phaseCount,
    groups: groups.map((g) => `${g.id}:${(g.ms / 1000).toFixed(1)}s`),
    schematicModules: schematic.modules.length,
    schematicNets: schematic.netCount,
    artifacts: artifacts.length,
    artifactBytes: artifacts.reduce((s, a) => s + a.bytes, 0),
    fabcheck: twin.source.fabcheck,
    advisories,
  }

  if (args.check) {
    console.log(JSON.stringify(summary, null, 2))
    return 0
  }

  const outPath = args.out
    ? resolve(process.cwd(), String(args.out))
    : join(REPO, 'video', 'public', 'twin', `${board.slug || 'board'}.json`)

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(twin, null, 2))

  console.log(JSON.stringify({ ...summary, out: repoRel(outPath) }, null, 2))

  // 退出码只看 fabcheck：几何解析成功但板子不能下单 → 1（数据没问题，是这块板有问题）
  if (fabcheck && fabcheck.ran && !fabcheck.orderable) return 1
  return 0
}

process.exit(main())
