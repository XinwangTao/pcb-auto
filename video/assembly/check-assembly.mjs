#!/usr/bin/env node
/**
 * 外壳 + 装配章的验收闸门：证明 `manifest.json + frames/ + assembly-chapter.mp4`
 * 这一套值得交给总片去剪，而不是只看文件名存不存在。
 *
 * 为什么需要它：逐帧抓帧 + ffmpeg 编码这条链路上，最糟的失败不是报错，而是
 * 「出来一份看起来正常的片子」—— 黑帧、整段静止、帧数掉了、E4 根本没跑成透明。
 * 这四类都不会让 ffmpeg 退出码非零。所以闸门不读人的结论，只读**字节**：
 *   - 每一帧 PNG 的 sha256 与 manifest 对账（帧序列没被替换/截断/重排）；
 *   - mp4 用 ffprobe 读容器参数，再用 ffmpeg 解成 rawvideo **逐帧重新量**；
 *   - E4 透明段用两组像素度量证明（判据、分母、量法都写死在本文件里，可复算）：
 *       (a) 同帧 A/B：同一帧、只改前壳不透明度（0.15 vs 强制 1.0）→ 整帧结构能量比；
 *       (b) 开孔区 vs 实体壳对照区：5 个开孔圆盘内平均 |Laplacian| / 6 个对照区中位数。
 *
 * 用法（一行）：
 *   node video/assembly/check-assembly.mjs [--dir <video/assembly>] [--self-test]
 *
 * 退出码（仓库契约，别让它兼职）：
 *   0 = 通过（所有判据都真的量过且都过）
 *   1 = 发现了失败（产物/读数不达标）
 *   2 = 环境或输入缺失（缺 manifest / 缺 ffmpeg / 缺 mp4 —— 不是数据错）
 *
 * 零依赖：只用 node: 内置模块；ffmpeg/ffprobe 从 PATH 或 FFMPEG/FFPROBE 环境变量找。
 * 只读：不写任何文件（--self-test 只在内存里造反例）。
 *
 * @module pcb-auto/video/assembly/check-assembly
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** ── 期望值（与 capture-assembly.py / assembly-scene.html 的时间轴一致）────── */
export const SCHEMA_ID = 'pcb-auto.assembly-chapter/1'
export const EXPECTED = Object.freeze({
  frames: 390,
  width: 1080,
  height: 1920,
  fps: 30,
  buffer: [720, 1280],
  marks: ['e1From', 'e2From', 'e3From', 'e4From', 'e5From', 'teaseFrom'],
  covers: ['assembly-chapter-cover.png', 'cover-xray.png', 'cover-exploded.png'],
})

/**
 * 判据阈值。每一条都写了「量的是什么、分母是什么」。
 * 括号里是 2026-11-30 实测值（见 README §实测）。
 */
export const T = Object.freeze({
  minFrameMean: 6,              // 黑帧：整帧 8bit 灰度均值下限（0..255），分母 = 全部 390 帧
  deadAirDiff: 0.006,           // 死气：与 6 帧前的平均灰度差 / 255 < 0.006 视为「这一帧没动」
  deadAirLookback: 6,
  deadAirRunMax: 20,            // 连续死气段最长允许帧数（20 帧 @30fps = 0.67 s）
  holeDetailMin: 10,            // 开孔区细节下限：圆盘内平均 |Laplacian|（8bit），分母 = 5 个开孔
  holeVsControl: 2.5,           // 开孔细节中位数 / 实体壳对照区中位数（分母 = 5 孔 / 6 对照）
  holePassCount: 4,             // 5 个开孔里至少 4 个 >= 2× 对照中位数
  holePassRatio: 2.0,
  abEnergyRatio: 1.35,          // 同帧 A/B：X-ray 整帧结构能量 / 实体整帧结构能量
  abMeanDelta: 2.0,             // 同帧 A/B：整帧灰度均值差（8bit，0..255）
  e4e3EnergyRatio: 1.10,        // E4 段 / E3 段 结构能量中位数比
  e4e3MeanDelta: 2.0,           // E4 段 / E3 段 灰度均值中位数差（8bit）
  rotE1: [300, 360],            // E1 绕 Y 轴总转角（度）
  rotE3: [240, 300],            // E3 绕 Y 轴总转角（度）
  xrayOpacity: 0.15,            // E4 前壳目标不透明度
  gapMinMM: 8,                  // E1 相邻件最小间隙下限（mm）
  energyStep: 2,                // 结构能量采样步长（px）：1080×1920 → 540×960 网格
})

/** 规则 id（失败时打到报告里；--self-test 按 id 断言坏读数被抓到） */
export const RULES = Object.freeze({
  manifest: 'manifest-shape',
  frameCount: 'frame-count',
  frameIntegrity: 'frame-integrity',
  mp4Props: 'mp4-props',
  blackFrame: 'no-black-frame',
  deadAir: 'no-dead-air',
  e4Segment: 'e4-vs-e3-differs',
  xrayAB: 'e4-xray-ab',
  e4Holes: 'e4-openings-detailed',
  determinism: 'deterministic-recapture',
  timeline: 'timeline-invariants',
  covers: 'covers',
})

const USAGE = '用法: node video/assembly/check-assembly.mjs [--dir <video/assembly>] [--self-test]\n' +
  '退出码: 0 通过 / 1 发现失败 / 2 环境或输入缺失'

class EnvError extends Error {}

// ── 小工具 ────────────────────────────────────────────────────────────────
const round = (v, n = 3) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(n)) : v)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isInt = (v) => Number.isInteger(v)
const fmt = (v, n = 2) => (isNum(v) ? v.toFixed(n) : String(v))
/** '30/1' → 30；'30000/1001' → 29.97；不是分数就 Number()。 */
const parseRate = (rate) => {
  if (typeof rate === 'number') return rate
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(String(rate || ''))
  if (m) return Number(m[1]) / Number(m[2])
  return Number(rate)
}

