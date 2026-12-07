#!/usr/bin/env node
/**
 * board-reel 验收闸门：渲染之前，先证明这份 `board-reel.json` 值得被渲染。
 *
 * 为什么要有它：Remotion 渲染器会把任何 JSON 画出来 —— 板框缺了它画不出来，
 * 网络没归属它就没线可点亮，但**最糟的是它不报错**。渲染一跑十几分钟，
 * 出来才发现「片子里没有线」。所以成片之前的最后一道闸门放在数据上。
 *
 * 用法（一行）：node video/reel/check-reel.mjs [--file <board-reel.json>] [--self-test]
 *
 * 退出码（仓库契约，别让它兼职）：
 *   0 = 通过（8 条不变量 + 归属门槛 + 确定性 全部真的测过且都过）
 *   1 = 发现了失败（数据/产物有问题）
 *   2 = 环境或输入缺失（找不到 JSON、run 目录不存在、提取器跑不起来 —— 不是数据错）
 * 同时存在 1 和 2 时报 1：已经证实的缺陷优先，缺测量只让 2 生效于「没查出缺陷」的情况。
 *
 * 只读保证：不写 `video/public/reel/`；确定性检查只在系统临时目录里写两次，
 * 用完递归删掉（`finally`，包含失败路径）。
 *
 * 零依赖：只用 node: 内置模块。
 *
 * @module pcb-auto/video/reel/check-reel
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..') // pcb-auto/
const PUBLIC_DIR = join(REPO, 'video', 'public', 'reel')
const EXTRACT = join(HERE, 'extract-board.mjs')

export const SCHEMA_ID = 'pcb-auto.board-reel/1'
export const MIN_ATTRIBUTION_PCT = 95
export const MIN_ROUTED_NETS = 1
export const MIN_TRACES = 50

/** SCHEMA.md 的 8 条不变量（I7 由本文件在 `checkDeterminism()` 里测，纯校验函数测不到它）。 */
export const INVARIANT_IDS = [
  'I1-outline',
  'I2-layers',
  'I3-traces',
  'I4-net-refs',
  'I5-net-order',
  'I6-hero',
  'I7-determinism',
  'I8-denominators',
]

const USAGE =
  '用法: node video/reel/check-reel.mjs [--file <board-reel.json>] [--self-test]   ' +
  '退出码: 0 通过 / 1 发现失败 / 2 环境或输入缺失'

// ── 小工具 ────────────────────────────────────────────────────────────────

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const asObject = (v) => (isPlainObject(v) ? v : {})
const asArray = (v) => (Array.isArray(v) ? v : [])
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isPoint = (p) => Array.isArray(p) && p.length === 2 && isFiniteNum(p[0]) && isFiniteNum(p[1])
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
const round = (v, n = 6) => Math.round(v * 10 ** n) / 10 ** n
const briefList = (list, max = 5) => {
  const shown = list.slice(0, max).join('; ')
  return list.length > max ? `${shown}; …（共 ${list.length} 处）` : shown
}

/** 鞋带公式，返回有符号面积（mm²）。只对合法点集调用。 */
export function polygonArea(ring) {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % ring.length]
    s += x1 * y2 - x2 * y1
  }
  return s / 2
}

// ── 纯校验函数（可 import、无副作用） ────────────────────────────────────

/**
 * 按 SCHEMA.md 的 8 条不变量做纯校验（不读盘、不起进程）。
 * I7（几何哈希确定性）需要两次真实提取，只能在 `checkDeterminism()` 里测，
 * 这里不假装测过 —— 返回的 `checked` 只列真正断言过的 id。
 *
 * @param {unknown} data 已 JSON.parse 的 board-reel 对象
 * @returns {{ok: boolean, failures: {id: string, expected: string, actual: string}[], checked: string[]}}
 */
