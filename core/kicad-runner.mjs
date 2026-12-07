/**
 * pcb-auto · kicad-happy 评审运行器（`review` 操作的唯一实现）
 *
 * 上游：`aklofas/kicad-happy` v3.0.2（MIT，commit 6b9767e…），vendored 在
 * `vendor/kicad-happy/`（清单纯净性由 `test/vendor-drift.mjs` 钉着）。
 *
 * 这一层负责四件事，`core/ops.mjs` 只负责把它包成操作信封：
 *   1. 解释器/能力探测（Python ≥3.10 必查；SPICE 模拟器、分销商 key 是可选能力，缺了不算失败）
 *   2. 目标发现（`.kicad_sch` / `.kicad_pcb` / Gerber zip / 散装 Gerber+钻孔）
 *   3. 逐 stage spawn 上游脚本；**非零退出码是数据**，不是异常
 *   4. 归一化：上游 JSON 里的绝对路径、run_id、耗时等易变字段必须抹掉，
 *      否则同一输入两次 stdout 不可能逐字节相同（`test/review-gate.mjs` 第 ③ 条钉着它）。
 *
 * ## 为什么所有产物都写到临时目录
 * `review` 的 access 是 `effect:'read'`。上游 analyzers 会在输出文件的同级目录写
 * `capability_mode.json`（first-writer-wins 的 run 级 sidecar），所以**不能**把 `-o`
 * 指进被评审目录，否则「只读」就是假的。所有 `-o` 都落在 `mkdtemp` 出来的临时目录里，
 * 跑完整个删掉。
 *
 * ## 为什么必须 PYTHONDONTWRITEBYTECODE=1
 * 在 vendored 树里跑 Python 会在 `skills/<skill>/scripts/` 下生成 `__pycache__`。
 * 那既等于「评审往检出目录里写文件」，也会让 `test/vendor-drift.mjs` 变红
 * （真实踩过：一次手工探针就在 vendor 树里留了 5 个 __pycache__）。
 *
 * @module pcb-auto/core/kicad-runner
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTree, spawnTree } from './proc-utils.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库根（`core/` 的上一级）。与 ops.mjs 的 REPO 同一个位置，但不读 PCB_AUTO_ROOT：
 *  vendored 树是「这份检出」的一部分，换操作根不该让它跑去别处找。 */
const REPO = resolve(join(HERE, '..'))
export const VENDOR_DIR = join(REPO, 'vendor', 'kicad-happy')
export const SKILLS_DIR = join(VENDOR_DIR, 'skills')

/** 参与评审的 11 个上游 skill（少一个就说明 vendor 不完整）。 */
export const VENDORED_SKILLS = [
  'bom', 'datasheets', 'digikey', 'element14', 'emc', 'jlcpcb',
  'kicad', 'lcsc', 'mouser', 'pcbway', 'spice',
]

/**
 * 上游**自带 `scripts/`** 的 9 个 skill。
 *
 * `jlcpcb` / `pcbway` 在上游就只有一份 `SKILL.md`（v3.0.2 实测：目录下 0 个脚本），
 * 所以不能用「11 个 scripts/ 都在」当完整性判据 —— 那会让一个**正确的** vendored 树
 * 永远报缺 2 个 skill。判据改成：11 个都要有 SKILL.md；下面这 9 个还要有 scripts/。
 */
export const SKILLS_WITH_SCRIPTS = [
  'bom', 'datasheets', 'digikey', 'element14', 'emc', 'kicad', 'lcsc', 'mouser', 'spice',
]

/** 可被 `--stages` 点名的 stage。顺序 = 输出里的稳定顺序。 */
export const STAGES = ['gerbers', 'schematic', 'pcb', 'cross', 'emc', 'thermal', 'spice', 'bom']

/** 自动模式下尝试的 stage。`bom` 只有 `--online` 才进默认集（见 ops.mjs 的注释）。 */
export const AUTO_STAGES = ['gerbers', 'schematic', 'pcb', 'cross', 'emc', 'thermal', 'spice']
export const AUTO_STAGES_ONLINE = [...AUTO_STAGES, 'bom']

/** 分销商 key 探测表。LCSC 免 key，所以 `null`。 */
export const DISTRIBUTORS = Object.freeze({
  digikey: 'DIGIKEY_CLIENT_ID',
  mouser: 'MOUSER_SEARCH_API_KEY',
  element14: 'ELEMENT14_API_KEY',
  lcsc: null,
})

/** 散装 Gerber/钻孔扩展名（与上游 analyze_gerbers 的识别面一致）。 */
const GERBER_EXTS = new Set(['.gtl', '.gbl', '.gto', '.gts', '.gko', '.drl'])

const STAGE_TIMEOUT_MS = 5 * 60 * 1000
const MAX_CAPTURED = 16 * 1024 * 1024
const MAX_JSON_BYTES = 64 * 1024 * 1024
const MAX_WALK_ENTRIES = 20000
const MAX_WALK_DEPTH = 6

// ─────────────────────────────────────────────────────────────────────────────
// 子进程：有界输出 + 超时/取消杀整棵进程树
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 跑一个子进程并捕获有界输出。**非零退出码是数据**：调用方拿 `code` 分支，不 catch。
 *
 * 超时/取消走 `killTree(pid)`（复用 core/proc-utils.mjs 的树杀语义）——
 * 只杀直接子进程会留下孙进程，这在 build 上已经踩过一次，不再重演。
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {{cwd?: string, signal?: AbortSignal, timeoutMs?: number}} [opts]
 */