const median = (arr) => {
  const v = arr.filter(isNum).sort((a, b) => a - b)
  if (!v.length) return null
  const m = v.length >> 1
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}
const mean = (arr) => {
  const v = arr.filter(isNum)
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

function findBin(envKey, name) {
  const fromEnv = process.env[envKey]
  if (fromEnv && existsSync(fromEnv)) return fromEnv
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  for (const dir of (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    for (const ext of exts) {
      const p = join(dir, name + ext)
      if (existsSync(p)) return p
    }
  }
  return null
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/** PNG 尺寸直接从 IHDR 读（不解码）：宽高是 16..23 字节的大端 uint32。 */
function pngSize(buf) {
  if (!buf || buf.length < 24) return null
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

// ── ffprobe：容器参数 ─────────────────────────────────────────────────────
function ffprobeJson(ffprobe, file) {
  const r = spawnSync(ffprobe, ['-v', 'error', '-show_entries',
    'stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_frames,pix_fmt,' +
    'color_range,color_space,color_primaries,color_transfer,profile,level:format=duration,size,format_name',
    '-of', 'json', file], { encoding: 'utf8', maxBuffer: 8 << 20 })
  if (r.error) return { error: String(r.error.message || r.error) }
  if (r.status !== 0) return { error: ((r.stderr || '') + '').slice(-800) || 'ffprobe exit ' + r.status }
  try {
    return JSON.parse(r.stdout)
  } catch (e) {
    return { error: 'ffprobe JSON 解析失败: ' + e.message }
  }
}

// ── 像素度量 ──────────────────────────────────────────────────────────────
const lumaAt = (frame, W, x, y) => {
  const i = (y * W + x) * 3
  return frame[i] * 0.299 + frame[i + 1] * 0.587 + frame[i + 2] * 0.114
}

/** 圆盘内平均 |Laplacian|（4 邻域，1px 步长）——「这一小块有没有可测细节」的度量。 */
function discDetail(frame, W, H, cx, cy, r) {
  const x0 = Math.max(1, Math.floor(cx - r) - 1)
  const x1 = Math.min(W - 2, Math.ceil(cx + r) + 1)
  const y0 = Math.max(1, Math.floor(cy - r) - 1)
  const y1 = Math.min(H - 2, Math.ceil(cy + r) + 1)
  if (x1 - x0 < 3 || y1 - y0 < 3) return { detail: null, px: 0 }
  let sum = 0
  let n = 0
  const r2 = r * r
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy > r2) continue
      const L = lumaAt(frame, W, x, y)
      const lap = 4 * L - lumaAt(frame, W, x - 1, y) - lumaAt(frame, W, x + 1, y)
        - lumaAt(frame, W, x, y - 1) - lumaAt(frame, W, x, y + 1)
      sum += Math.abs(lap)
      n++
    }
  }
  return n >= 12 ? { detail: sum / n, px: n } : { detail: null, px: n }
}

/**
 * E4 中段帧的开孔/对照区细节。
 * 分母：5 个开孔（3 按键孔 + 声孔 + LED 导光孔）与 6 个实体壳对照区。
 * keypoints 给的是视口 px（720×1280），成片是 1080×1920 → 乘 scale 再量。
 */
function measureOpenings(frame, W, H, kp, frameIndex) {
  if (!kp || !Array.isArray(kp.holes) || !kp.holes.length) return null
  const scale = W / (kp.viewport && kp.viewport[0] ? kp.viewport[0] : 720)
  const holes = kp.holes.map((h) => {
    const r = Math.max(2, (h.r || 4) * scale)
    return { name: h.name, x: h.x * scale, y: h.y * scale, r_px: round(r, 3), ...discDetail(frame, W, H, h.x * scale, h.y * scale, r) }
  })
  const rMed = median(holes.map((h) => h.r_px)) ?? 4
  const controls = (kp.controls || []).map((c) => ({
    name: c.name, x: c.x * scale, y: c.y * scale, r_px: round(rMed, 3),
    ...discDetail(frame, W, H, c.x * scale, c.y * scale, rMed),
  }))
  const hv = holes.map((h) => h.detail)
  const cv = controls.map((c) => c.detail)
  const hm = median(hv)
  const cm = median(cv)
  const passCount = holes.filter((h) => isNum(h.detail) && isNum(cm) && cm > 0 && h.detail >= T.holePassRatio * cm).length
  return {
    frameIndex, scale: round(scale, 4),
    holes: holes.map((h) => ({ name: h.name, r_px: h.r_px, detail: round(h.detail, 3), px: h.px })),
    controls: controls.map((c) => ({ name: c.name, r_px: c.r_px, detail: round(c.detail, 3), px: c.px })),
    holeDetailMedian: round(hm, 3),
    controlDetailMedian: round(cm, 3),
    ratio: isNum(hm) && isNum(cm) && cm !== 0 ? round(hm / cm, 3) : null,
    passCount, holesTotal: holes.length, controlsTotal: controls.length,
  }
}

/**
 * 流式解码：逐帧算 mean / energy / motion（相对 6 帧前），E4 中段帧额外算开孔细节。
 * 不把整段 rawvideo 读进内存：固定一个 frameBytes 缓冲反复填。
 */
function decodeFrames(ffmpeg, mp4, W, H, midFrame, keypoints) {
  return new Promise((resolvePromise) => {
    const frameBytes = W * H * 3
    const S = T.energyStep
    const GW = Math.floor((W - 1) / S) + 1
    const GH = Math.floor((H - 1) / S) + 1
    const out = { means: [], energies: [], motion: [], count: 0, midDetail: null, errors: [] }
    let frameBuf = Buffer.allocUnsafe(frameBytes)
    let filled = 0
    let idx = 0
    const maxRing = T.deadAirLookback
    const ring = new Array(maxRing).fill(null)

    const processFrame = (frame) => {
      const luma = new Uint8Array(GW * GH)
      let sum = 0
      for (let gy = 0; gy < GH; gy++) {
        const sy = gy * S
        const row = gy * GW
        for (let gx = 0; gx < GW; gx++) {
          const i = (sy * W + gx * S) * 3
          const L = frame[i] * 0.299 + frame[i + 1] * 0.587 + frame[i + 2] * 0.114
          luma[row + gx] = L
          sum += L
        }
      }
      out.means.push(sum / (GW * GH))

      let dsum = 0
      let dn = 0
      for (let gy = 0; gy < GH; gy++) {
        const row = gy * GW
        for (let gx = 0; gx < GW - 1; gx++) { dsum += Math.abs(luma[row + gx + 1] - luma[row + gx]); dn++ }
      }
      for (let gy = 0; gy < GH - 1; gy++) {
        const row = gy * GW
        for (let gx = 0; gx < GW; gx++) { dsum += Math.abs(luma[row + GW + gx] - luma[row + gx]); dn++ }
      }
      out.energies.push(dsum / dn)

      const prev = ring[idx % maxRing]
      if (prev) {
        let c = 0
        for (let i = 0; i < luma.length; i++) c += Math.abs(luma[i] - prev[i])
        out.motion.push(c / luma.length / 255)
      } else {
        out.motion.push(null)
      }
      ring[idx % maxRing] = luma

      if (idx === midFrame) out.midDetail = measureOpenings(frame, W, H, keypoints, idx)
      idx++
      out.count = idx
    }

    const cp = spawn(ffmpeg, ['-v', 'error', '-i', mp4, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] })
    cp.stdout.on('data', (chunk) => {
      let off = 0
      while (off < chunk.length) {
        const n = Math.min(frameBytes - filled, chunk.length - off)
        chunk.copy(frameBuf, filled, off, off + n)
        filled += n
        off += n
        if (filled === frameBytes) { processFrame(frameBuf); filled = 0 }
      }
    })
    cp.stderr.on('data', (b) => {
      const s = String(b).trim()
      if (s) out.errors.push(s.slice(0, 400))
    })
    cp.on('error', (e) => { out.errors.push(String(e && e.message || e)); resolvePromise(out) })
    cp.on('close', (code) => {
      if (code !== 0) out.errors.push('ffmpeg decode exit ' + code)
      resolvePromise(out)
    })
  })
}