export function validateReel(data) {
  /** @type {{id: string, expected: string, actual: string}[]} */
  const failures = []
  const checked = []
  const fail = (id, expected, actual) => failures.push({ id, expected, actual })

  // C0：契约版本。不是 8 条不变量之一，但版本号不对时后面 8 条都没有意义。
  checked.push('C0-schema')
  if (asObject(data).schema !== SCHEMA_ID) {
    fail('C0-schema', `schema === "${SCHEMA_ID}"`, `schema === ${JSON.stringify(asObject(data).schema)}`)
  }

  const root = asObject(data)
  const board = asObject(root.board)
  const outline = asObject(root.outline)

  // ── I1：板框 ───────────────────────────────────────────────────────────
  checked.push('I1-outline')
  const outer = Array.isArray(outline.outer) ? outline.outer : null
  if (!outer) {
    fail('I1-outline', 'outline.outer 是坐标点数组（闭合多边形，首尾不重复）', `outline.outer 是 ${typeOf(outline.outer)}`)
  } else {
    if (outer.length < 3) fail('I1-outline', 'outline.outer >= 3 个点', `${outer.length} 个点`)
    const badPts = outer.map((p, i) => [i, p]).filter(([, p]) => !isPoint(p)).map(([i]) => `#${i}`)
    if (badPts.length) {
      fail('I1-outline', '每个点是 [有限数 x, 有限数 y]（mm）', `坏点 ${briefList(badPts)}`)
    } else if (outer.length >= 3) {
      const area = Math.abs(polygonArea(outer))
      if (!(area > 0)) fail('I1-outline', '板框面积 > 0（mm²，鞋带公式绝对值）', `${round(area)} mm²`)
      else if (!Number.isFinite(area)) fail('I1-outline', '板框面积是有限数', String(area))
    }
  }
  if (!Array.isArray(outline.cutouts)) {
    fail('I1-outline', 'outline.cutouts 是数组（可为空数组）', `${typeOf(outline.cutouts)}`)
  }

  // ── I2：层数一致 ───────────────────────────────────────────────────────
  checked.push('I2-layers')
  if (!Number.isInteger(board.layerCount) || board.layerCount < 1) {
    fail('I2-layers', 'board.layerCount 是 >= 1 的整数', `${JSON.stringify(board.layerCount)}`)
  }
  if (!Array.isArray(root.layers)) {
    fail('I2-layers', 'layers 是数组', `${typeOf(root.layers)}`)
  } else if (Number.isInteger(board.layerCount) && board.layerCount >= 1 && root.layers.length !== board.layerCount) {
    fail('I2-layers', `layers.length === board.layerCount (${board.layerCount})`, `layers.length === ${root.layers.length}`)
  }

  // ── I3：走线非空、点合法 ───────────────────────────────────────────────
  checked.push('I3-traces')
  const traces = Array.isArray(root.traces) ? root.traces : null
  if (!traces) {
    fail('I3-traces', 'traces 是数组', `${typeOf(root.traces)}`)
  } else {
    if (traces.length === 0) fail('I3-traces', 'traces.length > 0（至少一条可点亮的折线）', '0 条')
    const bad = []
    traces.forEach((t, i) => {
      const pts = asObject(t).pts
      if (!Array.isArray(pts) || pts.length < 2) {
        bad.push(`#${i} pts=${Array.isArray(pts) ? `${pts.length} 点` : typeOf(pts)}`)
        return
      }
      const badPt = pts.findIndex((p) => !isPoint(p))
      if (badPt >= 0) bad.push(`#${i} pts[${badPt}] 不是有限数对`)
    })
    if (bad.length) {
      fail('I3-traces', '每条 traces[].pts >= 2 点，且全部是 [有限数, 有限数]', `${briefList(bad)}`)
    }
  }

  // ── I4：走线引用的网络必须存在 ─────────────────────────────────────────
  checked.push('I4-net-refs')
  const nets = Array.isArray(root.nets) ? root.nets : null
  if (!nets) {
    fail('I4-net-refs', 'nets 是数组', `${typeOf(root.nets)}`)
  } else if (traces) {
    const netNames = new Set(nets.map((n) => asObject(n).name).filter((n) => typeof n === 'string'))
    const missing = []
    traces.forEach((t, i) => {
      const net = asObject(t).net
      if (typeof net !== 'string' || !netNames.has(net)) missing.push(`#${i} net=${JSON.stringify(net)}`)
    })
    if (missing.length) {
      fail(
        'I4-net-refs',
        `每条 traces[].net 都出现在 nets[].name 里（现有 ${netNames.size} 个网络名）`,
        `${briefList(missing)}`
      )
    }
  }

  // ── I5：order 连续 + netBeats 一一对应且连续 ──────────────────────────
  checked.push('I5-net-order')
  const netList = asArray(root.nets)
  const expectedOrders = netList.map((_, i) => i)
  const actualOrders = netList.map((n) => asObject(n).order)
  const ordersOk = netList.length > 0 && actualOrders.every((o, i) => o === i)
  if (!ordersOk) {
    fail(
      'I5-net-order',
      `nets[].order 从 0 连续递增到 ${Math.max(netList.length - 1, 0)}`,
      netList.length === 0 ? 'nets 为空数组，没有 order' : `实际 order = [${actualOrders.map((o) => (o === undefined ? 'undefined' : typeof o === 'number' || typeof o === 'string' ? o : JSON.stringify(o))).join(', ')}]`
    )
  }
  const timeline = asObject(root.timeline)
  const beats = Array.isArray(timeline.netBeats) ? timeline.netBeats : null
  if (!beats) {
    fail('I5-net-order', 'timeline.netBeats 是数组', `${typeOf(timeline.netBeats)}`)
  } else {
    if (beats.length !== netList.length) {
      fail('I5-net-order', `timeline.netBeats.length === nets.length (${netList.length})`, `netBeats.length === ${beats.length}`)
    }
    const misaligned = []
    const paired = Math.min(beats.length, netList.length)
    for (let i = 0; i < paired; i++) {
      const beatNet = asObject(beats[i]).net
      const netName = asObject(netList[i]).name
      if (beatNet !== netName) misaligned.push(`#${i} beat=${JSON.stringify(beatNet)} vs net=${JSON.stringify(netName)}`)
    }
    if (misaligned.length) {
      fail('I5-net-order', 'netBeats[i].net === nets[i].name（顺序一致）', briefList(misaligned))
    }
    const broken = []
    beats.forEach((b, i) => {
      const beat = asObject(b)
      if (!isFiniteNum(beat.fromFrame) || !isFiniteNum(beat.toFrame) || !Number.isInteger(beat.fromFrame) || !Number.isInteger(beat.toFrame) || beat.toFrame <= beat.fromFrame) {
        broken.push(`#${i} [${JSON.stringify(beat.fromFrame)}, ${JSON.stringify(beat.toFrame)}] 不是整数正区间`)
        return
      }
      if (i > 0 && beat.fromFrame !== asObject(beats[i - 1]).toFrame) {
        broken.push(`#${i} fromFrame=${beat.fromFrame} != 上一段 toFrame=${asObject(beats[i - 1]).toFrame}`)
      }
    })
    if (broken.length) {
      fail('I5-net-order', 'netBeats 区间首尾相接、互不重叠、每段 toFrame > fromFrame（帧）', briefList(broken))
    }
  }

  // ── I6：hero 恰好一个 ──────────────────────────────────────────────────
  checked.push('I6-hero')
  const components = Array.isArray(root.components) ? root.components : null
  if (!components) {
    fail('I6-hero', 'components 是数组', `${typeOf(root.components)}`)
  } else {
    const heroes = components.filter((c) => asObject(c).hero === true).length
    if (heroes !== 1) {
      fail('I6-hero', '恰好 1 个 components[].hero === true（承载信号最多的那个）', `${heroes} 个（共 ${components.length} 个器件）`)
    }
  }

  // ── I8：百分比必须带分母 ───────────────────────────────────────────────
  // 契约原文：「每个数字要么有分母，要么是坐标 —— 不带分母的百分比不许出现在 board 里」。
  // 实现：board 的百分比只允许出现在 board.attribution 下，且必须配 trackCount > 0
  // （attributedPct / ambiguousPct 的分母是全部走线长度，trackCount 是这次测量的走线条数，
  //  它是这项测量唯一落盘的分母证据）；board 顶层或其它位置出现 *Pct 一律判红。
  checked.push('I8-denominators')
  const strayPct = []
  const collectStrayPct = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((v, i) => collectStrayPct(v, `${path}[${i}]`))
      return
    }
    if (!isPlainObject(node)) return
    for (const [k, v] of Object.entries(node)) {
      const p = path ? `${path}.${k}` : k
      if (p === 'board.attribution' || p.startsWith('board.attribution.')) continue
      if (/(?:Pct|Percent)$/.test(k)) strayPct.push(p)
      collectStrayPct(v, p)
    }
  }
  collectStrayPct(root, '')
  if (strayPct.length) {
    fail('I8-denominators', '百分比只出现在 board.attribution 下，并配 board.attribution.trackCount 作分母', `裸百分比 ${briefList(strayPct)}`)
  }
  const attribution = asObject(board.attribution)
  const pctKeys = Object.keys(attribution).filter((k) => /(?:Pct|Percent)$/.test(k))
  const denominator = attribution.trackCount
  if (attribution.trackCount === undefined) {
    fail('I8-denominators', 'board.attribution.trackCount 是 > 0 的整数（attributedPct/ambiguousPct 的分母证据）', 'trackCount 缺失')
  } else if (!Number.isInteger(denominator) || denominator <= 0) {
    fail('I8-denominators', 'board.attribution.trackCount 是 > 0 的整数（attributedPct/ambiguousPct 的分母证据）', `trackCount === ${JSON.stringify(denominator)}`)
  }
  for (const k of pctKeys) {
    const v = attribution[k]
    if (!isFiniteNum(v) || v < 0 || v > 100) {
      fail('I8-denominators', `${k} 是 0..100 的有限数（分母 trackCount > 0）`, `${k} = ${JSON.stringify(v)}, trackCount = ${JSON.stringify(denominator)}`)
    }
  }

  return { ok: failures.length === 0, failures, checked }
}

