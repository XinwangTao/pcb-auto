/**
 * pcb-auto · 唯一的一层实现
 *
 * 五个操作，纯 async 函数，不依赖任何框架、协议或 SDK。
 * CLI / MCP / DSH 插件都是这一层的薄壳 —— 一层实现，三种外壳。
 *
 * 为什么用 `.mjs`：仓库根的 package.json 没有 `"type": "module"`（因为 `scripts/*.js` 全是
 * CommonJS，改了会让 254 个脚本同时失效）。`.mjs` 扩展名让本文件在任何宿主里都是 ESM。
 *
 * @module pcb-auto/core
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTree, spawnTree } from './proc-utils.mjs'
import { buildLimiter, censusLimiter, limiterStats } from './build-semaphore.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库根：core/ 的上一级。`PCB_AUTO_ROOT` 可以覆盖。 */
export const ROOT = resolve(process.env.PCB_AUTO_ROOT || join(HERE, '..'))

const CAP = 48 * 1024
const DEFAULT_TIMEOUT = 45 * 60 * 1000

/** 当前时间戳，ISO 8601 本地时区。所有输出都带它 —— 一个没有时刻的数字不是记录。 */
const now = () => new Date().toISOString()

/**
 * 跑一个子进程，捕获有界输出。
 * 非零退出码是**数据**，不是异常 —— 上层必须能读到它。
 *
 * ## 超时 / 取消必须杀整棵进程树（2026-12-03 修）
 *
 * 以前这里把 AbortSignal 直接交给 `spawn`。Node 的语义是「结束这个 child」，
 * 也就是只杀**直接子进程**。而 build 的真实形状是
 * `node → pwsh run-all.ps1 → lceda-pro.exe / python / node`：
 * 取消之后第一层没了，孙进程还活着，还握着 `.pipeline.lock` 和 EDA session。
 * 批处理里这表现为「子进程卡住不退」，然后越积越多把提交内存吃满。
 *
 * 现在：取消/超时走 `killTree(pid)`（Windows `taskkill /T /F`，POSIX `kill(-pgid)`）。
 * 并且**不再把 signal 交给 spawn** —— 由本函数决定「先杀树、再结算」的顺序，
 * 否则 Node 会先把 child 干掉，我们就拿不到一个仍然有效的 pid 去杀它的后代。
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {{cwd?: string, signal?: AbortSignal, timeoutMs?: number}} [opts]
 * @returns {Promise<{code: number|null, out: string, err: string, timedOut: boolean, aborted: boolean}>}
 */