// ── 读现场（唯一碰文件系统的部分）──────────────────────────────────────
async function loadReadings(dir, opts = {}) {
  const manifestPath = join(dir, 'manifest.json')
  const framesDir = join(dir, 'frames')
  const mp4Path = join(dir, 'assembly-chapter.mp4')
  if (!existsSync(manifestPath)) throw new EnvError('找不到 ' + manifestPath)
  if (!existsSync(framesDir)) throw new EnvError('找不到帧目录 ' + framesDir)
  if (!existsSync(mp4Path)) throw new EnvError('找不到成片 ' + mp4Path)

  const ffmpeg = opts.ffmpeg || findBin('FFMPEG', 'ffmpeg')
  const ffprobe = opts.ffprobe || findBin('FFPROBE', 'ffprobe')
  if (!ffmpeg) throw new EnvError('PATH / FFMPEG 里找不到 ffmpeg（解码要用）')
  if (!ffprobe) throw new EnvError('PATH / FFPROBE 里找不到 ffprobe（读容器参数要用）')

  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    throw new Error('manifest.json 解析失败：' + e.message)
  }

  // 帧文件：逐个读 → sha256 + IHDR 尺寸（只留必要字段，不存整帧）
  const frameFiles = readdirSync(framesDir).filter((f) => /^f\d{4}\.png$/.test(f)).sort()
  const frameHashes = []
  for (const name of frameFiles) {
    const buf = readFileSync(join(framesDir, name))
    const sz = pngSize(buf)
    frameHashes.push({ name, bytes: buf.length, sha256: sha256(buf), w: sz ? sz.w : null, h: sz ? sz.h : null })
  }

  // 封面：尺寸 + sha256
  const covers = {}
  for (const name of EXPECTED.covers) {
    const p = join(dir, name)
    if (!existsSync(p)) { covers[name] = { exists: false }; continue }
    const buf = readFileSync(p)
    const sz = pngSize(buf)
    covers[name] = { exists: true, bytes: buf.length, sha256: sha256(buf), w: sz ? sz.w : null, h: sz ? sz.h : null }
  }

  const video = ffprobeJson(ffprobe, mp4Path)
  const marks = (manifest && manifest.marks) || {}
  const kp = (manifest && manifest.page && manifest.page.keypoints) || null
  const midFrame = isInt(marks.teaseFrom) ? marks.teaseFrom : T.holeDetailMin === 0 ? 0 : 285

  const stats = await decodeFrames(ffmpeg, mp4Path, EXPECTED.width, EXPECTED.height, midFrame, kp)

  return {
    dir, manifestPath, framesDir, mp4Path,
    manifest, video, frameFiles, frameHashes, covers, frameStats: stats,
    env: { ffmpeg, ffprobe },
  }
}