function execBounded(cmd, args, opts = {}) {
  return new Promise((settle) => {
    const out = []
    const err = []
    let spawnErr = ''
    let timedOut = false
    let aborted = false
    let done = false
    let child = null
    let timer = null
    let settleTimer = null

    const finish = (code) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      if (settleTimer) clearTimeout(settleTimer)
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
      settle({
        code,
        out: Buffer.concat(out).toString('utf8'),
        err: Buffer.concat(err).toString('utf8') + spawnErr,
        timedOut,
        aborted,
      })
    }

    const terminate = (why) => {
      if (done) return
      if (why === 'timeout') timedOut = true
      else aborted = true
      if (child && child.pid) {
        const k = killTree(child.pid)
        if (!k.ok) spawnErr += `\n[review] 杀进程树失败 pid=${child.pid}（${k.via} ${k.detail || ''}）`
      }
      if (child && child.exitCode !== null) { finish(child.exitCode); return }
      settleTimer = setTimeout(() => finish(null), 2000)
      settleTimer.unref?.()
    }
    function onAbort() { terminate('abort') }

    if (opts.signal && opts.signal.aborted) { aborted = true; finish(null); return }

    const collect = (arr, cap) => (d) => {
      if (cap.bytes >= MAX_CAPTURED) return
      arr.push(d)
      cap.bytes += d.length
    }
    const capOut = { bytes: 0 }
    const capErr = { bytes: 0 }

    try {
      child = spawnTree(cmd, args, {
        cwd: opts.cwd,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
          // 见文件头：不写字节码，否则在 vendored 树里生成 __pycache__。
          PYTHONDONTWRITEBYTECODE: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      spawnErr = String(e && e.message ? e.message : e)
      finish(null)
      return
    }

    child.stdout.on('data', collect(out, capOut))
    child.stderr.on('data', collect(err, capErr))
    child.on('error', (e) => {
      spawnErr += (spawnErr ? '\n' : '') + String(e && e.message ? e.message : e)
      finish(null)
    })
    child.on('close', (code) => finish(code))

    if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true })
    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => terminate('timeout'), opts.timeoutMs)
      timer.unref?.()
    }
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// 能力探测（Python 必查；SPICE / 分销商 key 可选）
// ─────────────────────────────────────────────────────────────────────────────

/** 在 PATH 里找一个可执行文件（Windows 按 PATHEXT），找不到返回 null。不 spawn。 */
export function resolveExecutable(name) {
  if (typeof name !== 'string' || !name.trim()) return null
  const n = name.trim()
  if (/[\\/]/.test(n) || /^[A-Za-z]:/.test(n)) return existsSync(n) ? n : null
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const dir of (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    for (const ext of exts) {
      const p = join(dir, n + ext)
      if (existsSync(p)) return p
    }
    // 已经是完整文件名（带扩展名）时，上面的 n+ext 会变成 foo.exe.EXE；再试一次原名。
    const p = join(dir, n)
    if (existsSync(p)) return p
  }
  return null
}

/** `python -c "…"` 的输出解析成 [major, minor]。 */
function parsePyVersion(text) {
  const m = /^(\d+)\.(\d+)/m.exec(String(text || '').trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2])]
}

/**
 * 找一个可用的 Python ≥3.10。
 *
 * 顺序：`PCB_AUTO_PYTHON_BIN`（本操作专用覆盖）→ `PCB_AUTO_PYTHON`（仓库既有约定，
 * census 也在用）→ `python` → `python3`。
 *
 * **显式覆盖失败不回落**：如果用户点名了 `PCB_AUTO_PYTHON_BIN`，找一个别的 python
 * 替他「修好」会让「我到底在跑哪个解释器」这件事失控 —— 所以覆盖存在时只用它。
 *
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{ok: boolean, bin: string, version: string|null, tried: string[], error?: {code: string, message: string, detail: object}}>}
 */
export async function probePython(opts = {}) {
  const envOverride = process.env.PCB_AUTO_PYTHON_BIN
  const repoOverride = process.env.PCB_AUTO_PYTHON
  const candidates = envOverride
    ? [envOverride]
    : (repoOverride ? [repoOverride, 'python', 'python3'] : ['python', 'python3'])
  const tried = []
  for (const cand of candidates) {
    if (!cand) continue
    tried.push(cand)
    const r = await execBounded(cand, ['-c', 'import sys;print("%d.%d" % sys.version_info[:2])'],
      { timeoutMs: opts.timeoutMs || 20000 })
    if (r.code !== 0) continue
    const v = parsePyVersion(r.out)
    if (!v) continue
    if (v[0] < 3 || (v[0] === 3 && v[1] < 10)) {
      return {
        ok: false,
        bin: cand,
        version: `${v[0]}.${v[1]}`,
        tried,
        error: {
          code: 'ENV_MISSING',
          message: `Python 版本太老：${cand} 是 ${v[0]}.${v[1]}，review 需要 ≥3.10`,
          detail: { bin: cand, version: `${v[0]}.${v[1]}`, required: '>=3.10', tried },
        },
      }
    }
    return { ok: true, bin: cand, version: `${v[0]}.${v[1]}`, tried }
  }
  return {
    ok: false,
    bin: tried[0] || 'python',
    version: null,
    tried,
    error: {
      code: 'ENV_MISSING',
      message: `找不到可用的 Python ≥3.10（试过：${tried.join(', ') || '(空)'}）`,
      detail: { tried, required: '>=3.10', envVar: 'PCB_AUTO_PYTHON_BIN' },
    },
  }
}

/**
 * SPICE 模拟器探测。`PCB_AUTO_SPICE_BIN` 显式点名时**只认它**（与 Python 同一原则：
 * 覆盖存在却回落到别的模拟器，等于让「我到底用哪个模拟器」不可解释）。
 *
 * @returns {{available: boolean, bin: string|null, source: string, candidates: string[]}}
 */
export function probeSpice() {
  const override = process.env.PCB_AUTO_SPICE_BIN
  if (override) {
    const found = resolveExecutable(override)
    return { available: Boolean(found), bin: found, source: 'PCB_AUTO_SPICE_BIN', candidates: [override] }
  }
  const candidates = ['ngspice', 'ltspice', 'xyce']
  for (const c of candidates) {
    const found = resolveExecutable(c)
    if (found) return { available: true, bin: found, source: 'PATH', candidates }
  }
  return { available: false, bin: null, source: 'PATH', candidates }
}