/**
 * 复算几何哈希（与 extract-board.mjs 的算法逐字节一致）：
 * 去掉 `board.generatedAt` 与 `board.sourceRun` 后对 JSON 字符串做 sha256，取前 16 位十六进制。
 * 用途：判断 `video/public/reel/` 里的正式文件是不是「同一份输入的最新提取」。
 */
export function geometryHashOf(data) {
  const clone = JSON.parse(JSON.stringify(data))
  if (isPlainObject(clone.board)) {
    delete clone.board.generatedAt
    delete clone.board.sourceRun
  }
  return createHash('sha256').update(JSON.stringify(clone)).digest('hex').slice(0, 16)
}

/** 出片下限：片子里必须真的有线可点亮。每条都写清分母。 */
export function checkThresholds(data) {
  const failures = []
  const board = asObject(asObject(data).board)
  const attribution = asObject(board.attribution)
  const traceCount = asArray(asObject(data).traces).length

  const pct = attribution.attributedPct
  if (!isFiniteNum(pct)) {
    failures.push({
      id: 'T1-attribution',
      expected: `board.attribution.attributedPct >= ${MIN_ATTRIBUTION_PCT}（分母：board.attribution.trackCount 条走线，按长度加权）`,
      actual: `attributedPct = ${JSON.stringify(pct)}（trackCount = ${JSON.stringify(attribution.trackCount)}）`,
    })
  } else if (pct < MIN_ATTRIBUTION_PCT) {
    failures.push({
      id: 'T1-attribution',
      expected: `attributedPct >= ${MIN_ATTRIBUTION_PCT}%`,
      actual: `attributedPct = ${pct}%（分母：${JSON.stringify(attribution.trackCount)} 条走线长度加权；ambiguous ${JSON.stringify(attribution.ambiguousPct)}%）`,
    })
  }

  const routed = board.routedNetCount
  if (!Number.isInteger(routed) || routed < MIN_ROUTED_NETS) {
    failures.push({
      id: 'T2-routed-nets',
      expected: `board.routedNetCount >= ${MIN_ROUTED_NETS}（分母：board.netCount = ${JSON.stringify(board.netCount)} 个网表网络）`,
      actual: `routedNetCount = ${JSON.stringify(routed)}（有真实走线的网络数）`,
    })
  }

  if (traceCount < MIN_TRACES) {
    failures.push({
      id: 'T3-trace-count',
      expected: `traces.length >= ${MIN_TRACES} 条合并折线（不是 ${JSON.stringify(attribution.trackCount)} 条原始线段）`,
      actual: `traces.length = ${traceCount}`,
    })
  }

  return failures
}