// ── 判定（纯函数：给读数 → 失败清单）────────────────────────────────────
export function evaluate(R) {
  const failures = []
  const facts = {}
  const fail = (rule, msg) => failures.push({ rule, msg })
  const guard = (rule, fn) => {
    try {
      const msg = fn()
      if (msg) fail(rule, msg)
    } catch (e) {
      fail(rule, '内部错误：' + (e && e.message ? e.message : String(e)))
    }
  }
  const M = (R && R.manifest) || {}
  const V = (R && R.video) || {}
  const F = (R && R.frameStats) || { means: [], energies: [], motion: [], count: 0 }
  const ed = M.editor || {}
  const marks = M.marks || {}
  const nFrames = isInt(M.frames) ? M.frames : 0
  const phases = {}
  for (const ph of ['E1', 'E2', 'E3', 'E4', 'E5']) {
    const e = ed[ph]
    phases[ph] = e && isInt(e.from) && isInt(e.to) ? [e.from, e.to] : null
  }

  // 1. manifest 结构 + 总片排版要的 marks / editor
  guard(RULES.manifest, () => {
    if (M.schema !== SCHEMA_ID) return `manifest.schema 应为 ${SCHEMA_ID}，实际 ${M.schema}`
    if (!isInt(M.frames) || M.frames <= 0) return `manifest.frames 不是正整数帧号：${M.frames}`
    if (M.width !== EXPECTED.width || M.height !== EXPECTED.height) {
      return `manifest.width/height 应为 ${EXPECTED.width}×${EXPECTED.height}，实际 ${M.width}×${M.height}`
    }
    if (M.fps !== EXPECTED.fps) return `manifest.fps 应为 ${EXPECTED.fps}，实际 ${M.fps}`
    for (const k of EXPECTED.marks) {
      if (!isInt(marks[k])) return `manifest.marks.${k} 必须是整数帧号，实际 ${JSON.stringify(marks[k])}`
      if (marks[k] < 0 || marks[k] >= M.frames) return `manifest.marks.${k}=${marks[k]} 越界（0..${M.frames - 1}）`
    }
    const order = ['e1From', 'e2From', 'e3From', 'e4From', 'e5From']
    for (let i = 1; i < order.length; i++) {
      if (!(marks[order[i]] > marks[order[i - 1]])) return `marks 不是递增：${order[i - 1]}=${marks[order[i - 1]]} → ${order[i]}=${marks[order[i]]}`
    }
    if (!(marks.teaseFrom > marks.e4From && marks.teaseFrom < marks.e5From)) {
      return `marks.teaseFrom=${marks.teaseFrom} 不在 E4 区段 (${marks.e4From}, ${marks.e5From}) 内`
    }
    for (const ph of ['E1', 'E2', 'E3', 'E4', 'E5']) {
      const e = ed[ph]
      if (!e) return `manifest.editor 缺 ${ph}`
      if (!isInt(e.from) || !isInt(e.to) || !(e.to > e.from)) return `manifest.editor.${ph} 的 from/to 不合法：${JSON.stringify(e.from)}→${JSON.stringify(e.to)}`
      if (!e.cameraFrom || !e.cameraTo) return `manifest.editor.${ph} 缺机位参数 cameraFrom/cameraTo`
      if (!Array.isArray(e.ghostOpacity)) return `manifest.editor.${ph} 缺 ghostOpacity`
    }
    if (phases.E1 && marks.e1From !== phases.E1[0]) return `marks.e1From=${marks.e1From} 与 editor.E1.from=${phases.E1[0]} 不一致`
    const pr = M.probe || {}
    if (pr.ok !== 6 || pr.total !== 6) return `开孔对位探针应 6/6，实际 ${pr.ok}/${pr.total}`
    const gp = M.explodeGaps || {}
    if (!isNum(gp.minGap) || gp.minGap < T.gapMinMM) return `E1 相邻件最小间隙应 ≥ ${T.gapMinMM} mm，实际 ${gp.minGap} mm`
    return null
  })

  // 2. 帧数：manifest / 磁盘 / 容器 / 实际解码 四处必须一致
  guard(RULES.frameCount, () => {
    if (M.frames !== EXPECTED.frames) return `manifest.frames 应为 ${EXPECTED.frames}，实际 ${M.frames}`
    if (!Array.isArray(M.sha256)) return 'manifest.sha256 缺失（每帧哈希）'
    if (M.sha256.length !== M.frames) return `manifest.sha256 条数 ${M.sha256.length} ≠ frames ${M.frames}`
    const files = (R && R.frameFiles) || []
    if (files.length !== M.frames) return `磁盘帧数 ${files.length} ≠ manifest.frames ${M.frames}`
    const vs = ((V && V.streams) || []).find((s) => s.codec_type === 'video') || {}
    if (isNum(vs.nb_frames) || /^\d+$/.test(String(vs.nb_frames))) {
      const nb = Number(vs.nb_frames)
      if (nb !== M.frames) return `mp4 nb_frames ${nb} ≠ manifest.frames ${M.frames}`
    }
    if (F.count !== M.frames) return `实际解码帧数 ${F.count} ≠ manifest.frames ${M.frames}`
    const bad = files.filter((_, i) => !/^f\d{4}\.png$/.test(files[i]) || Number(files[i].slice(1, 5)) !== i)
    if (bad.length) return `帧文件名不连续（应 f0000..f${String(M.frames - 1).padStart(4, '0')}），例如 ${bad.slice(0, 3)}`
    return null
  })

  // 3. 帧字节完整性：每个 PNG 的 sha256 与 manifest 对账 + 尺寸
  guard(RULES.frameIntegrity, () => {
    const list = Array.isArray(M.sha256) ? M.sha256 : []
    const onDisk = new Map(((R && R.frameHashes) || []).map((f) => [f.name, f]))
    let bad = 0
    let firstBad = null
    for (const rec of list) {
      const f = onDisk.get(rec.name)
      if (!f) { bad++; firstBad = firstBad || `${rec.name} 不在磁盘上`; continue }
      if (f.sha256 !== rec.sha256) { bad++; firstBad = firstBad || `${rec.name} sha256 不符`; continue }
      if (f.w !== EXPECTED.buffer[0] || f.h !== EXPECTED.buffer[1]) {
        bad++; firstBad = firstBad || `${rec.name} 尺寸 ${f.w}×${f.h} ≠ ${EXPECTED.buffer.join('×')}`
      }
    }
    const extra = ((R && R.frameHashes) || []).filter((f) => !list.some((r) => r.name === f.name)).length
    if (bad) return `${bad} 帧对不上 manifest（例：${firstBad}）`
    if (extra) return `磁盘上有 ${extra} 张不在 manifest 里的帧`
    return null
  })

  // 4. 容器参数（ffprobe）
  guard(RULES.mp4Props, () => {
    if (V.error) return 'ffprobe 失败：' + V.error
    const vs = (V.streams || []).find((s) => s.codec_type === 'video') || {}
    const audios = (V.streams || []).filter((s) => s.codec_type === 'audio').length
    if (!vs.codec_type) return 'mp4 里没有视频流'
    if (vs.width !== EXPECTED.width || vs.height !== EXPECTED.height) return `分辨率 ${vs.width}×${vs.height} ≠ ${EXPECTED.width}×${EXPECTED.height}`
    const num = parseRate(vs.r_frame_rate)
    if (!(Math.abs(num - EXPECTED.fps) < 1e-6)) return `帧率 ${vs.r_frame_rate} ≠ ${EXPECTED.fps} fps`
    if (vs.pix_fmt !== 'yuv420p') return `pix_fmt=${vs.pix_fmt} ≠ yuv420p`
    if (String(vs.color_range) !== 'tv') return `color_range=${vs.color_range} ≠ tv`
    if (String(vs.color_space) !== 'bt709') return `color_space=${vs.color_space} ≠ bt709`
    if (String(vs.color_primaries) !== 'bt709') return `color_primaries=${vs.color_primaries} ≠ bt709`
    if (String(vs.color_transfer) !== 'bt709') return `color_transfer=${vs.color_transfer} ≠ bt709`
    if (audios !== 0) return `应无声轨（成片由总片统一混音），实际 ${audios} 条`
    const dur = Number((V.format || {}).duration)
    const want = (isNum(M.frames) ? M.frames : EXPECTED.frames) / EXPECTED.fps
    if (!(Math.abs(dur - want) <= 0.25)) return `时长 ${fmt(dur)} s 与 ${fmt(want)} s 差 > 0.25 s`
    return null
  })

  // 5. 无黑帧（分母 = 全部帧）
  guard(RULES.blackFrame, () => {
    const ms = F.means || []
    if (ms.length === 0) return '没有解出任何帧的灰度读数'
    const bad = []
    for (let i = 0; i < ms.length; i++) if (!isNum(ms[i]) || ms[i] < T.minFrameMean) bad.push(i)
    if (bad.length) return `${bad.length}/${ms.length} 帧整帧均值 < ${T.minFrameMean}/255（最早第 ${bad[0]} 帧，均值 ${fmt(ms[bad[0]], 2)}）`
    return null
  })

  // 6. 无死气：与 6 帧前比，连续 < 0.006 的段最长不允许超过 20 帧
  guard(RULES.deadAir, () => {
    const mo = F.motion || []
    if (mo.length < 2) return '运动读数不足（解码失败？）'
    let run = 0
    let runFrom = -1
    let maxRun = 0
    let maxFrom = -1
    for (let i = 0; i < mo.length; i++) {
      const d = mo[i]
      if (isNum(d) && d < T.deadAirDiff) {
        if (run === 0) runFrom = i
        run++
        if (run > maxRun) { maxRun = run; maxFrom = runFrom }
      } else {
        run = 0
      }
    }
    if (maxRun > T.deadAirRunMax) return `连续死气 ${maxRun} 帧 > ${T.deadAirRunMax}（第 ${maxFrom}..${maxFrom + maxRun - 1} 帧，与 6 帧前差 < ${T.deadAirDiff}）`
    return null
  })

  // 7. E4 段 vs E3 段：亮度 / 结构能量必须不同（段级读数，逐帧解出来的）
  guard(RULES.e4Segment, () => {
    if (!phases.E3 || !phases.E4) return 'editor 里缺 E3/E4 区段'
    const seg = (arr, [a, b]) => (arr || []).slice(a, b)
    const e3m = mean(seg(F.means, phases.E3))
    const e4m = mean(seg(F.means, phases.E4))
    const e3e = mean(seg(F.energies, phases.E3))
    const e4e = mean(seg(F.energies, phases.E4))
    if (!isNum(e3m) || !isNum(e4m)) return 'E3/E4 段没有解码读数'
    const dMean = Math.abs(e4m - e3m)
    const rE = e3e > 0 ? e4e / e3e : null
    if (dMean < T.e4e3MeanDelta) return `E4 与 E3 段灰度均值差 ${fmt(dMean)} < ${T.e4e3MeanDelta}（E3=${fmt(e3m)}，E4=${fmt(e4m)}）`
    if (!isNum(rE) || rE < T.e4e3EnergyRatio) return `E4/E3 结构能量比 ${fmt(rE, 3)} < ${T.e4e3EnergyRatio}（E3=${fmt(e3e)}，E4=${fmt(e4e)}）`
    return null
  })

  // 8. E4 透明生效的同帧 A/B（证据来自抓帧脚本，只改前壳不透明度）
  guard(RULES.xrayAB, () => {
    const ab = (M.evidence && M.evidence.ghostAB) || {}
    if (!ab.checked) return 'manifest.evidence.ghostAB 缺失（没做同帧 A/B，透明无法证明）'
    if (!isInt(ab.frame)) return 'ghostAB.frame 缺失'
    if (ab.frame !== marks.teaseFrom) return `ghostAB.frame=${ab.frame} ≠ marks.teaseFrom=${marks.teaseFrom}`
    const x = ab.withXray || {}
    const o = ab.opaque || {}
    if (!isNum(x.energy) || !isNum(o.energy)) return 'ghostAB 缺整帧结构能量'
    if (!isNum(x.mean) || !isNum(o.mean)) return 'ghostAB 缺整帧灰度均值'
    const rE = o.energy > 0 ? x.energy / o.energy : 0
    const dM = Math.abs(x.mean - o.mean)
    if (!(rE >= T.abEnergyRatio)) return `X-ray/实体 整帧结构能量比 ${fmt(rE, 3)} < ${T.abEnergyRatio}（实体=${fmt(o.energy)}，X-ray=${fmt(x.energy)}）`
    if (!(dM >= T.abMeanDelta)) return `X-ray/实体 整帧灰度均值差 ${fmt(dM)} < ${T.abMeanDelta}（实体=${fmt(o.mean)}，X-ray=${fmt(x.mean)}）`
    return null
  })

  // 9. E4 开孔区有可测细节：5 个开孔圆盘 vs 6 个实体壳对照区
  guard(RULES.e4Holes, () => {
    const md = F.midDetail
    if (!md) return `没量到 E4 中段帧（第 ${T.holeDetailMin >= 0 ? midFrameOf(marks) : '?'} 帧）的开孔细节（keypoints 缺失或帧号越界）`
    if (!isNum(md.holeDetailMedian)) return '开孔区细节读数为空'
    if (!isNum(md.controlDetailMedian)) return '对照区细节读数为空'
    if (!(md.holeDetailMedian >= T.holeDetailMin)) {
      return `开孔区细节中位数 ${fmt(md.holeDetailMedian)} < ${T.holeDetailMin}（分母 ${md.holesTotal} 孔）`
    }
    if (!(md.ratio >= T.holeVsControl)) {
      return `开孔/对照 细节比 ${fmt(md.ratio, 3)} < ${T.holeVsControl}（孔 ${fmt(md.holeDetailMedian)} vs 对照 ${fmt(md.controlDetailMedian)}；分母 ${md.holesTotal} 孔 / ${md.controlsTotal} 对照）`
    }
    if (!(md.passCount >= T.holePassCount)) {
      return `只有 ${md.passCount}/${md.holesTotal} 个开孔的细节 ≥ ${T.holePassRatio}× 对照中位数（要求 ≥ ${T.holePassCount}）`
    }
    return null
  })

  // 10. 确定性：同一 setEditTime(f) 重抓，PNG 逐字节相同
  guard(RULES.determinism, () => {
    const d = M.determinism || {}
    if (!d.checked) return 'manifest.determinism 缺失（没做重抓对照）'
    if (!d.ok) return '重抓的帧与首抓 sha256 不同（渲染不确定）'
    const pairs = d.pairs || []
    if (pairs.length < 2) return `只重抓了 ${pairs.length} 帧，要求 ≥ 2`
    for (const p of pairs) {
      if (!isInt(p.f) || p.first !== p.regrab) return `第 ${p.f} 帧首抓 ${String(p.first).slice(0, 12)}… ≠ 重抓 ${String(p.regrab).slice(0, 12)}…`
    }
    return null
  })

  // 11. 时间轴不变量（从每帧 pose 读数推，不是读散文）
  guard(RULES.timeline, () => {
    const pose = M.pose
    if (!Array.isArray(pose) || pose.length !== M.frames) return `manifest.pose 条数 ${Array.isArray(pose) ? pose.length : 'null'} ≠ frames ${M.frames}`
    const at = (f) => pose[f]
    if (!phases.E1 || !phases.E2 || !phases.E3 || !phases.E4 || !phases.E5) return 'editor 区段不全'
    // E1：爆开间隙 ≥ 8 mm，且绕 Y 轴匀速转 300–360°
    const p0 = at(phases.E1[0])
    const p1 = at(phases.E1[1] - 1)
    if (!(p0.sepDist >= T.gapMinMM)) return `E1 起始爆开量 sepDist=${fmt(p0.sepDist)} mm < ${T.gapMinMM}`
    const rotE1 = p1.rotDeg - p0.rotDeg
    if (!(rotE1 >= T.rotE1[0] && rotE1 <= T.rotE1[1])) return `E1 转角 ${fmt(rotE1, 1)}° 不在 ${T.rotE1[0]}–${T.rotE1[1]}°`
    let dMin = Infinity
    let dMax = -Infinity
    for (let f = phases.E1[0] + 1; f < phases.E1[1]; f++) {
      const d = at(f).rotDeg - at(f - 1).rotDeg
      dMin = Math.min(dMin, d)
      dMax = Math.max(dMax, d)
    }
    if (dMax - dMin > 0.02) return `E1 转速不匀速：每帧转角 ${fmt(dMin, 4)}–${fmt(dMax, 4)}°`
    // E2：三段 cubic 合拢，位移单调不增、末帧归零，转台静止
    let prevF = Infinity
    let prevB = Infinity
    let rotLo = Infinity
    let rotHi = -Infinity
    for (let f = phases.E2[0]; f < phases.E2[1]; f++) {
      const p = at(f)
      if (p.sepFront > prevF + 1e-6 || p.sepBack > prevB + 1e-6) return `E2 第 ${f} 帧爆开量回升（${fmt(prevF)}→${fmt(p.sepFront)} / ${fmt(prevB)}→${fmt(p.sepBack)}）`
      prevF = p.sepFront
      prevB = p.sepBack
      rotLo = Math.min(rotLo, p.rotDeg)
      rotHi = Math.max(rotHi, p.rotDeg)
    }
    const lastE2 = at(phases.E2[1] - 1)
    if (lastE2.sepFront > 1e-3 || lastE2.sepBack > 1e-3) return `E2 末帧没合拢（sepFront=${fmt(lastE2.sepFront)}，sepBack=${fmt(lastE2.sepBack)}）`
    if (rotHi - rotLo > 0.02) return `E2 合拢期间转台在动（转角 ${fmt(rotLo)}–${fmt(rotHi)}°）`
    // E3：再转 240–300°
    const rotE3 = at(phases.E3[1] - 1).rotDeg - at(phases.E3[0]).rotDeg
    if (!(rotE3 >= T.rotE3[0] && rotE3 <= T.rotE3[1])) return `E3 转角 ${fmt(rotE3, 1)}° 不在 ${T.rotE3[0]}–${T.rotE3[1]}°`
    // E4：前壳不透明度 1→0.15，机位抬到俯视 30–40°
    const e4a = at(phases.E4[0])
    const e4b = at(phases.E4[1] - 1)
    if (!(e4a.ghostOpacity >= 0.999)) return `E4 起始不透明度 ${fmt(e4a.ghostOpacity)} ≠ 1.0`
    if (!(Math.abs(e4b.ghostOpacity - T.xrayOpacity) <= 0.005)) return `E4 末不透明度 ${fmt(e4b.ghostOpacity)} 未到 ${T.xrayOpacity}`
    const mid = at(marks.teaseFrom)
    if (!isNum(mid.camera && mid.camera.elDeg)) return 'pose 里缺 camera.elDeg'
    if (!(mid.camera.elDeg >= 30 && mid.camera.elDeg <= 40)) return `E4 中段俯视角度 ${fmt(mid.camera.elDeg)}° 不在 30–40°`
    if (!(e4b.camera.elDeg >= 30 && e4b.camera.elDeg <= 40)) return `E4 末俯视角度 ${fmt(e4b.camera.elDeg)}° 不在 30–40°`
    // E5：透明度回 1.0，回到 3/4 机位并 push-in（R 变小）
    const e5a = at(phases.E5[0])
    const e5b = at(phases.E5[1] - 1)
    if (!(e5a.ghostOpacity <= T.xrayOpacity + 0.005)) return `E5 起始不透明度 ${fmt(e5a.ghostOpacity)} 未接上 E4 的 ${T.xrayOpacity}`
    if (!(e5b.ghostOpacity >= 0.999)) return `E5 末不透明度 ${fmt(e5b.ghostOpacity)} ≠ 1.0`
    if (!(e5b.camera.R < e4b.camera.R - 1)) return `E5 收尾没有 push-in（R ${fmt(e4b.camera.R)} → ${fmt(e5b.camera.R)}）`
    if (!(e5b.camera.elDeg >= 8 && e5b.camera.elDeg <= 40)) return `E5 末机位不在 3/4 区间（el=${fmt(e5b.camera.elDeg)}°）`
    // 三件：PCB 全程居中不动（只有前后壳位移）
    for (let f = 0; f < pose.length; f++) {
      const b = pose[f].boardPos
      if (!Array.isArray(b) || Math.abs(b[0]) + Math.abs(b[1]) + Math.abs(b[2]) > 1e-6) return `第 ${f} 帧 PCB 位移非零：${JSON.stringify(b)}（要求 PCB 居中不动）`
    }
    facts.timeline = {
      rotE1: round(rotE1, 3), rotE3: round(rotE3, 3),
      e1SepDist: round(p0.sepDist, 3), e1PerFrameDeg: [round(dMin, 4), round(dMax, 4)],
      e4RectElDeg: [round(e4b.camera.elDeg, 2), round(mid.camera.elDeg, 2)],
      e5PushInR: [round(e4b.camera.R, 2), round(e5b.camera.R, 2)],
      e4Opacity: [round(e4a.ghostOpacity, 4), round(e4b.ghostOpacity, 4)],
      e5Opacity: [round(e5a.ghostOpacity, 4), round(e5b.ghostOpacity, 4)],
    }
    return null
  })

  // 12. 封面：三张 1080×1920 PNG，帧号与 marks 对得上
  guard(RULES.covers, () => {
    const covers = (R && R.covers) || {}
    const cv = M.covers || {}
    for (const name of EXPECTED.covers) {
      const c = covers[name]
      if (!c || !c.exists) return `缺封面 ${name}`
      if (c.w !== EXPECTED.width || c.h !== EXPECTED.height) return `${name} 尺寸 ${c.w}×${c.h} ≠ ${EXPECTED.width}×${EXPECTED.height}`
      if (!cv[name]) return `manifest.covers 缺 ${name} 条目`
      if (cv[name].sha256 !== c.sha256) return `${name} 的 sha256 与 manifest 不符`
    }
    const wantXray = marks.teaseFrom
    const wantExpl = phases.E1 ? Math.floor((phases.E1[0] + phases.E1[1]) / 2) : null
    if (cv['cover-xray.png'] && cv['cover-xray.png'].frame !== wantXray) return `cover-xray.png 取帧 ${cv['cover-xray.png'].frame} ≠ teaseFrom ${wantXray}`
    if (cv['cover-exploded.png'] && cv['cover-exploded.png'].frame !== wantExpl) return `cover-exploded.png 取帧 ${cv['cover-exploded.png'].frame} ≠ E1 中段 ${wantExpl}`
    if (cv['assembly-chapter-cover.png'] && cv['assembly-chapter-cover.png'].frame !== wantXray) {
      return `assembly-chapter-cover.png 取帧 ${cv['assembly-chapter-cover.png'].frame} ≠ teaseFrom ${wantXray}`
    }
    return null
  })

  // ── 事实（给报告，不是判据）──────────────────────────────────────────
  const mo = (F.motion || []).filter(isNum)
  const ms = F.means || []
  facts.frames = { manifest: M.frames, files: (R.frameFiles || []).length, decoded: F.count, shaRecords: Array.isArray(M.sha256) ? M.sha256.length : null }
  facts.frameMean = { min: round(ms.length ? Math.min(...ms) : null, 2), max: round(ms.length ? Math.max(...ms) : null, 2) }
  facts.motion = { min: round(mo.length ? Math.min(...mo) : null, 5), median: round(median(mo), 5), samples: mo.length }
  facts.deadAir = (() => {
    const arr = F.motion || []
    let run = 0
    let from = -1
    let best = 0
    let bestFrom = -1
    let low = 0
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i]
      if (isNum(d) && d < T.deadAirDiff) {
        low++
        if (run === 0) from = i
        run++
        if (run > best) { best = run; bestFrom = from }
      } else {
        run = 0
      }
    }
    return { framesBelowThreshold: low, samples: arr.length, maxRun: best, maxRunFrom: bestFrom, limit: T.deadAirRunMax, threshold: T.deadAirDiff }
  })()
  facts.mp4 = V.streams ? {
    codec: (V.streams.find((s) => s.codec_type === 'video') || {}).codec_name,
    size: [((V.streams.find((s) => s.codec_type === 'video')) || {}).width, ((V.streams.find((s) => s.codec_type === 'video')) || {}).height],
    fps: (V.streams.find((s) => s.codec_type === 'video') || {}).r_frame_rate,
    pix_fmt: (V.streams.find((s) => s.codec_type === 'video') || {}).pix_fmt,
    color_range: (V.streams.find((s) => s.codec_type === 'video') || {}).color_range,
    nb_frames: (V.streams.find((s) => s.codec_type === 'video') || {}).nb_frames,
    duration: round(Number((V.format || {}).duration), 3),
    audioStreams: (V.streams || []).filter((s) => s.codec_type === 'audio').length,
  } : { error: V.error }
  facts.segments = {}
  for (const ph of ['E3', 'E4']) {
    if (!phases[ph]) continue
    facts.segments[ph] = {
      frames: [phases[ph][0], phases[ph][1]],
      mean: round(mean((F.means || []).slice(...phases[ph])), 2),
      energy: round(mean((F.energies || []).slice(...phases[ph])), 4),
    }
  }
  if (facts.segments.E3 && facts.segments.E4) {
    facts.segments.e4OverE3 = {
      meanDelta: round(Math.abs(facts.segments.E4.mean - facts.segments.E3.mean), 2),
      energyRatio: round(facts.segments.E3.energy ? facts.segments.E4.energy / facts.segments.E3.energy : null, 3),
    }
  }
  const ab = (M.evidence && M.evidence.ghostAB) || {}
  facts.ghostAB = ab.checked ? {
    frame: ab.frame,
    opaque: { mean: ab.opaque && ab.opaque.mean, energy: ab.opaque && ab.opaque.energy },
    withXray: { mean: ab.withXray && ab.withXray.mean, energy: ab.withXray && ab.withXray.energy },
    energyRatio: round(ab.opaque && ab.opaque.energy ? ab.withXray.energy / ab.opaque.energy : null, 3),
    meanDelta: round(ab.opaque && ab.withXray ? Math.abs(ab.withXray.mean - ab.opaque.mean) : null, 3),
  } : { checked: false }
  facts.openings = F.midDetail || null
  facts.covers = Object.fromEntries(Object.entries((R && R.covers) || {}).map(([k, v]) => [
    k, v && v.exists ? { w: v.w, h: v.h, bytes: v.bytes } : { exists: false }]))
  facts.determinism = M.determinism ? { checked: !!M.determinism.checked, ok: !!M.determinism.ok, pairs: (M.determinism.pairs || []).length } : null
  facts.probe = M.probe || null
  facts.explodeGaps = M.explodeGaps || null
  facts.marks = marks

  return { failures, facts, ok: failures.length === 0 }
}