function run(cmd, args, opts = {}) {
  return new Promise((settle) => {
    // 收字节，最后再解码 —— 见 decodeText 的注释。中途按字符串拼会让「是不是合法
    // UTF-8」这个判断失去机会，因为 toString('utf8') 已经把坏字节变成 U+FFFD 了。
    const chunks = { out: [], err: [] }
    const sizes = { out: 0, err: 0 }
    let spawnErr = ''
    let timedOut = false
    let aborted = false
    let done = false
    let child = null
    let timer = null
    let settleTimer = null

    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null }
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null }
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
    }

    const finish = (code) => {
      if (done) return
      done = true
      cleanup()
      settle({
        code,
        out: decodeText(Buffer.concat(chunks.out)),
        err: decodeText(Buffer.concat(chunks.err)) + spawnErr,
        timedOut, aborted,
      })
    }

    /**
     * 取消/超时路径：先杀整棵树，再等 close；close 不来也必须在有限时间内结算。
     * 绝不为了「等一个已经放弃的进程」而让调用方挂住 —— 那正是这次要修的病。
     */
    const terminate = (why) => {
      if (done) return
      if (why === 'timeout') timedOut = true
      else aborted = true
      if (child && child.pid) {
        const k = killTree(child.pid)
        if (!k.ok) spawnErr += `\n[pcb-auto] 杀进程树失败 pid=${child.pid}（${k.via} ${k.detail || ''}）`
      }
      if (child && child.exitCode !== null) { finish(child.exitCode); return }
      settleTimer = setTimeout(() => finish(null), 2000)
      settleTimer.unref?.()
    }

    function onAbort() { terminate('abort') }

    if (opts.signal && opts.signal.aborted) { aborted = true; finish(null); return }

    const collect = (k) => (d) => {
      if (sizes[k] >= CAP) return
      chunks[k].push(d)
      sizes[k] += d.length
    }

    try {
      child = spawnTree(cmd, args, {
        cwd: opts.cwd || ROOT,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: '1',
          // Windows 上 Python 打管道默认用本地代码页（英文系统 cp1252 / 中文 cp936）。
          // cp1252 编码不了中文，脚本会抛 UnicodeEncodeError 崩在中途 ——
          // 于是「一行中文摘要」这件事本身让整个量具返回非 0。
          // 中文 Windows 上永远复现不了（cp936 能编码中文），只在别人的 CI 上炸。
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      spawnErr = String(e && e.message ? e.message : e)
      finish(null)
      return
    }

    child.stdout.on('data', collect('out'))
    child.stderr.on('data', collect('err'))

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

/**
 * 测试/验收用的入口：直接跑一条命令并暴露超时/取消语义。
 * 生产路径请走 build / census 等操作。
 */
export const runChild = (cmd, args, opts = {}) => run(cmd, args, opts)

/** 并发闸门快照（验收用）：limit / active / queued / peak。 */
export const concurrencyStats = () => limiterStats()

/**
 * 把子进程吐的字节解成文本。
 *
 * 为什么不能直接 `buf.toString('utf8')`：PowerShell 把中文写到**被重定向的 stdout**
 * 时用的是系统代码页（中文 Windows 上是 cp936/GBK），不是 UTF-8。直接按 UTF-8 解
 * 得到的是一串 U+FFFD —— 而且**不报错**，只是它说的那句人话没了。实测：
 * `pcb build` 的 detail 里，中文用户名下的绝对路径
 * `D:\Users\<中文名>\…` 变成 `D:\Users\������\…`。
 *
 * 所以先按 UTF-8 解，只有在出现替换字符时才换 GBK 重解一次。
 * 合法 UTF-8 永远不含 U+FFFD，所以这个回退不会破坏任何一种正确输入 —— 它只会
 * 把「本来就读错了」的那部分读对。两种解都脏时保留 UTF-8 的结果：宁可原样可见，
 * 也不猜。
 *
 * @param {Buffer} buf
 * @returns {string}
 */
export function decodeText(buf) {
  if (!buf || buf.length === 0) return ''
  const utf8 = buf.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    const gbk = new TextDecoder('gbk').decode(buf)
    if (!gbk.includes('\uFFFD')) return gbk
  } catch {
    // 这个 Node 没带 GBK 解码表（--without-intl）。那就只能用 UTF-8 的结果。
  }
  return utf8
}

/** @param {string} s @param {number} n */
export const tail = (s, n) => (s.length <= n ? s : '…(已截断 ' + (s.length - n) + ' 字符)\n' + s.slice(-n))

/**
 * 子进程**根本没起来**时，把 `spawn pwsh ENOENT` 换成一句能照做的话。
 *
 * `spawn pwsh ENOENT` 是事实，但它不是说明书：读者既不知道该装什么，
 * 也不知道这算不算「我的板子有问题」。而这正是最容易被误读的一种失败 ——
 * 命令退 2（没能运行），但只要读者把 2 记成「失败」，结论就反了。
 *
 * 返回 '' 表示不是这一类错误，调用方沿用原始输出。
 *
 * @param {{code: number|null, out: string, err: string}} r
 * @param {{bin: string, needs: string, envVar: string}} what
 * @returns {string}
 */
function explainNotStarted(r, what) {
  if (r.code !== null) return ''
  const all = (r.out || '') + '\n' + (r.err || '')
  if (!/\bENOENT\b/.test(all)) return ''
  return [
    `找不到 ${what.bin}，所以这条操作一次都没开始跑（退出码 2 = 没能运行，不是判据没过）。`,
    '',
    '这不是设计文件或产物的问题 —— 是这台机器缺依赖：',
    `  · ${what.needs}；`,
    `  · 已经装了但不在 PATH 上时，指一下即可：${what.envVar}=<可执行文件路径>。`,
    '',
    '不需要它的操作（只靠 Node，任何系统都能跑）：',
    '  node cli/pcb.mjs list',
    '  node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板" --dry',
    '  node cli/pcb.mjs fabcheck examples/d1',
  ].join('\n')
}

/** build / verify 都要 pwsh。 */
const PWSH_WHAT = {
  bin: 'pwsh',
  needs: 'build / verify 需要 PowerShell 7（命令名 pwsh），装好后重试',
  envVar: 'PCB_AUTO_PWSH',
}

/** census 要 Python 3。bin 用实际解析出来的路径，读者才知道它找的是哪一个。 */
const PYTHON_WHAT = (py) => ({
  bin: py,
  needs: 'census 需要 Python 3（命令名 python 或 python3），装好后重试',
  envVar: 'PCB_AUTO_PYTHON',
})

/** Node 解释器：默认就是跑本文件的这个。 */
export const nodeBin = () => process.env.PCB_AUTO_NODE || process.execPath

/** PowerShell 宿主。 */
export const pwshBin = () => process.env.PCB_AUTO_PWSH || 'pwsh'

/**
 * 找一个能用的 Python。优先 DSH 自带 runtime，其次 PATH。
 * @returns {string}
 */
export function pythonBin() {
  if (process.env.PCB_AUTO_PYTHON) return process.env.PCB_AUTO_PYTHON
  const c = join(process.env.USERPROFILE || '', '.dsh', 'dsh-runtimes',
    'dsh-primary-runtime', 'dependencies', 'python', 'python.exe')
  return existsSync(c) ? c : 'python'
}

/**
 * 读 `.pipeline.lock`（仓库根的 key=value 文本）。
 * 只比时间戳，**绝不**探测 pid 存活 —— Windows CPython 里 `os.kill(pid, 0)` 是
 * `TerminateProcess(handle, 0)`，会真的把持有锁的进程杀掉。一个只读工具不能杀人。
 * @returns {{pid: string, design: string, start: string, startEpoch: number|null}|null}
 */
export function readLock(root = ROOT) {
  const p = join(root, '.pipeline.lock')
  if (!existsSync(p)) return null
  try {
    const kv = {}
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const i = line.indexOf('=')
      if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
    const e = kv.start ? Date.parse(kv.start) : NaN
    return { pid: kv.pid || '?', design: kv.design || '?', start: kv.start || '?', startEpoch: Number.isFinite(e) ? e / 1000 : null }
  } catch {
    return null
  }
}

/** @param {string} p */
function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

/**
 * 文件 mtime（毫秒 epoch），读不到返回 null。
 *
 * 存在的唯一理由是回答「这份报告是刚刚算出来的，还是本来就躺在那儿」。
 * 量具跑完之后 mtime 没变 ⇒ 它没写文件 ⇒ 读到的是旧数据。
 *
 * @param {string} p
 * @returns {number|null}
 */
function fileMtime(p) {
  try { return statSync(p).mtimeMs } catch { return null }
}

/**
 * 找某个设计名最新的一次产物目录。
 * @param {string} root
 * @param {string} designName
 * @returns {string|null}
 */
/**
 * 从 run-all 的输出里拿出本次的输出目录。
 *
 * 【不能靠「遇到空格就停」定边界】旧写法是
 *     ([A-Za-z]:[\\/][^\s"']+)
 * 于是路径含空格时被截断：
 *     「-> C:\\Users\\John Doe\\…\\out\\X-20261127-101010」 → 取到 C:\\Users\\John
 * ⇒ existsSync 假 ⇒ runDir 为空 ⇒ 读不到 _run.json ⇒ 返回 ok:false、
 *   drcPassed:false、exportsOk:0/0，而 exitCode 是 **0** —— 一次成功构建被报成失败。
 * 作者机器路径无空格，所以本机永远复现不出来。
 *
 * 现在改成：先取「盘符开头直到行尾」的整段，再从尾往头**逐字符回退**，
 * 用「这个路径真的存在吗」来定边界 —— 而不是用字符类去猜。
 * 这样路径里有空格、有中文、行尾还跟了别的字，都没关系。
 *
 * @param {string} text run-all 的合并输出
 * @param {(p:string)=>boolean} [exists] 注入存在性判定（闸门用构造目录测）
 * @returns {string} 存在的目录，或空串
 */
export function extractRunDir(text, exists) {
  const has = typeof exists === 'function' ? exists : existsSync
  const src = String(text || '')

  // 1) 带标记的行：标记之后、盘符开头、一直到行尾
  const markers = /(?:流水线启动|输出目录|runDir)[^\n]*?([A-Za-z]:[\\/][^\n]*)/g
  const tails = []
  for (const m of src.matchAll(markers)) tails.push(m[1])

  // 2) 没有标记时：直接找形如 …/out/<名字>-YYYYMMDD-HHMMSS 的尾巴
  if (!tails.length) {
    const g = /([A-Za-z]:[\\/][^\n]*?out[\\/][^\n\\/]*?-[0-9]{8}-[0-9]{6})/g
    for (const m of src.matchAll(g)) tails.push(m[1])
  }

  for (const raw of tails) {
    // 去掉行尾的引号与标点（但不碰路径中间的）
    let cand = raw.trim().replace(/["'」「』]+$/g, '').replace(/[)）,;，。]+$/g, '').trim()
    if (!cand) continue
    // 从尾往头回退，第一个真存在的就是它
    for (let i = cand.length; i >= 3; i--) {
      const p = cand.slice(0, i).replace(/[\\/]+$/, '')
      if (p.length < 3) continue
      if (has(p)) return p
      // 遇到分隔符就可以大步回退，不必逐字符
      const j = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
      if (j > 2) i = j + 1
    }
  }
  return ''
}

function newestRunDir(root, designName) {
  const outDir = join(root, 'out')
  if (!existsSync(outDir)) return null
  let best = null
  let bestM = 0
  for (const entry of readdirSync(outDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(designName + '-')) continue
    const m = statSync(join(outDir, entry.name)).mtimeMs
    if (m > bestM) { bestM = m; best = join(outDir, entry.name) }
  }
  return best
}

/**
 * `out/` 下带 `_run.json` 的产物目录数 —— 也就是「本机语料有多大」。
 *
 * 单独一个函数是因为 `census` 必须能回答「**我的**语料」而不是「报告里写的」。
 * 两者在全新克隆里不一样：报告是随仓库发布的快照，本地是 0。
 *
 * @param {string} root
 * @returns {number}
 */
function countRunDirs(root) {
  const outDir = join(root, 'out')
  if (!existsSync(outDir)) return 0
  let n = 0
  try {
    for (const entry of readdirSync(outDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(outDir, entry.name, '_run.json'))) n++
    }
  } catch {
    // 读不到 `out/` 就是 0 个样本。**不要**在这里假装成功。
    return 0
  }
  return n
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 1：想法 → 设计 JSON
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{idea: string, out?: string, dry?: boolean, allowPartial?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function ideaToDesign(args, opt = {}) {
  const root = opt.root || ROOT
  if (!args || typeof args.idea !== 'string' || !args.idea.trim()) {
    return { ok: false, exitCode: 2, at: now(), reason: '必须给一个非空的 idea（中文想法）' }
  }
  const argv = [join(root, 'scripts', 'idea2design.js'), args.idea]
  if (args.out) argv.push('-o', resolve(root, args.out))
  if (args.dry) argv.push('--dry')
  if (args.allowPartial) argv.push('--allow-partial')

  const r = await run(nodeBin(), argv, { cwd: root, signal: opt.signal, timeoutMs: 5 * 60 * 1000 })
  if (r.code !== 0) {
    return {
      ok: false,
      exitCode: typeof r.code === 'number' ? r.code : 2,
      at: now(),
      reason: tail((r.err || r.out || '未知失败').trim(), 1500),
    }
  }
  const g = (re) => { const m = re.exec(r.out); return m ? m[1] : undefined }
  return {
    ok: true,
    exitCode: 0,
    at: now(),
    complexity: g(/复杂度\s*:\s*(\S+)/),
    components: Number(g(/器件\s*:\s*(\d+)\s*个/) || 0),
    connections: Number(g(/连接\s*(\d+)\s*条/) || 0),
    nets: Number(g(/网络\s*(\d+)\s*条/) || 0),
    netsList: (r.out.match(/^\s{2}网络\s*:\s*(.+)$/m) || [])[1] || '',
    parts: (r.out.match(/^\s{2}器件\s*:\s*(.+)$/m) || [])[1]?.trim().slice(0, 500) || '',
    path: g(/已写入\s*:\s*(.+)$/m)?.trim(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 2：设计 JSON → 制造文件（长跑，2–20 分钟）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{design: string}} args
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function build(args, opt = {}) {
  const root = opt.root || ROOT
  if (!args || typeof args.design !== 'string' || !args.design.trim()) {
    return { ok: false, exitCode: 2, at: now(), runDir: '', detail: '必须给 design（设计 JSON 路径）' }
  }
  const design = resolve(root, args.design)
  if (!existsSync(design)) {
    return { ok: false, exitCode: 2, at: now(), runDir: '', detail: `设计文件不存在：${design}` }
  }

  const lock = readLock(root)

  // ---- 并发闸门：先排队，再 spawn ----
  // 这一步必须在 spawn 之前。run-all 的 `.pipeline.lock` 是「排队」语义：
  // 抢不到就每 10s 重试、最长 90 分钟。如果在这里先 spawn，批量调用就会真的
  // 拉起几十个 pwsh 在锁上排队 —— 每个都先加载一遍运行时，提交内存先被吃满。
  const queueT0 = Date.now()
  let release
  try {
    release = await buildLimiter.acquire({ signal: opt.signal })
  } catch {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      runDir: '',
      detail: '调用在等待并发构建名额时被取消 —— 没有拉起任何子进程（这是期望行为，不是失败）',
      queueMs: Date.now() - queueT0,
      concurrency: buildLimiter.stats(),
    }
  }
  const queueMs = Date.now() - queueT0

  let r
  try {
    r = await run(pwshBin(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(root, 'run-all.ps1'), '-Design', design],
    { cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || DEFAULT_TIMEOUT })
  } finally {
    // 名额必须在这里就还掉：后面读 `_run.json` 不占构建并发。
    release()
  }

  const all = r.out + '\n' + r.err
  let runDir = extractRunDir(all)
  if ((!runDir || !existsSync(runDir))) {
    const name = (r.out.match(/设计\s*:\s*(\S+)/) || [])[1]
    runDir = name ? newestRunDir(root, name) : ''
  }

  const j = runDir ? readJson(join(runDir, '_run.json')) : null
  const gates = (j && j.gates) || {}
  const notStarted = explainNotStarted(r, PWSH_WHAT)
  // 超时/取消必须出现在 detail 里，否则读者只会看到「产物没写完」而不知道
  // 是这一轮被我们主动掐掉的。两者的处置完全不同。
  const stopNote = r.timedOut
    ? `构建超时（>${Math.round((opt.timeoutMs || DEFAULT_TIMEOUT) / 1000)}s），已杀整棵进程树`
    : (r.aborted ? '调用被取消，已杀整棵进程树' : '')
  return {
    ok: Boolean(j && j.ok),
    // 超时/取消不是「结论为否」：退出码 1 会被读成「板子有问题」，
    // 而真相是「这一轮没能测完」。按契约归到 2（没能运行/没能测）。
    exitCode: (r.timedOut || r.aborted) ? 2 : (typeof r.code === 'number' ? r.code : 2),
    at: now(),
    runDir: runDir || '',
    designName: (j && j.designName) || '',
    strategy: (all.match(/策略[=:]\s*(\S+)/) || [])[1] || '',
    drcPassed: Boolean(gates.drcPassed),
    drcViolations: Number(gates.drcLeafCount || 0),
    exportsOk: Number(gates.exportsOk || 0),
    exportsTotal: Number(gates.exportsTotal || 0),
    artifacts: Number(gates.artifacts || 0),
    elapsedSec: j && j.elapsedMs ? Math.round(j.elapsedMs / 100) / 10 : null,
    lockSeen: lock ? lock.design : null,
    // 排队等了多久：批量场景下「慢」的归因分水岭 —— 是流水线本身慢，
    // 还是在等并发名额。
    queueMs,
    timedOut: Boolean(r.timedOut),
    aborted: Boolean(r.aborted),
    concurrency: buildLimiter.stats(),
    detail: [stopNote, notStarted || tail(all.trim(), 2000)].filter(Boolean).join('\n\n'),
    logPath: runDir ? join(runDir, '_run.json') : '',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 3：目录 → 能不能下单（唯一的可下单权威）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{dir: string}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function fabcheck(args, opt = {}) {
  const root = opt.root || ROOT
  if (!args || typeof args.dir !== 'string' || !args.dir.trim()) {
    return { orderable: false, exitCode: 2, at: now(), dir: '', blockerCount: 0, warningCount: 0, blockers: '', raw: '必须给 dir（产物目录）' }
  }
  const dir = resolve(root, args.dir)
  if (!existsSync(dir)) {
    return { orderable: false, exitCode: 2, at: now(), dir, blockerCount: 0, warningCount: 0, blockers: '', raw: `目录不存在：${dir}` }
  }
  const r = await run(nodeBin(), [join(root, 'scripts', 'fabcheck.js'), dir],
    { cwd: root, signal: opt.signal, timeoutMs: 2 * 60 * 1000 })

  let j = null
  try { j = JSON.parse(r.out) } catch { /* 退出码 2 时不保证是 JSON */ }
  const blockers = j && Array.isArray(j.blockers) ? j.blockers : []
  const warnings = j && Array.isArray(j.warnings) ? j.warnings : []
  return {
    orderable: r.code === 0,
    exitCode: typeof r.code === 'number' ? r.code : 2,
    at: now(),
    dir,
    blockerCount: blockers.length,
    warningCount: warnings.length,
    blockerIds: [...new Set(blockers.map((b) => (b && b.id) || '?'))],
    blockers: blockers.map((b) => `${(b && b.id) || '?'}: ${((b && b.msg) || '').slice(0, 200)}`).join('\n'),
    raw: j ? '' : tail((r.out + r.err).trim(), 1200),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 4：全语料普查
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{settle?: number}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function census(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const script = join(root, 'out', '_probe', 'fab-census.py')
  const reportPath = join(root, 'out', '_probe', 'fab-census.json')

  // 失败也用同一个形状返回：`source: 'none'`。
  // 不这么做的后果是调用方得先判断「这个对象里到底有没有 source 字段」才能分支，
  // 而漏判就会把 undefined 当成一个正常取值（这个坑在 CI 上真踩到过）。
  const fail = (reason, raw) => ({
    ok: false, exitCode: 2, at: now(), source: 'none', reason,
    dirs: 0, fabOk: 0, blocked: 0, parseErrors: 0, inFlight: 0,
    raw: raw ?? '', reportPath: '',
  })

  if (!existsSync(script)) {
    return fail('找不到量具', `找不到量具：${script}\n（out/_probe/ 是随仓库发布的，若缺失说明克隆不完整）`)
  }

  // 记下跑之前的 mtime。跑完如果它没变，说明脚本**没有写出新结果**，
  // 那么读到的就是上一次（甚至是从仓库里带出来的）报告。
  // 不做这个判断，就会把一份旧数据盖上「现在」的时间戳 —— 那是最难发现的一类错。
  const mtimeBefore = fileMtime(reportPath)

  const argv = [script, '--quiet']
  if (args.settle) argv.push('--settle', String(args.settle))
  const py = pythonBin()

  // 同上：普查也是「先排队再 spawn」。多份普查并发跑只会互相抢磁盘与 node 进程。
  // 默认上限 1（`PCB_AUTO_MAX_CENSUS` 可调）。
  const queueT0 = Date.now()
  let release
  try {
    release = await censusLimiter.acquire({ signal: opt.signal })
  } catch {
    return fail('调用在等待普查并发名额时被取消 —— 没有拉起任何子进程（这是期望行为，不是失败）', '')
  }
  const queueMs = Date.now() - queueT0

  let r
  try {
    // timeoutMs 可由调用方覆盖：验收要能在秒级证明「量具卡住 → 不读旧报告」，
    // 而不是等满 15 分钟。
    r = await run(py, argv, {
      cwd: root,
      signal: opt.signal,
      timeoutMs: opt.timeoutMs || 15 * 60 * 1000,
    })
  } finally {
    release()
  }

  const failed = {
    ok: false,
    // 超时/取消 = 「没能测」，不是「测出来是否」。退出码 1 会被读成后者。
    exitCode: (r.timedOut || r.aborted)
      ? 2
      : (typeof r.code === 'number' && r.code !== 0 ? r.code : 2),
    at: now(),
    source: 'none',
    reason: r.timedOut
      ? '量具超时（超过时限），已杀整棵进程树'
      : (r.aborted ? '调用被取消，已杀整棵进程树'
        : (r.code === null ? `量具没能启动（${py}）` : `量具退出码 ${r.code}`)),
    dirs: 0, fabOk: 0, blocked: 0, parseErrors: 0, inFlight: 0,
    queueMs,
    timedOut: Boolean(r.timedOut),
    aborted: Boolean(r.aborted),
    concurrency: censusLimiter.stats(),
    raw: explainNotStarted(r, PYTHON_WHAT(py))
      || tail((r.out + r.err).trim(), 1500)
      // spawn 失败时 stdout/stderr 本来是空的，这段兜底曾经是唯一解释来源。
      // 但 child.on('error') 会把 `spawn … ENOENT` 塞进 err，于是 `||` 里的
      // 人话**永远轮不到**——一句写得挺好、却一次都没打出来过的说明。
      // 现在由 explainNotStarted 顶上去，这里只留非 ENOENT 的最后一道。
      || (r.code === null
        ? `无法执行 "${py}"。census 需要 Python 3。\n`
          + `装一个，或用环境变量指定：PCB_AUTO_PYTHON=<python 可执行文件路径>`
        : ''),
    reportPath: '',
  }

  // 退出码非 0 ⇒ **不要**去读报告文件。磁盘上可能躺着一份旧的，
  // 读它就是「量具读不到输入时保持沉默，还把上次的答案拿出来」。
  if (r.code !== 0) return failed

  const mtimeAfter = fileMtime(reportPath)
  const refreshed = mtimeAfter !== null && mtimeAfter !== mtimeBefore

  const j = readJson(reportPath)
  if (!j || !j.all) return failed

  const st = j.self_ok_true || {}
  const ids = j.blocker_ids || {}

  // 「这份数据是哪来的」其实是**两个**问题，以前被挤在 `source` 一个字段里：
  //
  //   Q1  headline（`dirs` / `fabOk` / `blocked`）是不是**本机语料**的测量？
  //   Q2  报告文件有没有被这次运行重写？
  //
  // 挤在一个字段里，两种情形就互相矛盾：量具跑成功但没写报告时，
  // 如果本机一句 `out/*/_run.json` 都没有，那 `dirs: 0` 是**刚刚数出来的**（Q1=live），
  // 而文件确实没被重写（Q2=false）。只报一个值，无论报哪个都在骗人。
  //
  // 现在：`source` 只回答 Q1，`refreshed` 单独回答 Q2。
  const localDirs = countRunDirs(root)
  const reportDirs = j.all.n || 0

  // 本机没有语料，但报告里有数字 —— 报告描述的是**别人**的机器。
  // `census` 回答的是「我的语料怎么样」，所以如实给 0。
  // 不这么做，一个全新克隆会看到 `dirs: 56`，然后以为装错了。
  if (localDirs === 0 && reportDirs > 0) {
    return {
      ok: true,
      exitCode: 0,
      at: now(),
      source: 'live',          // 那 0 个目录是当场数出来的
      refreshed: false,        // 但报告文件没被重写（量具拒绝销毁证据）
      corpusNote: '你的克隆里 out/ 没有产物目录，所以这次没有可测的样本。'
        + `随仓库发布的那份快照（${reportDirs} 个目录，测于 ${j.measured_at || '未知时刻'}）`
        + '描述的是作者机器，不是你的 —— 先跑出产物再来。'
        + '为了不销毁证据，这次没有覆盖 out/_probe/fab-census.json。',
      emptyNote: '没有可测量的产物目录（out/ 下没有带 _run.json 的目录）。这不是「全部可下单」，是没有样本。',
      localDirs: 0,
      snapshotDirs: reportDirs,
      snapshotAt: j.measured_at || null,
      dirs: 0, fabOk: 0, blocked: 0, parseErrors: 0, inFlight: 0,
      selfOkTrue: 0, selfOkTrueOk: 0,
      blockerIds: '', blockerMap: {},
      reportPath,
    }
  }

  // 本机有语料，但报告没被重写 —— 报告相对本机是旧的，headline 只能标 snapshot。
  const headlineFromStaleFile = localDirs > 0 && !refreshed

  return {
    ok: true,
    exitCode: 0,
    // at 是**这份数据什么时候测的**，不是「我什么时候读的」。两者不是一回事。
    at: headlineFromStaleFile && mtimeAfter ? new Date(mtimeAfter).toISOString() : now(),
    // live = headline 描述的是本机现在；snapshot = 描述的是磁盘上某个更早的时刻。
    // 消费者必须能分辨 —— 否则「53/56 可下单」会被当成此刻的事实。
    source: headlineFromStaleFile ? 'snapshot' : 'live',
    // Q2 单独可见：报告文件到底有没有被这次运行重写。
    refreshed,
    ...(headlineFromStaleFile ? {
      sourceNote: '量具没有写出新报告，这份数据来自已有的 out/_probe/fab-census.json（可能是随仓库发布的快照）。要一次真实测量，请在有产物目录的仓库里跑。',
    } : {}),
    // 0 个目录不是「全部通过」。不加这一句，`dirs:0 / blocked:0 / ok:true`
    // 会被读成一份完美的成绩单 —— 而它其实一分数据都没有。
    ...(reportDirs === 0 ? {
      emptyNote: '没有可测量的产物目录（out/ 下没有带 _run.json 的目录）。这不是「全部可下单」，是没有样本。',
    } : {}),
    dirs: reportDirs,
    // 本机语料有多大。和 dirs 不相等就说明 headline 描述的不是这台机器。
    localDirs,
    queueMs,
    concurrency: censusLimiter.stats(),
    fabOk: j.all.fab_ok || 0,
    blocked: j.all.fab_blocked || 0,
    parseErrors: j.all.fab_error || 0,
    inFlight: Array.isArray(j.in_flight) ? j.in_flight.length : 0,
    settle: typeof j.settle_s === 'number' ? j.settle_s : null,
    selfOkTrue: st.n || 0,
    selfOkTrueOk: st.fab_ok || 0,
    blockerIds: Object.entries(ids).map(([k, v]) => `${k}×${v}`).join(', ').slice(0, 400),
    blockerMap: ids,
    reportPath,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 5：交付一致性复核
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{skipCensus?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function verify(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', join(root, 'verify-delivery.ps1')]
  if (args.skipCensus) argv.push('-SkipCensus')
  const r = await run(pwshBin(), argv, { cwd: root, signal: opt.signal, timeoutMs: 20 * 60 * 1000 })
  const all = r.out + '\n' + r.err
  const line = /PASS\s+(\d+)\s+INFO\s+(\d+)\s+WARN\s+(\d+)\s+FAIL\s+(\d+)\s+ERROR\s+(\d+)/.exec(all)
  return {
    ok: r.code === 0,
    exitCode: typeof r.code === 'number' ? r.code : 2,
    at: now(),
    verdict: (/VERDICT=(\w+)/.exec(all) || [])[1] || 'UNKNOWN',
    pass: line ? Number(line[1]) : 0,
    info: line ? Number(line[2]) : 0,
    warn: line ? Number(line[3]) : 0,
    fail: line ? Number(line[4]) : 0,
    error: line ? Number(line[5]) : 0,
    // 「没能测量」单独一个数。少了它，`fail: 0` 会被读成「全都过了」——
    // 而在一个还没有产物的克隆里，真相是「一条判据都没跑成」。
    nosample: (all.match(/NOSAMPLE\s+(\d+)/) || [])[1] ? Number((all.match(/NOSAMPLE\s+(\d+)/) || [])[1]) : 0,
    failures: (all.match(/\[(?:FAIL|ERROR)\][^\n]*/g) || []).slice(0, 12).join('\n'),
    // 同 build：`spawn pwsh ENOENT` 是事实，不是说明书。
    raw: line ? '' : (explainNotStarted(r, PWSH_WHAT) || tail(all.trim(), 1500)),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作目录：CLI 与 MCP 共用同一张表，避免两套参数定义漂移
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 每个操作的自描述。CLI 用它生成 `--help`，MCP 用它生成 `tools/list`，
 * 所以**不存在**「文档说有、接口里没有」这种漂移。
 */
export const OPS = {
  'idea-to-design': {
    fn: ideaToDesign,
    summary: '把一句中文想法编译成设计 JSON（确定性：同一句想法 → 字节相同）',
    summaryEn: 'Compile a Chinese board idea into a design JSON (deterministic).',
    args: {
      idea: { type: 'string', required: true, description: '中文想法，例如「做一个 SHT30 温湿度采集板，I2C 经排针引出」' },
      out: { type: 'string', description: '输出路径，默认 designs/gen-<slug>.json' },
      dry: { type: 'boolean', description: '只打印，不写盘' },
      allowPartial: { type: 'boolean', description: '接受「想法点名了但配方装不上」的器件（默认拒绝，因为静默丢器件会做出一块少料的板却照样报通过）' },
    },
  },
  build: {
    fn: build,
    summary: '跑完整条流水线：设计 JSON → 布局 → 布线 → DRC → Gerber/BOM/PnP（2–20 分钟）',
    summaryEn: 'Run the full pipeline: design JSON → layout → routing → DRC → Gerber/BOM/PnP (2–20 min).',
    args: {
      design: { type: 'string', required: true, description: '设计 JSON 路径（相对仓库根或绝对路径）' },
    },
  },
  fabcheck: {
    fn: fabcheck,
    summary: '离线 DFM 闸门：这个目录能不能直接下单（退出码 0 可 / 1 阻断 / 2 调用错误）',
    summaryEn: 'Offline DFM gate: can this directory be ordered as-is (exit 0 / 1 / 2).',
    args: {
      dir: { type: 'string', required: true, description: '产物目录（相对仓库根或绝对路径）' },
    },
  },
  census: {
    fn: census,
    summary: '对全部已沉淀产物目录跑 DFM 闸门，给出可打样率',
    summaryEn: 'Run the DFM gate over every settled product directory and report the pass rate.',
    args: {
      settle: { type: 'integer', description: '目录要静默多少秒才算沉淀（默认 180）' },
    },
  },
  verify: {
    fn: verify,
    summary: '重跑全部交付一致性判据（跨文件对账、闸门覆盖、产物格式、孤儿目录）',
    summaryEn: 'Re-run every delivery consistency assertion.',
    args: {
      skipCensus: { type: 'boolean', description: '跳过 DFM 普查（约 17 s → 6 s）' },
    },
  },
}

/**
 * 按操作名分发，并把参数规范化。
 * @param {string} opName
 * @param {Record<string, unknown>} rawArgs
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function dispatch(opName, rawArgs, opt = {}) {
  const op = OPS[opName]
  if (!op) throw new Error(`未知操作：${opName}（可用：${Object.keys(OPS).join(', ')}）`)
  return op.fn(rawArgs || {}, opt)
}