/** 分销商 key 探测：只报「环境变量在不在」，**不打印值**。 */
export function probeDistributors() {
  const out = {}
  for (const [name, envVar] of Object.entries(DISTRIBUTORS)) {
    if (!envVar) {
      out[name] = { keyRequired: false, keyPresent: true, envVar: null }
      continue
    }
    out[name] = { keyRequired: true, keyPresent: Boolean(process.env[envVar]), envVar }
  }
  return out
}

/** vendored 树是否完整（11 个 SKILL.md；其中 9 个还要有 scripts/）。 */
export function probeVendor() {
  const missing = []
  const scriptsMissing = []
  for (const skill of VENDORED_SKILLS) {
    if (!existsSync(join(SKILLS_DIR, skill, 'SKILL.md'))) missing.push(skill)
  }
  for (const skill of SKILLS_WITH_SCRIPTS) {
    if (!existsSync(join(SKILLS_DIR, skill, 'scripts'))) scriptsMissing.push(skill)
  }
  let tag = null
  try {
    const up = JSON.parse(readFileSync(join(VENDOR_DIR, 'UPSTREAM.json'), 'utf8'))
    tag = typeof up.tag === 'string' ? up.tag : null
  } catch {
    // 读不到 UPSTREAM.json 不算「树不完整」—— 由 missing 回答完整性；
    // tag 只是给 doctor 看的一行信息，读不到就 null（不猜一个版本号）。
  }
  return {
    present: existsSync(join(VENDOR_DIR, 'skills')) && missing.length === 0 && scriptsMissing.length === 0,
    tag,
    missing,
    scriptsMissing,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 目标发现
// ─────────────────────────────────────────────────────────────────────────────

const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.pytest_cache', '.venv', 'venv'])

/**
 * 递归找可评审产物（深度/条目数都有上限：一个产物目录不该有无限深的结构，
 * 静默跳过才是坏结果；到上限就在 `notes` 里写明「没扫完」）。
 *
 * @param {string} dirAbs
 * @param {{listZip?: (zipAbs: string) => Promise<string[]>}} [opts]
 * @returns {Promise<{schematics: string[], pcbs: string[], gerberZips: string[], gerberLoose: string[], boms: string[], notes: string[]}>}
 */
async function discoverArtifacts(dirAbs, opts = {}) {
  const schematics = []
  const pcbs = []
  const zips = []
  const gerberLoose = []
  const notes = []
  let visited = 0
  let truncated = false

  const walk = (dir, depth) => {
    if (truncated) return
    if (depth > MAX_WALK_DEPTH) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch (e) {
      notes.push(`读不动目录 ${relative(dirAbs, dir) || '.'}：${String(e && e.code || e)}`)
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const d of entries) {
      if (++visited > MAX_WALK_ENTRIES) { truncated = true; return }
      const abs = join(dir, d.name)
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name)) continue
        walk(abs, depth + 1)
        continue
      }
      if (!d.isFile()) continue
      const rel = relative(dirAbs, abs).split(sep).join('/')
      const ext = extname(d.name).toLowerCase()
      if (ext === '.kicad_sch') schematics.push(rel)
      else if (ext === '.kicad_pcb') pcbs.push(rel)
      else if (ext === '.zip') zips.push(rel)
      else if (GERBER_EXTS.has(ext)) gerberLoose.push(rel)
    }
  }

  try { if (statSync(dirAbs).isDirectory()) walk(dirAbs, 0) } catch { /* 调用方已经验过存在性 */ }
  if (truncated) notes.push(`扫描到 ${MAX_WALK_ENTRIES} 个条目后停止（超出上限）；结果可能不完整`)

  const gerberZips = []
  const listZip = opts.listZip
  for (const rel of zips.slice().sort()) {
    const nameLooksGerber = /gerber/i.test(basename(rel))
    let entries = []
    if (!nameLooksGerber && typeof listZip === 'function') {
      try { entries = await listZip(resolve(dirAbs, rel)) } catch { entries = [] }
    }
    const entryLooksGerber = entries.some((n) => GERBER_EXTS.has(extname(n).toLowerCase())
      || /gerber/i.test(n) || /\.(gbr|gbs|gbo|gdd|gdl|gtp|gbp)$/i.test(n))
    if (nameLooksGerber || entryLooksGerber) gerberZips.push(rel)
  }

  const sortAll = (a) => a.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))
  return {
    schematics: sortAll(schematics),
    pcbs: sortAll(pcbs),
    gerberZips: sortAll(gerberZips),
    gerberLoose: sortAll(gerberLoose),
    notes,
  }
}

/** 用 `python -m zipfile` 列条目名（不引入第三方 zip 库）。 */
async function listZipEntries(py, zipAbs) {
  const r = await execBounded(py, [
    '-c',
    'import json,sys,zipfile;print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))',
    zipAbs,
  ], { timeoutMs: 60000 })
  if (r.code !== 0) throw new Error(`zipfile 读不动 ${basename(zipAbs)}（退出码 ${r.code}）`)
  const names = JSON.parse(r.out.trim().split(/\r?\n/).pop() || '[]')
  if (!Array.isArray(names)) throw new Error('zipfile 输出不是数组')
  return names.map(String)
}

// ─────────────────────────────────────────────────────────────────────────────
// 归一化
// ─────────────────────────────────────────────────────────────────────────────

/** 这些字段名是「本次运行的易变量」，一律删掉（删了要记进 normalized）。 */
const DROP_KEYS = new Set(['run_id', 'elapsed_s', 'elapsed_ms', 'duration_s', 'generated_at', 'timestamp'])

const ptrJoin = (ptr, key) => (ptr ? `${ptr}.${key}` : key)
const sortObject = (obj) => {
  const out = {}
  for (const k of Object.keys(obj).sort()) out[k] = obj[k]
  return out
}

/**
 * 建一个 `pathLabel`：把绝对路径映射成稳定标签（目标相对 / `<tmp>` / `zip!/entry`）。
 * 顺序敏感：先长前缀（临时解压目录、workdir），再目标目录，最后仓库根。
 *
 * @param {{targetAbs: string, workdirAbs: string, extractAbs: string|null, zipRel: string|null}} cfg
 */