function midFrameOf(marks) {
  return isInt(marks && marks.teaseFrom) ? marks.teaseFrom : 285
}

// ── 自测：内存里造 4 类坏读数，必须全部被抓到 ───────────────────────────
export function selfTest(readings) {
  const rows = []
  const base = evaluate(readings)
  rows.push({ name: '真实样本（必须绿）', kind: 'base', expect: [], caughtRules: base.failures.map((f) => f.rule), pass: base.ok })

  const clone = () => structuredClone({
    manifest: readings.manifest,
    video: readings.video,
    frameFiles: readings.frameFiles,
    frameHashes: readings.frameHashes,
    covers: readings.covers,
    frameStats: readings.frameStats,
  })

  // 1) 黑帧：把第 100 帧的整帧均值改成 0.5（其余不动）
  {
    const r = clone()
    r.frameStats.means[100] = 0.5
    const res = evaluate(r)
    rows.push({
      name: '坏读数 1/4：第 100 帧是黑帧（均值 0.5）',
      kind: 'mutant', expect: [RULES.blackFrame],
      caughtRules: res.failures.map((f) => f.rule),
      pass: res.failures.some((f) => f.rule === RULES.blackFrame),
    })
  }
  // 2) 全程静止：把所有 motion 读数置 0
  {
    const r = clone()
    r.frameStats.motion = r.frameStats.motion.map((v) => (isNum(v) ? 0 : v))
    const res = evaluate(r)
    rows.push({
      name: '坏读数 2/4：整段静止（motion 全 0）',
      kind: 'mutant', expect: [RULES.deadAir],
      caughtRules: res.failures.map((f) => f.rule),
      pass: res.failures.some((f) => f.rule === RULES.deadAir),
    })
  }
  // 3) 帧数不符：manifest.frames 少 1
  {
    const r = clone()
    r.manifest.frames -= 1
    const res = evaluate(r)
    rows.push({
      name: '坏读数 3/4：帧数不符（manifest.frames −1）',
      kind: 'mutant', expect: [RULES.frameCount],
      caughtRules: res.failures.map((f) => f.rule),
      pass: res.failures.some((f) => f.rule === RULES.frameCount),
    })
  }
  // 4) E4 与 E3 无差别：把 E4 段读数改成 E3 段读数，A/B 与开孔细节也改成"没区别"
  {
    const r = clone()
    const m = r.manifest
    const e3 = m.editor.E3
    const e4 = m.editor.E4
    const e3Mean = mean(r.frameStats.means.slice(e3.from, e3.to))
    const e3Energy = mean(r.frameStats.energies.slice(e3.from, e3.to))
    for (let i = e4.from; i < e4.to; i++) {
      r.frameStats.means[i] = e3Mean
      r.frameStats.energies[i] = e3Energy
    }
    const md = r.frameStats.midDetail
    if (md) {
      const cm = md.controlDetailMedian
      r.frameStats.midDetail = {
        ...md,
        holes: md.holes.map((h) => ({ ...h, detail: cm })),
        holeDetailMedian: cm,
        ratio: 1,
        passCount: 0,
      }
    }
    const ab = m.evidence && m.evidence.ghostAB
    if (ab) {
      ab.withXray.energy = ab.opaque.energy
      ab.withXray.mean = ab.opaque.mean
    }
    const res = evaluate(r)
    rows.push({
      name: '坏读数 4/4：E4 与 E3 无差别（透明没生效）',
      kind: 'mutant', expect: [RULES.e4Segment, RULES.xrayAB, RULES.e4Holes],
      caughtRules: res.failures.map((f) => f.rule),
      pass: res.failures.some((f) => [RULES.e4Segment, RULES.xrayAB, RULES.e4Holes].includes(f.rule)),
    })
  }

  return { rows, ok: rows.every((r) => r.pass) }
}