// ── 输入定位 ──────────────────────────────────────────────────────────────

/** 默认目标：`video/public/reel/*.json` 里 mtime 最新的那份。 */
function latestReelJson() {
  if (!existsSync(PUBLIC_DIR) || !statSync(PUBLIC_DIR).isDirectory()) return null
  const candidates = []
  for (const name of readdirSync(PUBLIC_DIR)) {
    if (!/\.json$/i.test(name)) continue
    const path = join(PUBLIC_DIR, name)
    const st = statSync(path)
    if (st.isFile()) candidates.push({ path, mtimeMs: st.mtimeMs })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : 1))
  return candidates[0].path
}

/** 展示用路径：仓库内用相对路径，仓库外保留调用者给的名字（运行期输出，不写进源码）。 */
function displayPath(path) {
  const rel = relative(REPO, path)
  return rel && !rel.startsWith('..') && !rel.includes(`..${sep}`) ? rel.replace(/\\/g, '/') : path
}

// ── 确定性检查（唯一会起子进程的地方） ───────────────────────────────────

/**
 * 把 extract-board.mjs 对同一个 run 跑两次（--out 指向临时目录），比较两次的 geometryHash；
 * 再把它与正式 JSON 的复算哈希对齐，确认公开文件没被手改或过期。
 *
 * @returns {{failures: object[], envIssues: object[], runs: number, hashes: object}}
 */