function makePathLabeler(cfg) {
  const mappings = []
  const push = (from, to) => {
    if (!from) return
    mappings.push({ from: resolve(from), to })
    // 上游偶尔用正斜杠拼路径，两种写法都要认。
    mappings.push({ from: resolve(from).split(sep).join('/'), to })
  }
  if (cfg.extractAbs) push(cfg.extractAbs, `${cfg.zipRel}!`)
  push(cfg.workdirAbs, '<workdir>')
  push(cfg.targetAbs, '')
  push(REPO, '')
  return (s) => {
    if (typeof s !== 'string' || s.length < 3) return s
    for (const { from, to } of mappings) {
      if (s === from) return to
      if (s.startsWith(from + '\\') || s.startsWith(from + '/')) {
        const rest = s.slice(from.length + 1).split(/[\\/]/).join('/')
        return to ? `${to}/${rest}` : rest
      }
    }
    for (const { from, to } of mappings) {
      if (s.includes(from)) return s.split(from).join(to || '<target>').split(/[\\/]/).join('/')
    }
    return s
  }
}

/**
 * 归一化一份上游 JSON，并把「被抹掉/改写过的字段」记进 `normalized`。
 *
 * 不做归一化的后果不是「不好看」，而是**同一输入两次 stdout 不同** ——
 * 那就没法用 diff / 哈希判断「这次评审和上次是不是同一份结论」。
 *
 * @param {unknown} value
 * @param {{label: (s: string) => string, normalized: Set<string>}} ctx
 * @param {string} ptr
 */
function normalizeValue(value, ctx, ptr) {
  if (Array.isArray(value)) {
    return value.map((v) => normalizeValue(v, ctx, `${ptr}[]`))
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (DROP_KEYS.has(k)) { ctx.normalized.add(ptrJoin(ptr, k)); continue }
      if (k === 'directory' && typeof v === 'string' && /[\\/]/.test(v)) {
        ctx.normalized.add(ptrJoin(ptr, k))
        continue
      }
      if (k === 'source_hashes' && v && typeof v === 'object' && !Array.isArray(v)) {
        const mapped = {}
        for (const [p, h] of Object.entries(v)) {
          const key = ctx.label(p)
          // 中间产物（schematic.json / pcb.json）的 sha256 **本身**不稳定：
          // 它们的内容里带着上游生成的 run_id，而 run_id 每次运行都可能不同。
          // 把这些条目删掉（不是改写哈希），并把「删过」记进 normalized。
          if (key.startsWith('<workdir>/') || key === '<workdir>') continue
          mapped[key] = h
        }
        ctx.normalized.add(ptrJoin(ptr, k))
        out[k] = sortObject(mapped)
        continue
      }
      if (k === 'upstream_artifacts' && v && typeof v === 'object' && !Array.isArray(v)) {
        // 上游派生 stage 会记「我读了哪些上游 JSON + 它们的 sha256/run_id」。
        // 那是**我们自己的中间产物**，对调用方没有信息量，且随 run_id 漂移。
        // 整个抹掉比逐字段抹更诚实：留着半份只会让人以为它可复现。
        ctx.normalized.add(ptrJoin(ptr, k))
        continue
      }
      out[k] = normalizeValue(v, ctx, ptrJoin(ptr, k))
    }
    return sortObject(out)
  }
  if (typeof value === 'string') {
    const next = ctx.label(value)
    if (next !== value) ctx.normalized.add(ptr || '(root)')
    return next
  }
  return value
}

// ─────────────────────────────────────────────────────────────────────────────
// stage 执行
// ─────────────────────────────────────────────────────────────────────────────

/** 读一个上游写出的 JSON 文件（有大小上限；读不动/解析不了都是 stage 失败，不是崩溃）。 */
function readJsonFile(p) {
  const st = statSync(p)
  if (st.size > MAX_JSON_BYTES) throw new Error(`产物 JSON 太大（${st.size} 字节 > ${MAX_JSON_BYTES}）`)
  return JSON.parse(readFileSync(p, 'utf8'))
}

/**
 * 解析「直接打到 stdout」的上游 JSON（目前只有 bom_manager.py）。
 *
 * 为什么不能只取最后一行：`bom_manager.py analyze --json` 打的是**缩进多行** JSON，
 * 最后一行恰好是 `}` —— 取最后一行再 parse 会得到「Unexpected token '}'」，
 * 于是一个正常跑通的 stage 被记成 failed（实测踩过）。
 */
function parseJsonOutput(text) {
  const s = String(text || '').trim()
  try { return JSON.parse(s) } catch { /* 继续尝试把 stdout 里的 JSON 段切出来 */ }
  const i = s.indexOf('{')
  const j = s.lastIndexOf('}')
  if (i >= 0 && j > i) return JSON.parse(s.slice(i, j + 1))
  throw new Error('stdout 里找不到 JSON 对象')
}

const tailText = (s, n = 1000) => {
  const t = String(s || '').trim()
  if (t.length <= n) return t
  return `…(截断 ${t.length - n} 字符)\n${t.slice(-n)}`
}

/** 从上游 JSON 里抽 findings（不同 analyzer 的字段名一致，都是 findings[]）。 */
function findingsOf(data) {
  if (!data || !Array.isArray(data.findings)) return []
  return data.findings.map((f) => ({
    code: String((f && (f.rule_id || f.code || f.id)) || ''),
    severity: String((f && f.severity) || 'info').toLowerCase(),
    message: String((f && (f.summary || f.description || f.message)) || '').slice(0, 300),
  }))
}

const severityOf = (s) => {
  const v = String(s || 'info').toLowerCase()
  if (v === 'critical' || v === 'error') return 'error'
  if (v === 'warning' || v === 'warn') return 'warning'
  return 'info'
}