// ── 报告 ─────────────────────────────────────────────────────────────────
function printReport(res, dir) {
  const { failures, facts } = res
  console.log('')
  console.log('外壳 + 装配章 · 验收闸门')
  console.log('目录: ' + dir)
  console.log('─'.repeat(78))
  console.log(`帧数        manifest ${facts.frames.manifest} / 磁盘 ${facts.frames.files} / 解码 ${facts.frames.decoded} / sha 记录 ${facts.frames.shaRecords}`)
  console.log(`mp4         ${JSON.stringify(facts.mp4)}`)
  console.log(`整帧均值    ${facts.frameMean.min} .. ${facts.frameMean.max}（0..255，下限 ${T.minFrameMean}）`)
  console.log(`帧间运动    min ${facts.motion.min} / median ${facts.motion.median}（与 6 帧前差 / 255，死气阈 ${T.deadAirDiff}，分母 ${facts.motion.samples}）`)
  console.log(`死气段      < 阈值的帧 ${facts.deadAir.framesBelowThreshold}/${facts.deadAir.samples}，最长连续 ${facts.deadAir.maxRun} 帧（第 ${facts.deadAir.maxRunFrom} 帧起；上限 ${facts.deadAir.limit}）`)
  if (facts.segments.E3) console.log(`E3 段       ${facts.segments.E3.frames.join('–')} mean ${facts.segments.E3.mean} energy ${facts.segments.E3.energy}`)
  if (facts.segments.E4) console.log(`E4 段       ${facts.segments.E4.frames.join('–')} mean ${facts.segments.E4.mean} energy ${facts.segments.E4.energy}`)
  if (facts.segments.e4OverE3) console.log(`E4 vs E3    Δmean ${facts.segments.e4OverE3.meanDelta} / energyRatio ${facts.segments.e4OverE3.energyRatio}`)
  if (facts.ghostAB && facts.ghostAB.checked !== false) {
    console.log(`X-ray A/B   帧 ${facts.ghostAB.frame}  实体 mean ${fmt(facts.ghostAB.opaque.mean)} energy ${fmt(facts.ghostAB.opaque.energy)} → ` +
      `X-ray mean ${fmt(facts.ghostAB.withXray.mean)} energy ${fmt(facts.ghostAB.withXray.energy)}（能量比 ${fmt(facts.ghostAB.energyRatio, 3)}，Δmean ${fmt(facts.ghostAB.meanDelta)}）`)
  } else {
    console.log('X-ray A/B   缺失')
  }
  const op = facts.openings
  if (op) {
    console.log(`开孔细节    帧 ${op.frameIndex}  scale ${op.scale}  r_px ${op.holes.map((h) => h.r_px).join('/')}`)
    console.log('            ' + op.holes.map((h) => `${h.name} ${fmt(h.detail, 2)}`).join(' | '))
    console.log('            对照区 ' + op.controls.map((c) => `${c.name} ${fmt(c.detail, 2)}`).join(' | '))
    console.log(`            孔中位数 ${fmt(op.holeDetailMedian, 2)} / 对照中位数 ${fmt(op.controlDetailMedian, 2)} = ${fmt(op.ratio, 3)}` +
      `（≥${T.holePassRatio}× 对照的孔：${op.passCount}/${op.holesTotal}，分母 5 孔 / 6 对照）`)
  } else {
    console.log('开孔细节    缺失')
  }
  if (facts.timeline) console.log(`时间轴      ${JSON.stringify(facts.timeline)}`)
  console.log(`确定性      ${JSON.stringify(facts.determinism)}`)
  console.log(`封面        ${JSON.stringify(facts.covers)}`)
  console.log(`开孔对位    ${facts.probe ? facts.probe.ok + '/' + facts.probe.total : '缺失'}`)
  console.log(`爆开间隙    ${facts.explodeGaps ? 'min ' + facts.explodeGaps.minGap + ' mm（' + JSON.stringify(facts.explodeGaps.gaps) + '）' : '缺失'}`)
  console.log('─'.repeat(78))
  if (failures.length) {
    console.log(`失败 ${failures.length} 条：`)
    for (const f of failures) console.log(`  [${f.rule}] ${f.msg}`)
  } else {
    console.log('全部判据通过（0 失败）')
  }
}