function checkDeterminism(data, shippedFile) {
  const failures = []
  const envIssues = []
  const env = (message) => envIssues.push({ id: 'I7-determinism', message })
  const result = { failures, envIssues, runs: 0, hashes: {} }

  const board = asObject(asObject(data).board)
  const sourceRun = board.sourceRun
  if (typeof sourceRun !== 'string' || !sourceRun) {
    env('board.sourceRun 缺失或不是字符串，无法定位 out/<run> 复跑')
    return result
  }
  result.hashes.sourceRun = sourceRun
  if (!existsSync(EXTRACT)) {
    env(`找不到提取器 ${displayPath(EXTRACT)}`)
    return result
  }
  const runDir = join(REPO, 'out', sourceRun)
  if (!existsSync(runDir) || !statSync(runDir).isDirectory()) {
    env(`run 目录不存在：out/${sourceRun}（来源 board.sourceRun；out/ 会被 cleanup 轮转，这属于输入缺失）`)
    return result
  }

  let tmp
  try {
    tmp = mkdtempSync(join(tmpdir(), 'reel-gate-'))
  } catch (e) {
    env(`建不了临时目录：${e.message}`)
    return result
  }

  try {
    const runOnce = (tag) => {
      const outPath = join(tmp, `${board.slug || 'board'}-${tag}.json`)
      let stdout = ''
      try {
        stdout = execFileSync(process.execPath, [EXTRACT, '--run', runDir, '--out', outPath], {
          cwd: REPO,
          encoding: 'utf8',
          timeout: 180000,
          maxBuffer: 64 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (e) {
        const stderr = String(e.stderr || '').trim()
        if (typeof e.status === 'number') {
          // 提取器自己的退出码：1 = 数据不达标（归属率/结构变了），2 = 它的环境问题。
          if (e.status === 1) {
            failures.push({
              id: 'I7-determinism',
              expected: '同一 run 连续两次提取都成功（归属率 >=95%、有 Track 段）',
              actual: `第 ${tag} 次提取退出码 1：${stderr.slice(0, 300) || '(无 stderr)'}`,
            })
          } else {
            env(`第 ${tag} 次提取退出码 ${e.status}：${stderr.slice(0, 300) || '(无 stderr)'}`)
          }
        } else {
          env(`第 ${tag} 次提取没能执行：${e.code || e.message}`)
        }
        return null
      }
      let report
      try {
        report = JSON.parse(stdout)
      } catch (e) {
        env(`第 ${tag} 次提取的 stdout 不是 JSON（${e.message}）：${stdout.slice(0, 200)}`)
        return null
      }
      if (typeof report.geometryHash !== 'string' || !/^[0-9a-f]{16}$/.test(report.geometryHash)) {
        env(`第 ${tag} 次提取没给出合法的 geometryHash：${JSON.stringify(report.geometryHash)}`)
        return null
      }
      if (!existsSync(outPath)) {
        env(`第 ${tag} 次提取的 --out 文件没写出来：${basename(outPath)}`)
        return null
      }
      return report.geometryHash
    }

    const hashA = runOnce('a')
    if (hashA === null) return result
    const hashB = runOnce('b')
    if (hashB === null) return result
    result.runs = 2
    result.hashes.runA = hashA
    result.hashes.runB = hashB

    if (hashA !== hashB) {
      failures.push({
        id: 'I7-determinism',
        expected: '同一输入两次提取的 geometryHash 逐字节一致（忽略 generatedAt/sourceRun）',
        actual: `第一次 ${hashA} ≠ 第二次 ${hashB}`,
      })
    }

    const shipped = geometryHashOf(data)
    result.hashes.shipped = shipped
    if (shipped !== hashA) {
      failures.push({
        id: 'I7-determinism',
        expected: `正式 JSON 的复算几何哈希 === 最新提取 (${hashA})`,
        actual: `${displayPath(shippedFile)} 复算得到 ${shipped} —— 文件过期或被手改过`,
      })
    }
    return result
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true })
      result.tempCleaned = true
    } catch (e) {
      // 临时目录删不掉不影响结论，但必须说出来（不许沉默）。
      result.tempCleaned = false
      console.error(`[reel-gate] ! 临时目录没删掉（${tmp}）：${e.message}`)
    }
  }
}