/**
 * 跑一次 review。返回的**不是**最终信封：`core/ops.mjs` 再包 op / schemaVersion。
 *
 * @param {string} dirAbs 已解析成绝对路径的目标目录
 * @param {{
 *   root: string,
 *   stages?: string[]|null,   // 显式点名（null = 自动）
 *   strict?: boolean,
 *   online?: boolean,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,       // 单 stage 超时（测试用；默认 5 分钟）
 * }} opts
 * @returns {Promise<{
 *   ok: boolean, exitCode: number, status: string, target: string,
 *   asOf: string|null, summary: object, findings: object[], stages: object,
 *   capability: object, normalized: string[], artifacts: string[], notes: string[],
 *   error?: object, nextAction?: string
 * }>}
 */
export async function runReview(dirAbs, opts = {}) {
  const root = opts.root || REPO
  const explicit = Array.isArray(opts.stages) && opts.stages.length > 0
  const requested = explicit
    ? STAGES.filter((s) => opts.stages.includes(s))
    : (opts.online ? AUTO_STAGES_ONLINE : AUTO_STAGES)
  const targetRel = relative(root, dirAbs).split(sep).join('/') || '.'
  const fail2 = (code, message, detail, nextAction) => ({
    ok: false,
    exitCode: 2,
    status: 'error',
    target: targetRel,
    asOf: null,
    summary: { stagesRun: 0, stagesSkipped: 0, stagesFailed: 0, findings: 0, errors: 0, warnings: 0, infos: 0 },
    findings: [],
    stages: {},
    capability: {},
    normalized: [],
    artifacts: [],
    notes: [],
    error: { code, message, detail: detail || {} },
    ...(nextAction ? { nextAction } : {}),
  })

  // 0) 参数校验：stage 名是稳定枚举。未知名字 / 分销商名字都必须在**开工前**退 2 ——
  //    否则 `--stages digikey` 会得到一个「0 个 stage 跑了但 exit 0」的空评审，
  //    而调用方会把它读成「评审通过」。这正是本仓库反复踩的那种「沉默量具」。
  if (explicit) {
    const unknown = opts.stages.filter((s) => !STAGES.includes(s))
    if (unknown.length) {
      const dist = unknown.filter((s) => Object.prototype.hasOwnProperty.call(DISTRIBUTORS, s))
      return fail2('BAD_ARGS',
        `review 不认识这些 stage：${unknown.join(', ')}（可用：${STAGES.join(', ')}）`
        + (dist.length
          ? `；分销商查询（${dist.join(', ')}）不由 review 执行 —— 它要联网且会往项目里写 datasheets/，见 REVIEW.md 的边界说明`
          : ''),
        { unknown, allowed: [...STAGES], distributors: dist },
        '去掉不认识的 stage，或用 node cli/pcb.mjs describe review 看参数')
    }
    if (opts.stages.length !== new Set(opts.stages).size) {
      return fail2('BAD_ARGS', '--stages 里有重复项', { stages: opts.stages },
        '每个 stage 只写一次；重复不会让它跑两遍')
    }
  }

  // 1) 解释器：缺了就是 exit 2 ENV_MISSING（不是「板子有问题」）。
  const py = await probePython({ timeoutMs: Math.min(opts.timeoutMs || 20000, 20000) })
  const capability = {
    python: { ok: py.ok, bin: py.bin, version: py.version },
    spice: probeSpice(),
    distributors: probeDistributors(),
    vendor: probeVendor(),
  }
  if (!py.ok) {
    const out = fail2(py.error.code, py.error.message, py.error.detail,
      '装 Python ≥3.10，或用 PCB_AUTO_PYTHON_BIN 指向 python 可执行文件（review 需要它；其余操作不需要）')
    out.capability = capability
    return out
  }

  // 2) 目标发现。
  const artifacts = await discoverArtifacts(dirAbs, {
    listZip: (zipAbs) => listZipEntries(py.bin, zipAbs),
  })
  const reviewable = artifacts.schematics.length + artifacts.pcbs.length
    + artifacts.gerberZips.length + artifacts.gerberLoose.length
  if (reviewable === 0) {
    const out = fail2('NO_REVIEWABLE_ARTIFACTS',
      `目录里没有可评审的产物：${targetRel}`
      + '（要 .kicad_sch / .kicad_pcb / 含 Gerber 的 zip / 散装 .gtl .gbl .gto .gts .gko .drl）',
      { target: targetRel, scanned: { schematics: 0, pcbs: 0, gerberZips: 0, gerberLoose: 0 } },
      '对一个产物目录跑 review，例如：node cli/pcb.mjs review examples/d1')
    out.capability = capability
    out.artifacts = []
    out.notes = artifacts.notes
    return out
  }

  // 一个目录里可能有多份候选（例如整个 `out/` 语料）。每个 stage 只分析**按路径排序的第一个**，
  // 但这件事必须写在 notes 里：否则「256 个 Gerber 包」被读成「256 个都评审过了」。
  // 分母就是这里报出来的候选数，不是 1。
  const multi = []
  if (artifacts.schematics.length > 1) multi.push(`${artifacts.schematics.length} 个原理图`)
  if (artifacts.pcbs.length > 1) multi.push(`${artifacts.pcbs.length} 个布局`)
  if (artifacts.gerberZips.length > 1) multi.push(`${artifacts.gerberZips.length} 个 Gerber 包`)
  if (artifacts.gerberLoose.length > 1) multi.push(`${artifacts.gerberLoose.length} 个散装 Gerber`)
  if (multi.length) {
    artifacts.notes.push(`目录里有多个候选（${multi.join('、')}）；每个 stage 只分析按路径排序的第一个，`
      + '其余未评审 —— 这里的分母是「候选数」，不是「已评审数」')
  }

  // 3) 临时工作目录：所有 -o 都落在这里（见文件头「为什么只读」）。
  const workdir = mkdtempSync(join(tmpdir(), 'pcb-review-'))
  let extractAbs = null
  let zipRel = null
  const stages = {}
  const findings = []
  const normalized = new Set()
  const stageNotes = []
  const inputPaths = [] // 用于算 asOf 的原始输入（绝对路径）

  const labeler = () => makePathLabeler({
    targetAbs: dirAbs,
    workdirAbs: workdir,
    extractAbs,
    zipRel,
  })

  const recordStage = (name, stage) => {
    const label = labeler()
    const fixed = { ...stage }
    if (typeof fixed.reason === 'string') fixed.reason = label(fixed.reason)
    if (fixed.data !== undefined) {
      const ctx = { label, normalized }
      fixed.data = normalizeValue(fixed.data, ctx, `${name}.data`)
    }
    stages[name] = sortObject(fixed)
    return fixed
  }

  const skip = (name, reason) => {
    recordStage(name, { status: 'skipped', reason })
    return { status: 'skipped', reason }
  }
  const failStage = (name, code, reason, exitCode) => {
    recordStage(name, {
      status: 'failed',
      ...(typeof exitCode === 'number' ? { exitCode } : {}),
      ...(code ? { errorCode: code } : {}),
      reason,
    })
    return { status: 'failed', reason }
  }

  const pyRun = (argv, extra = {}) => execBounded(py.bin, argv, {
    cwd: workdir,
    signal: opts.signal,
    timeoutMs: opts.timeoutMs || STAGE_TIMEOUT_MS,
    ...extra,
  })

  const stageScript = (rel) => join(SKILLS_DIR, rel)
  const jsonOut = (name) => join(workdir, `${name}.json`)

  // ── gerbers ──
  const gerberStage = async () => {
    if (artifacts.gerberZips.length) {
      zipRel = artifacts.gerberZips[0]
      const zipAbs = resolve(dirAbs, zipRel)
      extractAbs = join(workdir, 'gerbers')
      mkdirSync(extractAbs, { recursive: true })
      const un = await pyRun(['-m', 'zipfile', '-e', zipAbs, extractAbs])
      if (un.code !== 0) return failStage('gerbers', 'MEASUREMENT_FAILED',
        `解压 ${zipRel} 失败（退出码 ${un.code}）：${tailText(un.err, 600)}`, un.code)
      inputPaths.push(zipAbs)
      const out = jsonOut('gerbers')
      const r = await pyRun([stageScript('kicad/scripts/analyze_gerbers.py'), extractAbs, '-o', out])
      if (r.code !== 0) return failStage('gerbers', 'MEASUREMENT_FAILED',
        `analyze_gerbers.py 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
      let data
      try { data = readJsonFile(out) } catch (e) {
        return failStage('gerbers', 'MEASUREMENT_FAILED', `读不动 gerber.json：${e.message}`, 0)
      }
      const fs = findingsOf(data)
      recordStage('gerbers', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, input: `${zipRel}!/` })
      return { status: 'completed', findings: fs }
    }
    // 散装 Gerber：直接在目标目录上跑（analyzer 只读输入目录，写 -o 到 workdir）。
    if (!artifacts.gerberLoose.length) {
      return skip('gerbers', '目录里没有 Gerber/钻孔产物（*.zip 含 GERBER，或散装 .gtl/.gbl/.gto/.gts/.gko/.drl）')
    }
    inputPaths.push(resolve(dirAbs, artifacts.gerberLoose[0]))
    const out = jsonOut('gerbers')
    const r = await pyRun([stageScript('kicad/scripts/analyze_gerbers.py'), dirAbs, '-o', out])
    if (r.code !== 0) return failStage('gerbers', 'MEASUREMENT_FAILED',
      `analyze_gerbers.py 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = readJsonFile(out) } catch (e) {
      return failStage('gerbers', 'MEASUREMENT_FAILED', `读不动 gerber.json：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage('gerbers', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, input: '.' })
    return { status: 'completed', findings: fs }
  }

  // ── schematic ──
  const schematicStage = async () => {
    if (!artifacts.schematics.length) {
      return skip('schematic', '目录里没有 *.kicad_sch 原理图')
    }
    const rel = artifacts.schematics[0]
    const abs = resolve(dirAbs, rel)
    inputPaths.push(abs)
    const out = jsonOut('schematic')
    const r = await pyRun([stageScript('kicad/scripts/analyze_schematic.py'), abs, '-o', out])
    if (r.code !== 0) return failStage('schematic', 'MEASUREMENT_FAILED',
      `analyze_schematic.py 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = readJsonFile(out) } catch (e) {
      return failStage('schematic', 'MEASUREMENT_FAILED', `读不动 schematic.json：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage('schematic', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, input: rel })
    return { status: 'completed', findings: fs }
  }

  // ── pcb ──
  const pcbStage = async () => {
    if (!artifacts.pcbs.length) {
      return skip('pcb', '目录里没有 *.kicad_pcb 布局')
    }
    const rel = artifacts.pcbs[0]
    const abs = resolve(dirAbs, rel)
    inputPaths.push(abs)
    const out = jsonOut('pcb')
    const r = await pyRun([stageScript('kicad/scripts/analyze_pcb.py'), abs, '-o', out])
    if (r.code !== 0) return failStage('pcb', 'MEASUREMENT_FAILED',
      `analyze_pcb.py 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = readJsonFile(out) } catch (e) {
      return failStage('pcb', 'MEASUREMENT_FAILED', `读不动 pcb.json：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage('pcb', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, input: rel })
    return { status: 'completed', findings: fs }
  }

  // ── 依赖 schematic/pcb 的派生 stage：cross / emc / thermal / spice ──
  const derivedStage = async (name, argvFactory, need) => {
    const schDone = stages.schematic && stages.schematic.status === 'completed'
    const pcbDone = stages.pcb && stages.pcb.status === 'completed'
    if (need === 'both' && !(schDone && pcbDone)) {
      return skip(name, `需要 schematic 与 pcb 两个 stage 都完成（schematic=${schDone ? 'completed' : 'skipped'}，pcb=${pcbDone ? 'completed' : 'skipped'}）`)
    }
    if (need === 'schematic' && !schDone) {
      return skip(name, `需要 schematic stage 完成（当前 ${stages.schematic ? stages.schematic.status : '未请求'}）`)
    }
    // 上游参数里 `-p` 是可选的：没有 pcb 结果时**不要**传一个不存在的路径。
    const args = argvFactory({ schematic: jsonOut('schematic'), pcb: pcbDone ? jsonOut('pcb') : null })
    const out = jsonOut(name)
    const withOut = [...args, '-o', out]
    const r = await pyRun(withOut)
    if (r.code !== 0) return failStage(name, 'MEASUREMENT_FAILED',
      `${basename(args[0])} 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = readJsonFile(out) } catch (e) {
      return failStage(name, 'MEASUREMENT_FAILED', `读不动 ${name}.json：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage(name, { status: 'completed', exitCode: 0, findingsCount: fs.length, data })
    return { status: 'completed', findings: fs }
  }

  const spiceStage = async () => {
    const spiceAvailable = capability.spice.available
    if (!spiceAvailable) {
      // 先回答「环境缺什么」再回答「输入缺什么」：显式 `--stages spice` 时，
      // 用户要的是「为什么 spice 跑不了」，而模拟器缺失是**环境**问题（exit 2）。
      return skip('spice', 'spice simulator (ngspice/ltspice/xyce) not found in PATH')
    }
    const schDone = stages.schematic && stages.schematic.status === 'completed'
    if (!schDone) return skip('spice', `需要 schematic stage 完成（当前 ${stages.schematic ? stages.schematic.status : '未请求'}）`)
    const out = jsonOut('spice')
    const r = await pyRun([
      stageScript('spice/scripts/simulate_subcircuits.py'),
      jsonOut('schematic'), '--offline', '-o', out,
    ])
    if (r.code !== 0) return failStage('spice', 'MEASUREMENT_FAILED',
      `simulate_subcircuits.py 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = readJsonFile(out) } catch (e) {
      return failStage('spice', 'MEASUREMENT_FAILED', `读不动 spice.json：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage('spice', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, simulator: capability.spice.bin })
    return { status: 'completed', findings: fs }
  }

  const bomStage = async () => {
    // 默认离线不跑 online 组：显式点名 bom 但没给 --online 时，由下面的 enforce
    // 把它翻成 exit 2（「没能测」），而不是悄悄跑一个用户没请求的网络相邻 stage。
    if (!opts.online) return skip('bom', 'bom stage 属于 online 组，需要 --online（默认离线不跑）')
    if (!artifacts.schematics.length) return skip('bom', '目录里没有 *.kicad_sch 原理图，无法做 BOM 检查')
    const rel = artifacts.schematics[0]
    const abs = resolve(dirAbs, rel)
    const r = await pyRun([stageScript('bom/scripts/bom_manager.py'), 'analyze', abs, '--json'])
    if (r.code !== 0) return failStage('bom', 'MEASUREMENT_FAILED',
      `bom_manager.py analyze 退出码 ${r.code}：${tailText(r.err, 800)}`, r.code)
    let data
    try { data = parseJsonOutput(r.out) } catch (e) {
      return failStage('bom', 'MEASUREMENT_FAILED', `bom_manager.py 输出不是 JSON：${e.message}`, 0)
    }
    const fs = findingsOf(data)
    recordStage('bom', { status: 'completed', exitCode: 0, findingsCount: fs.length, data, input: rel })
    return { status: 'completed', findings: fs }
  }

  // 4) 逐 stage 执行。显式点名的 stage 必须真的跑起来；自动模式允许 skipped。
  const explicitSet = explicit ? new Set(requested) : null
  const enforce = (name, res) => {
    if (!explicitSet || !explicitSet.has(name)) return null
    if (res.status === 'skipped') {
      const isSpice = name === 'spice'
      const isBom = name === 'bom'
      const code = isSpice || isBom ? 'ENV_MISSING' : 'MISSING_INPUT'
      return { code, message: `${name} 是显式点名的 stage，但跑不起来：${res.reason}` }
    }
    if (res.status === 'failed') {
      return { code: 'MEASUREMENT_FAILED', message: `${name} 是显式点名的 stage，但它失败了：${res.reason || ''}`.trim() }
    }
    return null
  }

  /**
   * 给「中途 exit 2」的信封补上**已经跑完的那部分**结果。
   *
   * 不补的话，`--stages gerbers,spice`（spice 缺模拟器）会返回一个 stages 里有
   * `gerbers=completed`、而 `summary.stagesRun=0` 的信封 —— 自相矛盾，且读的人
   * 会以为 gerbers 也没跑。
   */
  const withPartial = (out) => {
    const norm = findings.map((f) => ({ stage: f.stage, code: f.code, severity: severityOf(f.severity), message: f.message }))
    out.summary = {
      stagesRequested: requested.length,
      stagesRun: STAGES.filter((n) => stages[n] && stages[n].status === 'completed').length,
      stagesSkipped: STAGES.filter((n) => stages[n] && stages[n].status === 'skipped').length,
      stagesFailed: STAGES.filter((n) => stages[n] && stages[n].status === 'failed').length,
      findings: norm.length,
      errors: norm.filter((f) => f.severity === 'error').length,
      warnings: norm.filter((f) => f.severity === 'warning').length,
      infos: norm.filter((f) => f.severity === 'info').length,
    }
    out.findings = norm
    out.stages = stages
    out.capability = capability
    out.normalized = [...normalized].sort()
    out.artifacts = [...artifacts.schematics, ...artifacts.pcbs, ...artifacts.gerberZips, ...artifacts.gerberLoose]
    out.notes = [...artifacts.notes, ...stageNotes]
    return out
  }

  try {
    for (const name of requested) {
      if (opts.signal && opts.signal.aborted) {
        // 「已跑完的 stage 结果」必须留在信封里，summary 也要按真实条数填 ——
        // 否则一个跑了一半的评审会报 `stagesRun: 0`，读的人以为一个 stage 都没跑。
        return withPartial(fail2('ABORTED',
          '调用被取消，已停止后续 stage（已完成的 stage 结果保留在 stages 里）', {}))
      }
      let res
      if (name === 'gerbers') res = await gerberStage()
      else if (name === 'schematic') res = await schematicStage()
      else if (name === 'pcb') res = await pcbStage()
      else if (name === 'cross') {
        res = await derivedStage('cross', ({ schematic, pcb }) => [
          stageScript('kicad/scripts/cross_analysis.py'),
          '-s', schematic, '-p', pcb,
        ], 'both')
      } else if (name === 'emc') {
        res = await derivedStage('emc', ({ schematic, pcb }) => [
          stageScript('emc/scripts/analyze_emc.py'),
          '-s', schematic, ...(pcb ? ['-p', pcb] : []),
        ], 'schematic')
      } else if (name === 'thermal') {
        // 上游 analyze_thermal.py 的 --schematic 与 --pcb **都是必填**（实测：只给 -s 会
        // argparse 退 2「the --schematic and --pcb arguments are required」）。所以它跟 cross 一样，
        // 必须两个 stage 都完成；否则这是「输入不齐 ⇒ skipped」，不是「stage 失败」。
        res = await derivedStage('thermal', ({ schematic, pcb }) => [
          stageScript('kicad/scripts/analyze_thermal.py'),
          '-s', schematic, '-p', pcb,
        ], 'both')
      } else if (name === 'spice') res = await spiceStage()
      else if (name === 'bom') res = await bomStage()
      else res = skip(name, '未实现的 stage')

      const violation = enforce(name, res)
      if (violation) {
        // 显式 stage 跑不起来 = 「没能测」（2），不是「结论为否」（1）。
        return withPartial(fail2(violation.code, violation.message,
          { stage: name, status: res.status },
          name === 'spice'
            ? '装 ngspice 并放进 PATH，或用 PCB_AUTO_SPICE_BIN 指向模拟器可执行文件'
            : (name === 'bom' ? 'bom stage 需要 --online' : '检查该 stage 需要的输入产物是否存在')))
      }
      if (res.findings) findings.push(...res.findings.map((f) => ({ stage: name, ...f })))
    }
  } finally {
    // 临时目录必须清掉：里面是解压出来的 Gerber 与中间 JSON。
    try { rmSync(workdir, { recursive: true, force: true }) } catch { /* 清理失败不改变结论 */ }
  }

  // 5) 汇总。
  const stageNames = STAGES.filter((n) => stages[n])
  const stagesRun = stageNames.filter((n) => stages[n].status === 'completed').length
  const stagesSkipped = stageNames.filter((n) => stages[n].status === 'skipped').length
  const stagesFailed = stageNames.filter((n) => stages[n].status === 'failed').length
  const normFindings = findings.map((f) => ({ stage: f.stage, code: f.code, severity: severityOf(f.severity), message: f.message }))
  const errors = normFindings.filter((f) => f.severity === 'error').length
  const warnings = normFindings.filter((f) => f.severity === 'warning').length
  const infos = normFindings.filter((f) => f.severity === 'info').length

  let exitCode = 0
  if (stagesFailed > 0) exitCode = 1
  else if (errors > 0) exitCode = 1
  else if (opts.strict && warnings > 0) exitCode = 1
  const status = exitCode === 1 ? 'fail' : (warnings > 0 ? 'warn' : 'pass')

  // asOf：取本次真正用到的输入文件里最新的 mtime（**不是** now()）。
  // 用 now() 会让两次 stdout 差一个时间戳，第 ③ 条确定性断言就永远绿不了。
  let asOfMs = 0
  for (const p of inputPaths) {
    try { asOfMs = Math.max(asOfMs, statSync(p).mtimeMs) } catch { /* 读不到就不参与 */ }
  }
  const asOf = asOfMs > 0 ? new Date(asOfMs).toISOString() : null

  return {
    ok: exitCode !== 1,
    exitCode,
    status,
    target: targetRel,
    asOf,
    summary: {
      stagesRequested: requested.length,
      stagesRun,
      stagesSkipped,
      stagesFailed,
      findings: normFindings.length,
      errors,
      warnings,
      infos,
    },
    findings: normFindings,
    stages,
    capability,
    normalized: [...normalized].sort(),
    artifacts: [
      ...artifacts.schematics.map((p) => p),
      ...artifacts.pcbs.map((p) => p),
      ...artifacts.gerberZips.map((p) => p),
      ...artifacts.gerberLoose.map((p) => p),
    ],
    notes: [...artifacts.notes, ...stageNotes],
  }
}

/**
 * 只读能力快照（`doctor` 的信息行用它）。**不跑任何 stage**。
 *
 * 注意这里是「信息」不是「阻塞项」：Python 缺失/过老、SPICE 缺失、分销商 key 缺失，
 * 都只影响 `review`，不影响 build / fabcheck / verify 这些主线操作。
 *
 * @param {{}} [opts] 目前没有参数（保留位置）
 */
export async function probeReview(opts = {}) {
  void opts
  const py = await probePython({ timeoutMs: 20000 })
  const spice = probeSpice()
  const vendors = probeDistributors()
  const vendor = probeVendor()
  const stageAvailability = {
    gerbers: true,
    schematic: true,
    pcb: true,
    cross: true,
    emc: true,
    thermal: true,
    spice: spice.available,
    bom: true,
  }
  return {
    python: { ok: py.ok, bin: py.bin, version: py.version, error: py.ok ? undefined : py.error.message },
    spice,
    distributors: vendors,
    vendor,
    stageAvailability,
  }
}

/** 供闸门用：把 vendored skills 的清单重新算一遍（与 UPSTREAM.json 的 treeSha256 对账）。 */
export function computeVendorTreeHash() {
  const files = []
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const d of entries) {
      const abs = join(dir, d.name)
      if (d.isDirectory()) walk(abs)
      else if (d.isFile()) files.push(abs)
    }
  }
  if (existsSync(SKILLS_DIR)) walk(SKILLS_DIR)
  const rels = files.map((abs) => relative(VENDOR_DIR, abs).split(sep).join('/')).sort()
  const lines = rels.map((rel) => `${createHash('sha256').update(readFileSync(join(VENDOR_DIR, rel))).digest('hex')}  ${rel}`)
  const manifestText = lines.join('\n') + (lines.length ? '\n' : '')
  return {
    manifestText,
    treeSha256: createHash('sha256').update(manifestText, 'utf8').digest('hex'),
    fileCount: rels.length,
    paths: rels,
  }
}