function reportSelfTest(st) {
  console.log('')
  console.log('自测：4 类坏读数必须全部被抓到，真实样本必须绿')
  console.log('─'.repeat(78))
  for (const row of st.rows) {
    const mark = row.pass ? 'PASS' : 'FAIL'
    console.log(`  ${mark}  ${row.name}`)
    console.log(`        期望规则 ${row.expect.length ? row.expect.join('/') : '(绿)'}，实际失败规则 ${row.caughtRules.length ? row.caughtRules.join('/') : '(无)'}`)
  }
  console.log('─'.repeat(78))
  console.log(st.ok ? '自测通过：4/4 坏读数被抓到 + 真实样本绿' : '自测失败')
}

// ── 入口 ─────────────────────────────────────────────────────────────────
async function main(argv) {
  let dir = HERE
  let wantSelfTest = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') { dir = resolve(argv[++i] || ''); continue }
    if (a.startsWith('--dir=')) { dir = resolve(a.slice(6)); continue }
    if (a === '--self-test') { wantSelfTest = true; continue }
    if (a === '-h' || a === '--help') { console.log(USAGE); return 0 }
    console.log('未知参数: ' + a + '\n' + USAGE)
    return 2
  }

  let readings
  try {
    readings = await loadReadings(dir)
  } catch (e) {
    if (e instanceof EnvError) {
      console.error('[env] ' + e.message)
      console.error(USAGE)
      return 2
    }
    console.error('[fail] ' + (e && e.message ? e.message : String(e)))
    return 1
  }

  if (wantSelfTest) {
    const st = selfTest(readings)
    reportSelfTest(st)
    if (!st.ok) return 1
    // 自测通过也把真实样本的完整报告打出来（证明"真实样本必须绿"不是一句话）
    const res = evaluate(readings)
    printReport(res, dir)
    return res.ok ? 0 : 1
  }

  const res = evaluate(readings)
  printReport(res, dir)
  return res.ok ? 0 : 1
}

const isMain = (() => {
  try {
    return process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()

if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => {
    console.error('[fail] 未捕获：' + (e && e.stack ? e.stack : String(e)))
    process.exit(1)
  })
}