// ── --self-test：证明闸门会红 ─────────────────────────────────────────────

/**
 * 读真实 JSON，在内存里构造 4 份坏样本；每份都必须被纯校验函数抓到对应不变量。
 * 同时要求真实样本本身是绿的 —— 一个「见谁都红」的校验器也能通过「4 份都被抓到」，
 * 那不是闸门，是坏掉的闸门。
 */
function runSelfTest(file, data) {
  const good = validateReel(data)
  if (!good.ok) {
    for (const f of good.failures) {
      console.error(`[reel-gate] ✗ self-test 真实样本 ${f.id}：期望 ${f.expected}；实际 ${f.actual}`)
    }
    console.error('[reel-gate] ✗ self-test 失败：真实 JSON 本身没过纯校验，无法用它造坏样本')
    printSummary({ gate: 'board-reel', selfTest: true, ok: false, file: displayPath(file), exit: 1 })
    return 1
  }

  const clone = () => JSON.parse(JSON.stringify(data))
  const samples = []

  {
    const bad = clone()
    if (isPlainObject(bad.outline)) delete bad.outline.outer
    else bad.outline = {}
    samples.push({ name: '① 删掉 outline.outer', expect: 'I1-outline', data: bad })
  }
  {
    const bad = clone()
    bad.traces = []
    samples.push({ name: '② traces 清空', expect: 'I3-traces', data: bad })
  }
  {
    const bad = clone()
    const nets = Array.isArray(bad.nets) ? bad.nets : []
    if (nets.length) delete nets[Math.floor(nets.length / 2)].order
    else bad.nets = []
    samples.push({ name: '③ 挖掉 nets[i].order', expect: 'I5-net-order', data: bad })
  }
  {
    const bad = clone()
    const comps = Array.isArray(bad.components) ? bad.components : []
    if (comps.length >= 2) {
      for (const c of comps) if (isPlainObject(c)) c.hero = false
      comps[0].hero = true
      comps[1].hero = true
    } else if (comps.length === 1) {
      comps[0].hero = true
      comps.push({ ...comps[0], designator: `${comps[0].designator || 'U1'}_dup`, hero: true })
      bad.components = comps
    } else {
      bad.components = [{ designator: 'U1', hero: true }, { designator: 'U2', hero: true }]
    }
    samples.push({ name: '④ 造两个 hero', expect: 'I6-hero', data: bad })
  }

  const report = []
  let allCaught = true
  for (const sample of samples) {
    let result
    try {
      result = validateReel(sample.data)
    } catch (e) {
      // 校验器自己崩了也算「没抓到」，必须报出来而不是当成通过。
      allCaught = false
      report.push({ name: sample.name, caught: false, error: e.message })
      console.error(`[reel-gate] ✗ ${sample.name}：纯校验函数抛异常 ${e.message}`)
      continue
    }
    const ids = [...new Set(result.failures.map((f) => f.id))]
    const caught = !result.ok && result.failures.length > 0 && ids.includes(sample.expect)
    if (!caught) {
      allCaught = false
      console.error(
        `[reel-gate] ✗ ${sample.name}：期望被抓到 ${sample.expect}，实际失败项 = ${ids.length ? ids.join(', ') : '(无，校验器返回通过)'}`
      )
    }
    report.push({ name: sample.name, caught, caughtBy: ids })
  }

  if (allCaught) {
    console.error(`[reel-gate] OK  --self-test：真实样本绿；4 份坏样本全部被抓到（${report.map((r) => r.caughtBy.join('+')).join(' / ')}）`)
  }
  const exit = allCaught ? 0 : 1
  printSummary({
    gate: 'board-reel',
    selfTest: true,
    ok: allCaught,
    file: displayPath(file),
    goodSample: { failures: 0, checked: good.checked.length },
    samples: report,
    exit,
  })
  return exit
}

// ── 主流程 ────────────────────────────────────────────────────────────────

function printSummary(summary) {
  console.log(JSON.stringify(summary))
}

function parseArgs(argv) {
  const args = { file: null, selfTest: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') args.help = true
    else if (a === '--self-test') args.selfTest = true
    else if (a === '--file') {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error('--file 需要一个路径参数')
      args.file = v
    } else if (a.startsWith('--file=')) {
      const v = a.slice('--file='.length)
      if (!v) throw new Error('--file= 后面需要一个路径')
      args.file = v
    } else if (a.startsWith('-')) throw new Error(`未知参数 ${a}`)
    else throw new Error(`多余的位置参数 ${a}（用 --file <path> 指定要检查的 JSON）`)
  }
  return args
}

function main(argv) {
  let args
  try {
    args = parseArgs(argv)
  } catch (e) {
    console.error(`[reel-gate] ${e.message}`)
    console.error(USAGE)
    return 2
  }
  if (args.help) {
    console.log(USAGE)
    return 0
  }

  const target = args.file ? resolve(process.cwd(), args.file) : latestReelJson()
  if (!target) {
    console.error('[reel-gate] 找不到可检查的 JSON：video/public/reel/ 下没有 *.json，也没有给 --file')
    return 2
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    console.error(`[reel-gate] 文件不存在：${args.file || target}`)
    return 2
  }

  let text
  try {
    text = readFileSync(target, 'utf8')
  } catch (e) {
    console.error(`[reel-gate] 读不了 ${displayPath(target)}：${e.message}`)
    return 2
  }
  let data
  try {
    data = JSON.parse(text)
  } catch (e) {
    // 解析失败是「这个产物坏了」，不是环境问题。不许 `catch {}` 吞掉当成通过。
    const failure = { id: 'J0-json', expected: '顶层是合法 JSON', actual: e.message }
    console.error(`[reel-gate] ✗ ${failure.id}：期望 ${failure.expected}；实际 ${failure.actual}（${displayPath(target)}）`)
    printSummary({ gate: 'board-reel', ok: false, file: displayPath(target), failures: 1, envIssues: 0, exit: 1 })
    return 1
  }

  if (args.selfTest) return runSelfTest(target, data)

  // 1) 8 条不变量（I7 除外 —— 它要起子进程，单独做）
  const validation = validateReel(data)
  const failures = [...validation.failures]
  const checked = [...validation.checked]

  // 2) 出片门槛
  failures.push(...checkThresholds(data))
  checked.push('T1-attribution', 'T2-routed-nets', 'T3-trace-count')

  // 3) 确定性（I7）
  const determinism = checkDeterminism(data, target)
  failures.push(...determinism.failures)
  if (determinism.runs === 2) checked.push('I7-determinism')

  const failedIds = [...new Set(failures.map((f) => f.id))]
  for (const f of failures) {
    console.error(`[reel-gate] ✗ ${f.id}：期望 ${f.expected}；实际 ${f.actual}`)
  }
  for (const issue of determinism.envIssues) {
    console.error(`[reel-gate] ! ${issue.id}：没能测量 —— ${issue.message}`)
  }

  const ok = failures.length === 0 && determinism.envIssues.length === 0
  const exit = failures.length > 0 ? 1 : determinism.envIssues.length > 0 ? 2 : 0
  const board = asObject(data.board)
  const attribution = asObject(board.attribution)

  if (ok) {
    console.error(
      `[reel-gate] OK  不变量 ${checked.filter((id) => id.startsWith('I')).length} 条 / 门槛 3 条 / 确定性 2 次提取 全过 —— ` +
        `归属 ${attribution.attributedPct}%（${attribution.trackCount} 条走线）、${board.routedNetCount} 个网络有铜、${asArray(data.traces).length} 条折线`
    )
  }

  printSummary({
    gate: 'board-reel',
    ok,
    file: displayPath(target),
    sourceRun: board.sourceRun ?? null,
    checked,
    failed: failedIds,
    failures: failures.length,
    envIssues: determinism.envIssues.length,
    metrics: {
      attributedPct: attribution.attributedPct ?? null,
      attributionDenominatorTracks: attribution.trackCount ?? null,
      ambiguousPct: attribution.ambiguousPct ?? null,
      routedNetCount: board.routedNetCount ?? null,
      netCount: board.netCount ?? null,
      traces: asArray(data.traces).length,
    },
    determinism: {
      runs: determinism.runs,
      geometryHash: determinism.hashes.runA ?? null,
      shippedMatchesFresh: determinism.runs === 2 ? determinism.hashes.shipped === determinism.hashes.runA : null,
      tempCleaned: determinism.tempCleaned ?? null,
    },
    exit,
  })
  return exit
}

// ── 入口：被 import 时只导出函数，不跑检查 ───────────────────────────────

function isMainModule() {
  const argv1 = process.argv[1]
  if (!argv1) return false
  try {
    const a = resolve(argv1)
    const b = resolve(fileURLToPath(import.meta.url))
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
  } catch {
    return false
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2))
