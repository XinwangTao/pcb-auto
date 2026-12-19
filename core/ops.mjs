/**
 * pcb-auto · 唯一的一层实现
 *
 * 六个操作（含只读自检 `doctor`），纯 async 函数，不依赖任何框架、协议或 SDK。
 * CLI / MCP / DSH 插件都是这一层的薄壳 —— 一层实现，三种外壳。
 *
 * 为什么用 `.mjs`：仓库根的 package.json 没有 `"type": "module"`（因为 `scripts/*.js` 全是
 * CommonJS，改了会让 254 个脚本同时失效）。`.mjs` 扩展名让本文件在任何宿主里都是 ESM。
 *
 * @module pcb-auto/core
 */

import { existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTree, spawnTree } from './proc-utils.mjs'
import { buildLimiter, censusLimiter, limiterStats } from './build-semaphore.mjs'
import { probeReview, runReview } from './kicad-runner.mjs'
import { exitCodeFor as placeExitCode, placeAudit } from './place-audit.mjs'
import { charmOp } from './charm.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库自身的位置：`core/` 的上一级。版本号只从这里读，不受 `PCB_AUTO_ROOT` 影响。 */
const REPO = resolve(join(HERE, '..'))
/** 操作根：默认就是 REPO。`PCB_AUTO_ROOT` 可以覆盖（测试 / 换机部署）。 */
export const ROOT = resolve(process.env.PCB_AUTO_ROOT || REPO)

const CAP = 48 * 1024
const DEFAULT_TIMEOUT = 45 * 60 * 1000

/** 当前时间戳，ISO 8601 本地时区。所有输出都带它 —— 一个没有时刻的数字不是记录。 */
const now = () => new Date().toISOString()

/**
 * 仓库版本号：**唯一真源是根 `package.json`**。
 *
 * 不许在任何地方再写一份。两份版本号一定会漂，而漂开的时候没有任何闸门会红 ——
 * 真实缺陷（2026-12-05 实测）：`mcp/server.mjs` 的 `serverInfo.version` 写死 `1.0.0`，
 * 而 `package.json` 是 `1.2.0`。MCP 客户端看到的是一个不存在的版本，且没人会发现。
 *
 * 读不到时**不猜**：`'0.0.0-unknown'` 一眼就能看出「这份检出坏了」，
 * 而 `'0.0.0'` 会被当成一个真版本号发布出去。
 */
export const VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
    if (pkg && typeof pkg.version === 'string' && /^\d+\.\d+\.\d+/.test(pkg.version)) return pkg.version
  } catch {
    // 落到下面的 unknown：读不到 package.json 是「这份检出不完整」，
    // 不是「版本是 0」—— 两者不能共用一个值。
  }
  return '0.0.0-unknown'
})()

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
    // 调用错误（exit 2）走结构化信封：`code` 是稳定枚举，调用方按它分支。
    // 注意这里是 2 不是 1 —— 「参数没给」不是「想法被拒绝」，两者处置相反。
    return invocationError('BAD_ARGS', '必须给一个非空的 idea（中文想法）',
      { arg: 'idea', received: args && typeof args.idea === 'string' ? args.idea : typeof args?.idea },
      '把一个中文想法作为第一个位置参数传进来，例如：pcb idea-to-design "做一个 SHT30 温湿度采集板" --dry')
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
    return {
      ...invocationError('BAD_ARGS', '必须给 design（设计 JSON 路径）', { arg: 'design' },
        '传一个设计 JSON 的路径，例如：pcb build designs/gen-sht30.json'),
      // 旧字段保留：`runDir` 缺席本身就是一条断言（smoke 用它证明「没开工」）。
      runDir: '',
      detail: '必须给 design（设计 JSON 路径）',
    }
  }
  const design = resolve(root, args.design)
  if (!existsSync(design)) {
    return {
      ...invocationError('MISSING_INPUT', `设计文件不存在：${design}`, { design, root },
        '先跑 pcb idea-to-design "<中文想法>" 生成设计 JSON，或检查路径拼写'),
      runDir: '',
      detail: `设计文件不存在：${design}`,
    }
  }

  /*
   * ---- 构建前 lint：毫秒级，拦掉「跑 2–20 分钟才发现」的那类错 ----
   *
   * 在接入之前，这里**只**检查文件存在。于是：料号不存在、引脚名写错、位号重复、
   * 网络只连一个脚、或者拿一份 --free 起点来构建 —— 全都要等流水线跑完才发现，
   * 每次烧掉一次 invoke（实测量级 90–300 秒，最坏 590 秒 × 4 档重试）。
   *
   * 三态语义不许兼职（这是仓库硬契约）：
   *   lint 退 0 ⇒ 继续构建
   *   lint 退 1 ⇒ **发现问题**，不 spawn，直接把问题与修法返回（exitCode 2 = 没开工）
   *   lint 退 2 ⇒ 没量成（读不到文件等）。**不能**当成 0 放过去，也不能当成「设计错」
   *
   * 用 spawnSync 是刻意的：它是**毫秒级**的纯本地检查，不存在心跳问题
   * （心跳那条禁令只针对「用 spawnSync 包长任务」）。
   * 加 --allow-unverified 透传：确实要在无引脚表情况下构建时用它，但 lint 会打印警告。
   */
  const allowUnverified = Boolean(args.allowUnverified)
  let lintReport = null
  try {
    const req = createRequire(import.meta.url)
    const lintMod = req(join(root, 'scripts', 'design-lint.js'))
    const linted = lintMod.lintDesign(JSON.parse(readFileSync(design, 'utf8').replace(/^\uFEFF/, '')))
    lintReport = {
      fails: linted.fails,
      unverified: linted.unverified,
      notes: linted.notes,
      blocked: linted.fails.length > 0 || (linted.unverified.length > 0 && !allowUnverified),
    }
  } catch (e) {
    /*
     * lint 自己跑不起来 ⇒ **不能**当成「设计没问题」继续（那会把唯一的预检关掉）。
     * 但也不能一概拦住构建：可能是设计文件本身读不了（那 run-all 也会失败）。
     * 判据：读设计文件失败 = 没量成（退 2，不 spawn）；lint 模块加载失败 = 环境坏（退 2，不 spawn）。
     * 两者都不 spawn —— 因为一旦放行，预检就成了摆设。
     */
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      runDir: '',
      detail: `构建前 lint 未能执行（不是「设计没问题」）：${e && e.message}`,
      lint: { error: String((e && e.message) || e) },
      concurrency: buildLimiter.stats(),
    }
  }

  if (lintReport.blocked) {
    const why = lintReport.fails.length
      ? `${lintReport.fails.length} 个结构/引用问题`
      : `${lintReport.unverified.length} 项引脚未能验证（用 --allow-unverified 可强行构建）`
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      runDir: '',
      detail: `构建前 lint 拦住：${why} —— 没有拉起流水线（省下 2–20 分钟）。先按 lint 输出改设计。`,
      lint: lintReport,
      concurrency: buildLimiter.stats(),
    }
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
    // 连 pwsh 都没起来 = ENV_MISSING。**必须是 2**（没能测），不是 1（结论为否）——
    // 这两者处置相反：一个去装依赖，一个去修板子。
    ...(notStarted
      ? {
        error: { code: 'ENV_MISSING', message: notStarted, detail: { bin: pwshBin() } },
        nextAction: '装 PowerShell 7（winget install Microsoft.PowerShell），或用 PCB_AUTO_PWSH 指向 pwsh.exe',
      }
      : {}),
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
// 操作 2b：完整构建链（流水线 → 安装孔 → 外壳 → 外壳闸门）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `build` 只跑 stage 1（pipeline3.js）。这**不是**一份完整交付物：
 * 没有 3.2mm NPTH 安装孔，也没有 3D 外壳。
 *
 * 实测证据（2026-12-07，同日同机）：
 *   走 `build`      → NPTH 只有 0.6mm 孔，没有 `;Hole size (mounting) = 3.20000`，
 *                     目录里没有 _mounting-holes.json / enclosure/
 *   走 build-board  → NPTH 41 行，含 T02C3.20000 与 4 个 3.2mm 坐标
 *
 * 而 `enclosure.mjs` 是按「安装孔」规划螺柱的。于是 `build` 产出的目录拿去跑
 * 外壳闸门，会红在「螺柱 4 个 / 钻孔 0 个」—— 一边说有孔、一边说没孔，
 * 因为那个孔从来没被注入。
 *
 * 所以把完整链单独暴露成一个 op，而不是改 `build` 的语义：
 * 已有调用方（批处理、CI、别的会话）依赖 `build` = 「只跑流水线」这件事，
 * 悄悄让它多跑十几分钟并改写产物，是不可接受的破坏性变更。
 *
 * @param {{design: string, noEnclosure?: boolean, skipPipeline?: boolean, out?: string}} args
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function buildBoard(args, opt = {}) {
  const root = opt.root || ROOT
  if (!args || typeof args.design !== 'string' || !args.design.trim()) {
    return {
      ...invocationError('BAD_ARGS', '必须给 design（设计 JSON 路径）', { arg: 'design' },
        '传一个设计 JSON 的路径，例如：pcb build-board designs/gen-sht30.json'),
      runDir: '',
      detail: '必须给 design（设计 JSON 路径）',
    }
  }
  const design = resolve(root, args.design)
  if (!existsSync(design)) {
    return {
      ...invocationError('MISSING_INPUT', `设计文件不存在：${design}`, { design, root },
        '先跑 pcb idea-to-design "<中文想法>" 生成设计 JSON，或检查路径拼写'),
      runDir: '',
      detail: `设计文件不存在：${design}`,
    }
  }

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

  const argv = [join(root, 'scripts', 'build-board.mjs'), design]
  if (args.skipPipeline) argv.push('--skip-pipeline')
  if (args.noEnclosure) argv.push('--no-enclosure')
  if (typeof args.out === 'string' && args.out.trim()) argv.push('--out', resolve(root, args.out))

  let r
  try {
    // 直接 spawn node（不用 pwsh）：build-board 自己是 node 脚本，
    // 它内部再 `node cli...`/`pwsh run-all.ps1`。多套一层 pwsh 只会多一次
    // 运行时加载，并且让退出码多一层转述。
    r = await run(process.execPath, argv,
      { cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || DEFAULT_TIMEOUT })
  } finally {
    release()
  }

  const all = r.out + '\n' + r.err
  let runDir = extractRunDir(all)
  if (!runDir || !existsSync(runDir)) {
    const m = all.match(/^产物:\s*(.+)$/m)
    if (m && existsSync(m[1].trim())) runDir = m[1].trim()
  }
  if (!runDir || !existsSync(runDir)) {
    const name = (all.match(/设计\s*:\s*(\S+)/) || [])[1]
    runDir = name ? newestRunDir(root, name) : ''
  }

  // build-board 把每个阶段的 ok/detail 写进 build-report.json。
  // 读不到就必须说读不到 —— 用「阶段全绿」冒充它是本仓库反复踩的坑。
  const rep = runDir ? readJson(join(runDir, 'build-report.json')) : null
  const stages = (rep && Array.isArray(rep.stages)) ? rep.stages : null
  const failedStages = stages ? stages.filter((s) => !s.ok) : []
  const fc = (rep && rep.fabcheck) || null

  const notStarted = explainNotStarted(r, /* 这里用的不是 pwsh */ 'node')
  const stopNote = r.timedOut
    ? `构建超时（>${Math.round((opt.timeoutMs || DEFAULT_TIMEOUT) / 1000)}s），已杀整棵进程树`
    : (r.aborted ? '调用被取消，已杀整棵进程树' : '')

  return {
    // ok 的意思是「全部阶段都成功」。不看任何自述字段。
    ok: Boolean(stages && stages.length && failedStages.length === 0 && r.code === 0),
    exitCode: (r.timedOut || r.aborted) ? 2 : (typeof r.code === 'number' ? r.code : 2),
    at: now(),
    runDir: runDir || '',
    designName: (rep && rep.design) || '',
    stages: stages || null,
    stagesNote: stages ? '' : '读不到 build-report.json —— 阶段结果未知（未验证不等于通过）',
    failedStages: failedStages.map((s) => s.name),
    // fabcheck 的权威是**退出码**，不是 worst 字段。worst 只用来解释为什么最差。
    fabcheck: fc ? { readings: fc.readings, worst: fc.worst, note: fc.note } : null,
    // 是否真的做了安装孔与外壳：这两个目录/文件的存在是可观测的，不靠自述
    mountingHolesInjected: runDir ? existsSync(join(runDir, '_mounting-holes.json')) : false,
    enclosureBuilt: runDir ? existsSync(join(runDir, 'enclosure', 'proof.json')) : false,
    elapsedSec: (rep && rep.elapsedSec != null) ? rep.elapsedSec : null,
    queueMs,
    timedOut: Boolean(r.timedOut),
    aborted: Boolean(r.aborted),
    concurrency: buildLimiter.stats(),
    detail: [stopNote, notStarted || tail(all.trim(), 2000)].filter(Boolean).join('\n\n'),
    logPath: runDir ? join(runDir, '_run.json') : '',
    reportPath: runDir ? join(runDir, 'build-report.json') : '',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 3：静态评审（vendored kicad-happy；只读）
// ─────────────────────────────────────────────────────────────────────────────

/** review 信封的 schema 版本。改了字段语义就要升它 —— 调用方按它分支。 */
export const REVIEW_SCHEMA_VERSION = '1.0'

/**
 * `--stages` 解析：`"gerbers,pcb"` → `['gerbers','pcb']`。
 *
 * 返回 `null` = 没给（走默认 stage 集），返回 `[]` = 给了但内容为空（调用错误）。
 * 这两种情况**不能**合并成一个空数组：前者是「没点名」，后者是「点名了空集合」。
 *
 * @param {unknown} raw
 * @returns {string[]|null}
 */
function parseStages(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}

/** 构造 review 的 exit 2 信封：与成功信封同形（有 asOf、无 at）。
 *
 * 为什么不直接用 invocationError：它会带一个 wall-clock `at`。review 的**成功**信封
 * 只有 `asOf`（输入文件的时刻），因为要满足「同一输入两次 stdout 逐字节相同」；
 * 如果失败信封带 now()，同一类结果就会有两种时间字段，调用方得先判断类型再读时间。
 */
function reviewInvocationError(code, message, detail, nextAction) {
  const env = invocationError(code, message, detail, nextAction)
  delete env.at
  return env
}

/**
 * `review` 操作的实现（信封由本函数拼，stage 执行在 `core/kicad-runner.mjs`）。
 *
 * 退出码：0 所有执行的 stage 完成且没有 error 级发现（warning 允许）；
 *         1 有 error 级发现，或 `--strict` 下 warning>0，或有 stage 失败；
 *         2 环境/输入问题（缺 Python、目标目录不存在、显式点名的 stage 跑不起来）。
 *
 * @param {{dir?: string, stages?: string, strict?: boolean, online?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function review(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const envelope = (body) => ({ op: 'review', schemaVersion: REVIEW_SCHEMA_VERSION, ...body })
  const bad = (code, message, detail, nextAction, target) => envelope({
    ...reviewInvocationError(code, message, detail, nextAction),
    status: 'error',
    target: target || (typeof args.dir === 'string' ? args.dir : ''),
    asOf: null,
    summary: { stagesRequested: 0, stagesRun: 0, stagesSkipped: 0, stagesFailed: 0, findings: 0, errors: 0, warnings: 0, infos: 0 },
    findings: [], stages: {}, capability: {}, normalized: [], artifacts: [], notes: [],
  })

  if (!args || typeof args.dir !== 'string' || !args.dir.trim()) {
    return bad('BAD_ARGS', '必须给 dir（产物目录或含 KiCad 源文件的目录）', { arg: 'dir' },
      '传一个目录，例如：node cli/pcb.mjs review examples/d1')
  }
  const dir = resolve(root, args.dir)
  if (!existsSync(dir)) {
    return bad('MISSING_INPUT', `目录不存在：${dir}`, { dir, root },
      '先跑 pcb build <设计.json> 产出目录，或检查路径拼写（相对路径按仓库根解析）', args.dir)
  }
  if (!statSync(dir).isDirectory()) {
    return bad('NOT_A_DIR', `不是一个目录：${dir}`, { path: dir },
      'review 要的是目录（含 .kicad_sch / .kicad_pcb / Gerber zip 的那一层），不是单个文件', args.dir)
  }
  const stages = parseStages(args.stages)
  if (stages && stages.length === 0) {
    return bad('BAD_ARGS', '--stages 给了但解析出空列表', { arg: 'stages', raw: args.stages },
      '写逗号分隔的 stage 名，例如：--stages gerbers,pcb；或干脆不写走默认集', args.dir)
  }

  const result = await runReview(dir, {
    root,
    stages,
    strict: Boolean(args.strict),
    online: Boolean(args.online),
    signal: opt.signal,
    timeoutMs: opt.timeoutMs,
  })
  return envelope(result)
}

// ─────────────────────────────────────────────────────────────────────────────
// 布板质量代理量具（process exit code 由 `placeExitCode()` 决定，薄壳统一取值）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `place-audit` 的薄封装：只做「路径按仓库根解析 + seeds 字符串解析」这两件
 * 属于**外壳层**的事，其余全部在 `core/place-audit.mjs` 里。
 *
 * 为什么退出码由 `placeExitCode(env)` 统一算而不是在这里 `process.exit`：
 * core 层不退出，退出码是薄壳（CLI / MCP / 插件）的职责 —— 一处判定，
 * 三种外壳才不会各说各话。
 *
 * 这个量具**没有 exit 1**：它给读数，不判好坏（与 `census` 同口径）。
 * 「交叉 45 次」是多是少要拿它自己的打乱基线当分母看，不能由量具替你下结论。
 *
 * @param {{dir?: string, seeds?: string|number[], maxNets?: number}} args
 */
export async function placeAuditOp(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const rawDir = typeof args.dir === 'string' ? args.dir.trim() : ''
  const dir = rawDir ? resolve(root, rawDir) : rawDir

  // seeds：CLI 传字符串，MCP 可能传数组；两种都收。解析不出来就交给 core 用默认值，
  // 但**不静默丢掉用户的输入** —— 有非整数的项就原样转成 Number（NaN 会被 core 过滤）。
  let seeds
  if (typeof args.seeds === 'string' && args.seeds.trim()) {
    seeds = args.seeds.split(',').map((s) => Number(s.trim()))
  } else if (Array.isArray(args.seeds)) {
    seeds = args.seeds.map((s) => Number(s))
  }

  const env = await placeAudit({ dir, seeds, maxNets: args.maxNets })
  // 把「这不是判定」写进信封本身，而不是只写在文档里：读的人一定会先看 JSON。
  return {
    ...env,
    exitCode: placeExitCode(env),
    verdict: 'readings-only',
    note: env.ok === true
      ? '这是**读数**，不是判定：交叉数与它的打乱基线一起看才有意义；MST 用器件中心连，不是引脚到引脚。'
      : undefined,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 目录 → 能不能下单（唯一的可下单权威）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{dir: string, review?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function fabcheck(args, opt = {}) {
  const root = opt.root || ROOT
  // 旧字段（`orderable` / `raw` / `blockers`）保留：已有闸门和文档按旧形状读。
  const legacy = { orderable: false, dir: '', blockerCount: 0, warningCount: 0, blockers: '' }
  if (!args || typeof args.dir !== 'string' || !args.dir.trim()) {
    return {
      ...invocationError('BAD_ARGS', '必须给 dir（产物目录）', { arg: 'dir' },
        '传一个产物目录，例如：pcb fabcheck examples/d1'),
      ...legacy,
      raw: '必须给 dir（产物目录）',
    }
  }
  const dir = resolve(root, args.dir)
  if (!existsSync(dir)) {
    return {
      ...invocationError('MISSING_INPUT', `目录不存在：${dir}`, { dir, root },
        '先跑 pcb build <设计.json> 产出目录，或检查路径拼写（相对路径按仓库根解析）'),
      ...legacy,
      dir,
      raw: `目录不存在：${dir}`,
    }
  }
  if (!statSync(dir).isDirectory()) {
    // 传了一个文件：这不是「不可下单」，是「调用错了」。两者处置相反，所以是 2。
    return {
      ...invocationError('NOT_A_DIR', `不是一个目录：${dir}`, { path: dir },
        'fabcheck 要的是产物目录（含 _run.json 的那一层），不是单个文件'),
      ...legacy,
      dir,
      raw: `不是一个目录：${dir}`,
    }
  }
  const r = await run(nodeBin(), [join(root, 'scripts', 'fabcheck.js'), dir],
    { cwd: root, signal: opt.signal, timeoutMs: 2 * 60 * 1000 })

  let j = null
  try { j = JSON.parse(r.out) } catch { /* 退出码 2 时不保证是 JSON */ }
  const blockers = j && Array.isArray(j.blockers) ? j.blockers : []
  const warnings = j && Array.isArray(j.warnings) ? j.warnings : []
  const out = {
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
  // `--review` 只**附加**一份评审结果。fabcheck 的退出码仍只由它自己的判据决定：
  // review 跑不起来（缺 Python / 没有可评审产物）也绝不能把 0 改成 1、把 1 改成 0。
  // 这两件事回答的是不同问题 —— 「能不能下单」与「静态评审看到了什么」。
  if (args.review) out.review = await reviewForAttach(args.dir, { root, signal: opt.signal })
  return out
}

/**
 * 把 `fabcheck` 的阻断信息折成「一行一条 `. <code>: <原因>`」。
 *
 * ## 为什么必须有这个函数（2026-12-11 修掉的一个真 bug）
 *
 * 这两条路径里 `blockers` 字段的**形状不同**，而且都叫同一个名字：
 *
 * | 来源 | `blockers` 形状 | 数组在哪 |
 * |---|---|---|
 * | `scripts/fabcheck.js --json`（原始产物） | `[{id, level, msg, fix}, …]` | 就是 `blockers` |
 * | 本文件的 `fabcheck()` 信封（`:941`） | **字符串**（join 过的文本） | `blockerIds`（只有 id） |
 *
 * `boardVerdict` 曾经只写 `Array.isArray(j.blockers)`。它读的是**本文件的信封**，
 * 于是永远拿到空数组 ⇒ 6 条真阻断全丢，`reasons` 里只剩一句
 * 「退出码 1 但未给出阻断原因（本身就是一个缺陷）」。
 *
 * 这句是**假指控**：原因就在同一份 JSON 里，只是被读取端丢掉了。更糟的是它
 * 指控的是别人（fabcheck），而缺陷在自己的读取代码里 —— 这种错误方向最难查。
 *
 * ## 纪律
 *
 * 三种形状都收，但**绝不把 `blockerIds` 当原因**：它只有类型、没有内容。
 * 只有连类型都拿不到、且信封自报 `blockerCount > 0` 时，才允许说「没带出信息」。
 *
 * @param {any} j fabcheck 的 JSON（op 信封或 `scripts/fabcheck.js` 原始输出）
 * @returns {string[]} 每项一行，**不带** `[fabcheck]` 前缀（前缀由调用方加）
 */
export function fabcheckBlockerLines(j) {
  if (!j || typeof j !== 'object') return []
  const one = (b) => {
    if (typeof b === 'string') return b.trim()
    if (b && typeof b === 'object') {
      const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : '?'
      const msg = typeof b.msg === 'string' ? b.msg
        : (typeof b.message === 'string' ? b.message : '')
      return `${id}: ${msg}`.trim()
    }
    return ''
  }

  const raw = j.blockers
  let lines = []
  if (typeof raw === 'string') {
    // op 信封：已经是一行一条，原样保留（不要重新格式化，否则会把 msg 里的换行压掉）
    lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  } else if (Array.isArray(raw)) {
    // scripts/fabcheck.js 原始输出
    lines = raw.map(one).filter(Boolean)
  } else if (raw && typeof raw === 'object') {
    const l = one(raw)
    if (l) lines = [l]
  }
  if (lines.length) return lines.slice(0, 20)

  // 到这里：真正没有原因文本。先试着给到「有多少条、什么类型」，这仍然是有用的信息；
  // 拿不到类型才退到最后一句。
  const ids = Array.isArray(j.blockerIds)
    ? j.blockerIds.filter((x) => typeof x === 'string' && x.trim())
    : []
  const n = Number.isFinite(j.blockerCount) ? j.blockerCount
    : (j.summary && Number.isFinite(j.summary.blockers) ? j.summary.blockers : 0)
  if (n > 0 && ids.length) {
    return [`阻断 ${n} 条，但信封只带出了类型（${[...new Set(ids)].join(', ')}），没带出原因文本`]
  }
  if (n > 0) return [`退出码 ${j.exitCode ?? '?'} 且自报 ${n} 条阻断，却一条原因都没带出（本身就是一个缺陷）`]
  return []
}

/**
 * 给 `fabcheck --review` / `verify --review` 用：跑一次 review，**任何失败都折成数据**。
 *
 * 为什么不允许它抛：这两个操作的退出码/结论必须与不带 `--review` 时完全一致
 * （闸门第 ⑧ 条钉着）。评审是附加信息，不是它们的主判据。
 *
 * @param {string} dirArg 传给 review 的目录参数
 * @param {{root: string, signal?: AbortSignal}} opt
 */
async function reviewForAttach(dirArg, opt) {
  try {
    return await review({ dir: dirArg }, opt)
  } catch (e) {
    // 带 ok/exitCode 的数据形态，不是「空集合」：调用方仍然能看出这次评审没跑成。
    return {
      op: 'review',
      schemaVersion: REVIEW_SCHEMA_VERSION,
      ok: false,
      exitCode: 2,
      status: 'error',
      target: dirArg,
      asOf: null,
      summary: { stagesRequested: 0, stagesRun: 0, stagesSkipped: 0, stagesFailed: 0, findings: 0, errors: 0, warnings: 0, infos: 0 },
      findings: [], stages: {}, capability: {}, normalized: [], artifacts: [], notes: [],
      error: { code: 'MEASUREMENT_FAILED', message: String(e && e.message ? e.message : e) },
      nextAction: '这是 review 自己抛错，不是 fabcheck 的判据；带这条消息报 issue',
    }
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
  /*
   * 两个角色必须分开，别混成一个路径（混过一次，代价是 census 永远报 snapshot）：
   *
   *   measurePath  本次测量落点。新鲜度与读数都看它。量具默认写这里。
   *   evidencePath 入库证据（随仓库发布的冻结快照）。测量**不覆盖**它，
   *                它只在「为什么没测到」的解释里被引用。
   */
  const measurePath = join(root, 'out', 'fab-census.last.json')
  const evidencePath = join(root, 'out', '_probe', 'fab-census.json')
  const reportPath = measurePath

  // 失败也用同一个形状返回：`source: 'none'`。
  // 不这么做的后果是调用方得先判断「这个对象里到底有没有 source 字段」才能分支，
  // 而漏判就会把 undefined 当成一个正常取值（这个坑在 CI 上真踩到过）。
  //
  // 另外补 `error.code`：所有 exit 2 的分支都要能机器判「是哪一类没能测」，
  // 而不是让调用方去正则匹配中文散文（散文一改，调用方就静默失效）。
  const fail = (code, reason, raw) => ({
    ...invocationError(code, reason, { script, python: pythonBin() }),
    source: 'none', reason,
    dirs: 0, fabOk: 0, blocked: 0, parseErrors: 0, inFlight: 0,
    raw: raw ?? '', reportPath: '',
  })

  if (!existsSync(script)) {
    return fail('MISSING_INPUT', '找不到量具', `找不到量具：${script}\n（out/_probe/ 是随仓库发布的，若缺失说明克隆不完整）`)
  }

  // 记下跑之前的 mtime。跑完如果它没变，说明脚本**没有写出新结果**，
  // 那么读到的就是上一次（甚至是从仓库里带出来的）报告。
  // 不做这个判断，就会把一份旧数据盖上「现在」的时间戳 —— 那是最难发现的一类错。
  const mtimeBefore = fileMtime(reportPath)

  // 显式给 --out：不依赖量具默认值。默认值改了不该让读方静默失准 ——
  // 这正是上一轮踩的坑（改了量具默认落点，读方还盯着旧路径）。
  const argv = [script, '--quiet', '--out', 'out/fab-census.last.json']
  if (args.settle) argv.push('--settle', String(args.settle))
  const py = pythonBin()

  // 同上：普查也是「先排队再 spawn」。多份普查并发跑只会互相抢磁盘与 node 进程。
  // 默认上限 1（`PCB_AUTO_MAX_CENSUS` 可调）。
  const queueT0 = Date.now()
  let release
  try {
    release = await censusLimiter.acquire({ signal: opt.signal })
  } catch {
    return fail('ABORTED', '调用在等待普查并发名额时被取消 —— 没有拉起任何子进程（这是期望行为，不是失败）', '')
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
    // 量具自己退出非 0 也不是「结论为否」—— 它连结论都没给出来，所以同样是 2。
    exitCode: 2,
    at: now(),
    source: 'none',
    // 四类「没能测」各自的 code：超时 / 取消 / 缺依赖 / 量具自己崩了。
    // 处置不同（等一等 / 重来 / 装 python / 修量具），所以必须能机器区分。
    error: {
      code: r.timedOut ? 'TIMEOUT' : (r.aborted ? 'ABORTED' : (r.code === null ? 'ENV_MISSING' : 'MEASUREMENT_FAILED')),
      message: r.timedOut
        ? '量具超时（超过时限），已杀整棵进程树'
        : (r.aborted ? '调用被取消，已杀整棵进程树'
          : (r.code === null ? `量具没能启动（${py}）` : `量具退出码 ${r.code}`)),
      detail: { python: py, exitCode: r.code, timedOut: Boolean(r.timedOut), aborted: Boolean(r.aborted) },
    },
    ...(r.code === null
      ? { nextAction: '装 Python 3，或用 PCB_AUTO_PYTHON 指向 python 可执行文件；census 需要它' }
      : {}),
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
      corpusNote: '本机 out/ 没有产物目录，所以这次没有可测的样本。'
        // 措辞必须准确：测量路径（out/fab-census.last.json）是 gitignore 的**本地**文件，
        // 不可能是「随仓库发布的快照」—— 它只可能是这台机器上一份测量。
        // 说成「随仓库发布」会让读者以为那是作者的机器，而它其实是这里一小时前的自己。
        + `磁盘上那份上一次测量（${reportDirs} 个目录，测于 ${j.measured_at || '未知时刻'}）`
        + '不是这次的，也不是你的 —— 先跑出产物再来。'
        // 措辞必须精确：现在不是「量具拒绝销毁证据」那种机制，而是
        // 「测量与证据本来就写在不同路径」。说错了会让人以为量具在自我审查。
        + `测量写在 ${'out/fab-census.last.json'}，入库证据 ${'out/_probe/fab-census.json'} 未被触碰。`,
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

  // 本机有语料，但**本次测量**没写出来 —— 那么读到的可能是更早的一份测量，
  // 甚至是从仓库带出来的证据。headline 只能标 snapshot。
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
      sourceNote: '量具没有写出新的测量（out/fab-census.last.json 未更新），这份数据来自已有文件，可能是更早的一次测量。要一次真实测量，请在有产物目录的仓库里跑。',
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
 * @param {{skipCensus?: boolean, review?: boolean}} args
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
  const notStarted = explainNotStarted(r, PWSH_WHAT)
  const out = {
    ok: r.code === 0,
    exitCode: typeof r.code === 'number' ? r.code : 2,
    at: now(),
    verdict: (/VERDICT=(\w+)/.exec(all) || [])[1] || 'UNKNOWN',
    pass: line ? Number(line[1]) : 0,
    info: line ? Number(line[2]) : 0,
    warn: line ? Number(line[3]) : 0,
    fail: line ? Number(line[4]) : 0,
    // 【字段改名，2026-12-05】原来叫 `error`（判据自己崩了的条数），
    // 现在 `error` 这个键被 exit 2 的结构化信封占用了 —— 同一个键不能既是数字又是对象。
    // 语义没变：ERROR 行 = 判据执行时自己抛错。
    errorCount: line ? Number(line[5]) : 0,
    // 「没能测量」单独一个数。少了它，`fail: 0` 会被读成「全都过了」——
    // 而在一个还没有产物的克隆里，真相是「一条判据都没跑成」。
    nosample: (all.match(/NOSAMPLE\s+(\d+)/) || [])[1] ? Number((all.match(/NOSAMPLE\s+(\d+)/) || [])[1]) : 0,
    failures: (all.match(/\[(?:FAIL|ERROR)\][^\n]*/g) || []).slice(0, 12).join('\n'),
    // 连 pwsh 都没起来 = ENV_MISSING，退出码 2（没能测）。**不是** 1（判据没过）。
    ...(notStarted
      ? {
        error: { code: 'ENV_MISSING', message: notStarted, detail: { bin: pwshBin() } },
        nextAction: '装 PowerShell 7（winget install Microsoft.PowerShell），或用 PCB_AUTO_PWSH 指向 pwsh.exe',
      }
      : {}),
    // 同 build：`spawn pwsh ENOENT` 是事实，不是说明书。
    raw: line ? '' : (notStarted || tail(all.trim(), 1500)),
  }
  // `--review` 是附加信息：评审的是**仓库根**（verify 判据的语料范围），
  // 退出码仍只由 verify-delivery.ps1 决定。没有可评审产物时 review.status='error'，
  // 这是数据，不是 verify 的失败 —— 见 REVIEW.md。
  if (args.review) out.review = await reviewForAttach('.', { root, signal: opt.signal })
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作 6：环境自检（只读）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 只读自检：这台机器现在能不能跑 pcb-auto。
 *
 * 复用 `scripts/preflight.mjs`（10 项检查的**唯一实现**）。不要在这里再写一份检查清单 ——
 * 两份清单一定会漂，而漂开的表现是「doctor 说没装、但流水线跑得好好的」（最坏的假警）。
 *
 * 退出码沿用 preflight 的三态：
 *   0 = 全部就绪 / 1 = 有阻塞项（结论为否）/ 2 = 自检器自己没能运行。
 * 注意 `2` 与 `1` 的处置**相反**：1 是「这台机器有结论（不能跑）」，
 * 2 是「没能测」—— 不能把两者混成一类。
 *
 * @param {{}} [args] 目前没有参数（保留位置，方便以后加 `--json` 之外的开关）
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
/**
 * 用 EDA 现场解析任意 LCSC 料号的引脚表，写入 `designs/_catalog.auto.json` 叠加层。
 *
 * 为什么需要它：`pin-derive.js` 只对两脚无源件与排针有确定性答案（脚数由物理决定）。
 * **IC 的引脚映射不能猜** —— 猜错会让一块真正接错引脚的板子通过检查。
 * 所以 IC 必须问 EDA：`eda.lib_Device.getByLcscIds()`。
 *
 * 这条 op 曾经**不存在**，而我在 `design-lint.js` / `audit-design.js` 的错误信息里
 * 让人去跑它 —— 读者照着做会拿到 `UNKNOWN_OP`。这比不给提示更糟
 * （本仓库记过「指向错的东西是最难查的错误」）。现在补上真实现，
 * 并由 `test/remediation-command-gate.mjs` 保证以后印出来的命令都真的存在。
 *
 * 写叠加层而不是 `_catalog.json` 的理由见 `audit-design.js` 顶部注释：
 * 后者是**人工核实的事实源**，多一个写者就会把核过的与推出来的混成一堆。
 *
 * 退出码三态：
 *   0 全部解析成功并写入
 *   1 **结论为否**：某些料号在立创库里查不到（真实结论，不是环境问题）
 *   2 没能测：没有 EDA / 没有会话 / invoke 失败 / 输出不是 JSON
 *
 * @param {{lcsc?: string|string[], dryRun?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function resolveParts(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const raw = args.lcsc === undefined ? args.parts : args.lcsc
  const ids = (Array.isArray(raw) ? raw : [raw])
    .map((x) => String(x == null ? '' : x).trim().toUpperCase())
    .filter(Boolean)

  if (!ids.length) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: '必须给 lcsc（一个或多个立创料号，例如 C14663）',
      resolved: [],
      missing: [],
    }
  }

  // 料号格式先在本地卡住：送进 EDA 再失败会浪费一次 invoke，且错误信息更远。
  const badFormat = ids.filter((x) => !/^C\d{3,}$/.test(x))
  if (badFormat.length) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `料号格式不对（应为 C 开头的立创编号）：${badFormat.join(', ')}`,
      resolved: [],
      missing: [],
      badFormat,
    }
  }

  const script = join(root, 'scripts', 'resolve-parts.js')
  if (!existsSync(script)) {
    return { ok: false, exitCode: 2, at: now(), detail: `找不到 ${script}`, resolved: [], missing: [] }
  }

  /*
   * 走 `scripts/run.ps1`：它**默认持有 EDA 锁**（可重入，见 docs/EDA-LOCK-AUDIT.md）。
   * 不要绕过它直接 `lceda-pro invoke` —— 那会成为又一个无锁入口。
   * 也不要传 -NoLock：我们不是「已在锁内的祖先」，本 op 就是入口。
   */
  let r
  try {
    r = await run(pwshBin(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(root, 'scripts', 'run.ps1'),
      '-Script', script,
      '-Json', JSON.stringify({ ids }),
      '-TimeoutSec', '180'],
    { cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || 5 * 60 * 1000 })
  } catch (e) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `调用 EDA 失败（这是环境问题，不是「料号不存在」）：${e && e.message}`,
      resolved: [],
      missing: [],
    }
  }

  const out = String(r.out || '').replace(/^\uFEFF/, '').trim()
  let parsed
  try {
    parsed = JSON.parse(out)
  } catch (e) {
    // 输出不是 JSON ⇒ 没量成。**不能**当成「全部解析失败」→ 退 1，那会把环境问题
    // 报成「这些料号都不存在」，读者会去改料号。
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `EDA 输出不是 JSON（没量成）：${out.slice(0, 200) || '(空)'}`,
      stderr: String(r.err || '').slice(0, 400),
      resolved: [],
      missing: [],
    }
  }

  const value = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.value) ? parsed.value : null)
  if (!value) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `EDA 返回结构不认识（没量成）：${JSON.stringify(parsed).slice(0, 200)}`,
      resolved: [],
      missing: [],
    }
  }

  // 明确算出「输入 - 输出」= 查不到的料号。绝不静默少给。
  const gotSet = new Set(value.map((v) => String(v.lcsc || '').toUpperCase()))
  const missing = ids.filter((x) => !gotSet.has(x))
  const noPins = value.filter((v) => !v.pins || !Object.keys(v.pins).length).map((v) => v.lcsc)

  if (args.dryRun) {
    return {
      ok: missing.length === 0 && noPins.length === 0,
      exitCode: (missing.length || noPins.length) ? 1 : 0,
      at: now(),
      dryRun: true,
      detail: `预演：解析到 ${value.length} 个，查不到 ${missing.length} 个，无引脚表 ${noPins.length} 个（未写盘）`,
      resolved: value.map((v) => ({ lcsc: v.lcsc, pins: Object.keys(v.pins || {}).length, klass: v.klass })),
      missing,
      noPins,
    }
  }

  /*
   * 合并进叠加层。原子写：先写 tmp 再 rename（同盘 rename 原子），
   * 避免读者读到半个文件 —— 叠加层被 lint / audit 同时读。
   */
  const autoPath = join(root, 'designs', '_catalog.auto.json')
  let doc = { version: 1, _note: '', parts: [] }
  if (existsSync(autoPath)) {
    try {
      const prev = JSON.parse(readFileSync(autoPath, 'utf8').replace(/^\uFEFF/, ''))
      if (prev && Array.isArray(prev.parts)) doc = prev
      else {
        return { ok: false, exitCode: 2, at: now(), detail: `${autoPath} 结构不认识（parts 不是数组）—— 没敢覆盖`, resolved: [], missing: [] }
      }
    } catch (e) {
      return { ok: false, exitCode: 2, at: now(), detail: `${autoPath} 不是合法 JSON（${e && e.message}）—— 没敢覆盖`, resolved: [], missing: [] }
    }
  }

  doc.version = doc.version || 1
  doc._note = doc._note || 'EDA 现场解析的引脚表叠加层（由 `node cli/pcb.mjs resolve-parts` 生成）。'
    + '与 designs/_catalog.json 合并使用，同名料号本文件**覆盖**基表。'
    + '本文件可整份删除（删掉后退化成「未验证」，不会静默通过）。'
  doc.resolved_at = new Date().toISOString()
  const byLcscAuto = new Map((doc.parts || []).map((p) => [String(p.lcsc).toUpperCase(), p]))
  for (const v of value) {
    if (!v.pins || !Object.keys(v.pins).length) continue;   // 无引脚表的不写进去（写空表等于伪造已验证）
    byLcscAuto.set(String(v.lcsc).toUpperCase(), {
      lcsc: v.lcsc,
      role: v.desc || v.name || '',
      name: v.name || '',
      klass: v.klass || '',
      footprint: v.footprint || '',
      mfrPart: v.mfrPart || '',
      pins: v.pins,
      _source: 'eda-resolve',
    })
  }
  doc.parts = [...byLcscAuto.values()]

  const tmp = `${autoPath}.tmp.${process.pid}`
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    renameSync(tmp, autoPath)
  } catch (e) {
    try { unlinkSync(tmp) } catch { /* 尽力清理 */ }
    return { ok: false, exitCode: 2, at: now(), detail: `写叠加层失败：${e && e.message}`, resolved: [], missing: [] }
  }

  const allGood = missing.length === 0 && noPins.length === 0
  return {
    ok: allGood,
    // 查不到 = 结论为否（1）；全部拿到 = 0。**不**用 2 表示「有些没查到」。
    exitCode: allGood ? 0 : 1,
    at: now(),
    catalog: autoPath,
    total: doc.parts.length,
    detail: allGood
      ? `已解析并写入 ${value.length} 个料号的引脚表（叠加层现有 ${doc.parts.length} 个）`
      : `解析到 ${value.length} 个，但 ${missing.length} 个查不到、${noPins.length} 个无引脚表 —— 这些器件仍无法校验引脚`,
    resolved: value.map((v) => ({ lcsc: v.lcsc, pins: Object.keys(v.pins || {}).length, klass: v.klass })),
    missing,
    noPins,
  }
}

/**
 * 构建前校验一份设计 JSON。
 *
 * 为什么它是一个独立操作而不是 build 的内部步骤：用户（或 AI）在写设计时
 * 需要**反复**跑这个检查（毫秒级），而 build 要 2–20 分钟且要占 EDA。
 * 把检查暴露成独立操作，才有「写完立刻验」的循环。
 *
 * 退出码三态：0 可构建 / 1 发现问题 / 2 没能测。
 * `--allow-unverified` 把「引脚表未知」降级为警告 —— 它**不改变** fabcheck 的结论，
 * 也不代表电路正确。
 *
 * @param {{design: string, allowUnverified?: boolean}} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function designLint(args = {}, opt = {}) {
  const root = opt.root || ROOT
  if (!args || typeof args.design !== 'string' || !args.design.trim()) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: '必须给 design（设计 JSON 路径）',
      design: '',
    }
  }
  const p = resolve(root, args.design)
  if (!existsSync(p)) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `设计文件不存在：${p}`,
      design: p,
    }
  }

  let mod
  try {
    mod = createRequire(import.meta.url)(join(root, 'scripts', 'design-lint.js'))
  } catch (e) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `未能加载 scripts/design-lint.js（这是环境问题，不是「设计没问题」）：${e && e.message}`,
      design: p,
    }
  }

  let doc
  try {
    doc = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: `设计文件不是合法 JSON：${e && e.message}`,
      design: p,
    }
  }

  const r = mod.lintDesign(doc)
  const allow = Boolean(args.allowUnverified)
  const blockedByFails = r.fails.length > 0
  const blockedByUnverified = r.unverified.length > 0 && !allow
  const ok = !blockedByFails && !blockedByUnverified

  return {
    ok,
    // 1 = 发现问题（这是结论）；0 = 可构建。2 只留给「没能测」，这里已经排除了。
    exitCode: ok ? 0 : 1,
    at: now(),
    design: p,
    components: Array.isArray(doc.components) ? doc.components.length : null,
    connections: Array.isArray(doc.connections) ? doc.connections.length : null,
    fails: r.fails,
    unverified: r.unverified,
    notes: r.notes,
    allowUnverified: allow,
    detail: ok
      ? `可构建（${r.notes.length} 条提示）`
      : (blockedByFails
        ? `${r.fails.length} 个结构/引用问题 —— 构建会在 2–20 分钟后才失败，先改这里`
        : `${r.unverified.length} 项引脚未能验证 —— 用 --allow-unverified 可强行构建（不改变 fabcheck 结论）`),
  }
}

/**
 * 板级放行结论：把一块板的所有证据汇总成一个**可审计的**裁定，并可选写出证据包。
 *
 * ── 它回答的问题和 fabcheck 不同 ──────────────────────────────────
 *
 *   · `fabcheck` 回答「这批制造文件能不能直接下单」——那是**唯一权威**。
 *   · 本 op 回答「关于这块板，我们到底敢声称什么」——它把 fabcheck 的结论当作
 *     **必须满足的下界**吃进来，**只能降级、永不升级**（见 board-verdict.mjs）。
 *
 * 所以两者不是竞争关系。本 op 存在的价值是让「我们没做过电气仿真 / 降额 / 爬电」
 * 这件事在结论上**不可见地消失**变得不可能 —— 那些层进 notRun ⇒ 最高只能 CONDITIONAL。
 *
 * ── 证据来源 ──────────────────────────────────────────────────────
 *
 *   fabcheck 退出码（必需）、run 目录里的 _run.json / _gates.independent.json、
 *   变异击杀率（测试闸门自身自证，见 test/mutation-kill-gate.mjs）、
 *   环境前置（doctor）。
 *
 * @param {{board?: string, pack?: string, inputs?: string[]}} args
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function boardVerdict(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const board = args && args.board ? String(args.board) : ''
  if (!board) {
    return {
      ok: false,
      exitCode: 2,
      at: now(),
      detail: '必须给 board（一块板的产物目录，例如 out/AI_xxx-20261206-122419）',
    }
  }
  const dir = resolve(root, board)
  if (!existsSync(dir)) {
    return { ok: false, exitCode: 2, at: now(), detail: `目录不存在：${dir}` }
  }

  const { arbitrate, VERDICT } = await import('./board-verdict.mjs')
  const { requiredNotRun, optionalNotRun } = await import('./board-layers.mjs')

  const blockers = []
  const envErrors = []
  const layerErrors = []
  const conditionals = []
  const inputs = []

  // ── ① fabcheck：唯一权威的可下单性，作为下界 ─────────────────
  let fabOrderable = false
  try {
    const r = await run(nodeBin(), [join(root, 'cli', 'pcb.mjs'), 'fabcheck', dir], {
      cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || 600000,
    })
    const txt = String(r.out || '').replace(/^\uFEFF/, '').trim()
    let j = null
    try { j = JSON.parse(txt) } catch { /* 下面按失败闭合处理 */ }
    if (!j) {
      // fabcheck 输出不是 JSON ⇒ 这是「没量成」，不是「不可下单」
      layerErrors.push(`fabcheck 输出不是 JSON（没量成）：${txt.slice(0, 160) || '(空)'}`)
    } else {
      fabOrderable = j.orderable === true && j.exitCode === 0
      if (!fabOrderable) {
        /*
         * 用 `fabcheckBlockerLines` 而不是直接 `Array.isArray(j.blockers)`：
         * 这里读的是 `cli/pcb.mjs fabcheck` 的**信封**，它的 `blockers` 是字符串
         * （数组叫 `blockerIds`）。只认数组的话，6 条真阻断会全丢，只剩一句假指控
         * 「未给出阻断原因」。详见该函数的文档注释。
         */
        const list = fabcheckBlockerLines(j)
        for (const b of list) blockers.push(`[fabcheck] ${b}`)
        if (!list.length) blockers.push(`[fabcheck] 退出码 ${j.exitCode} 但未给出阻断原因（本身就是一个缺陷）`)
        conditionals.push(`[fabcheck] 警告 ${j.warningCount ?? '?'} 条`)
      }
    }
  } catch (e) {
    envErrors.push(`跑不动 fabcheck（环境问题）：${(e && e.message) || e}`)
  }

  // ── ② run 目录里的证据（只读，不改）─────────────────────────
  const runJson = join(dir, '_run.json')
  if (existsSync(runJson)) {
    inputs.push({ path: runJson })
    try {
      const j = JSON.parse(readFileSync(runJson, 'utf8').replace(/^\uFEFF/, ''))
      /*
       * **不要把 _run.json.ok 当成可下单性**（AGENTS.md §三条不许）。
       * 它只回答「流水线自己跑完了没有」。这里仅作为「有没有跑完」的记录进灰区。
       */
      conditionals.push(`[_run.json] 流水线自述 ok=${j.ok}（回答的是「跑完了吗」，不是「能下单吗」）`)
      if (j.gates && typeof j.gates === 'object') {
        const keys = Object.keys(j.gates)
        if (keys.length) conditionals.push(`[_run.json] 流水线自报 ${keys.length} 组闸门结果（未独立复核）`)
      }
    } catch (e) {
      layerErrors.push(`_run.json 读不了：${(e && e.message) || e}`)
    }
  } else {
    conditionals.push('没有 _run.json —— 这个目录可能不是一次完整流水线的产物')
  }

  // ── ③ 变异击杀率：检查器有没有能力发现问题 ──────────────────
  /*
   * 这是 BoardProof L6 的思路在 pcb-auto 的落点：**先证明检查器会抓**，再说它通过了。
   * 没有这个数，一个对所有输入都返回 PASS 的检查器与一个真的检查器无法区分。
   *
   * 注意区分两种自证：
   *   · 这里拿到的是 `test/mutation-kill-gate.mjs` 对 **design-lint** 的击杀率
   *   · 它是**闸门自身**的敏感度，不是「这块板的检查」的敏感度
   * 板级的变异自证（L6）仍未实现 ⇒ 在 board-layers.mjs 里如实记为 required=false→true？
   * 现在按 required:true 计（未实现 ⇒ 进 notRun），因为把闸门自证当成板级自证是偷换。
   */
  let killRate = null
  try {
    const r = await run(nodeBin(), [join(root, 'test', 'mutation-kill-gate.mjs')], {
      cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || 300000,
    })
    const txt = String(r.out || '') + String(r.err || '')
    const m = /击杀率\s+(\d+)\/(\d+)/.exec(txt)
    if (m) killRate = Number(m[1]) / Number(m[2])
    inputs.push({ path: join(root, 'test', 'mutation-kill-gate.mjs') })
  } catch {
    // 杀手闸门自己跑不起来：killRate 保持 null ⇒ 按「自证未产出」处理（不许当通过）
    layerErrors.push('变异击杀闸门未能运行 —— 检查器敏感度未知，按自证未达标记')
  }

  /*
   * ③-b **仲裁器自身**的变异击杀率（test/board-verdict-mutation-gate.mjs）。
   *
   * 上面那个数证明的是 design-lint 会不会抓缺陷；它一个字都没说「仲裁器自己
   * 的判据敏感吗」。删掉 `|| notRun.length` 那种改动，design-lint 的击杀率纹丝不动。
   *
   * 两处自证**取 min**：板级结论只能被更严的证据降级，绝不能被两次自证里
   * 更好的那个抬上去 —— 否则「多跑一道自证」会变成升级手段，那正是本模块
   * 存在的理由的反面。
   *
   * 任一方没产出 ⇒ 整体 null（按自证未产出处理），**不是**用另一方顶上：
   * 拿一个能跑的数字去替代一个跑不动的数字，就是把「没量到」说成「量到了」。
   */
  let arbKillRate = null
  try {
    const r = await run(nodeBin(), [join(root, 'test', 'board-verdict-mutation-gate.mjs')], {
      cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || 300000,
    })
    const txt = String(r.out || '') + String(r.err || '')
    const m = /击杀率\s+(\d+)\/(\d+)/.exec(txt)
    if (m) arbKillRate = Number(m[1]) / Number(m[2])
    inputs.push({ path: join(root, 'test', 'board-verdict-mutation-gate.mjs') })
  } catch {
    layerErrors.push('仲裁器变异击杀闸门未能运行 —— 仲裁器敏感度未知，按自证未达标记')
  }
  if (arbKillRate === null || killRate === null) killRate = null
  else killRate = Math.min(killRate, arbKillRate)

  conditionals.push(
    `[自证范围] 击杀率 ${killRate === null ? '未产出' : killRate.toFixed(3)} 取「design-lint 闸门」与「仲裁器源码变异」两处自证的**较小值**；`
    + '两者都不是「这块板的检查」的敏感度，板级变异自证（L6）尚未实现。',
  )

  // ── ④ 必需但未实现 / 非必需未执行 ───────────────────────────
  const notRun = [...requiredNotRun(), ...optionalNotRun()]

  // ── ⑤ 裁定 ─────────────────────────────────────────────────
  const decision = arbitrate({
    envErrors,
    // 要求自证：击杀率必须真的产出且过线。这是「先证明会抓」的顺序。
    minKillRate: 0.9,
    killRate,
    blockers,
    ecoItems: [],
    conditionals,
    notRun,
    fabcheckOrderable: fabOrderable,
    layerErrors,
  })

  const evidence = {
    board: dir,
    fabcheckOrderable: fabOrderable,
    killRate,
    counts: {
      blockers: blockers.length,
      envErrors: envErrors.length,
      layerErrors: layerErrors.length,
      conditionals: conditionals.length,
      notRun: notRun.length,
    },
    layers: (await import('./board-layers.mjs')).LAYERS.map((l) => ({
      id: l.id, implemented: l.implemented, required: l.required,
    })),
  }

  const out = {
    ok: decision.verdict === VERDICT.VERIFIED || decision.verdict === VERDICT.CONDITIONAL,
    // 退出码语义（与全仓库一致的三态）：
    //   0 = 结论是「无硬伤」（CONDITIONAL / VERIFIED）
    //   1 = 结论为否（BLOCKED / HOLD_FOR_HUMAN_ECO / UNVERIFIED_CHECKER）
    //   2 = 没能测（ENV_NOT_READY）
    exitCode: decision.verdict === VERDICT.ENV_NOT_READY ? 2
      : (decision.verdict === VERDICT.BLOCKED
        || decision.verdict === VERDICT.HOLD_FOR_HUMAN_ECO
        || decision.verdict === VERDICT.UNVERIFIED_CHECKER) ? 1 : 0,
    at: now(),
    board: dir,
    verdict: decision.verdict,
    explanation: decision.explanation,
    reasons: decision.reasons,
    humanEco: decision.humanEco,
    conditionals: decision.conditionals,
    notRun: decision.notRun,
    evidence,
  }

  // ── ⑥ 证据包（可选）─────────────────────────────────────────
  if (args.pack) {
    const { writeEvidencePack } = await import('./evidence-pack.mjs')
    const packDir = resolve(root, String(args.pack))
    const packInputs = inputs.slice()
    // 设计快照也进清单（如果流水线留下了）
    const snap = join(dir, '_design.snapshot.json')
    if (existsSync(snap)) packInputs.push({ path: snap })
    const w = writeEvidencePack({ dir: packDir, decision, evidence, inputs: packInputs, now: new Date() })
    out.pack = w
    /*
     * 证据包写失败 ⇒ 结论不能当成已交付。退 2（没完成），
     * 因为读者拿到的是一个「结论算了但没固化」的半成品状态。
     */
    if (!w.ok) {
      out.ok = false
      out.exitCode = 2
      out.detail = `裁定已算出，但证据包没写成：${w.error}`
    }
  }

  return out
}

/**
 * 只读自检：这台机器现在能不能跑 pcb-auto。
 * @param {Record<string, unknown>} args
 * @param {{signal?: AbortSignal, root?: string}} [opt]
 */
export async function doctor(args = {}, opt = {}) {
  const root = opt.root || ROOT
  const script = join(root, 'scripts', 'preflight.mjs')
  const runHint = `node ${script}`
  if (!existsSync(script)) {
    return {
      ...invocationError('MISSING_INPUT', `找不到自检脚本：${script}`, { path: script, root },
        '确认仓库完整（scripts/preflight.mjs 随仓库发布）；换机部署时别只拷 core/'),
      checks: [], blockerCount: 0, warnCount: 0, okCount: 0, blockers: '', warns: '',
      raw: `找不到自检脚本：${script}`,
    }
  }

  const r = await run(nodeBin(), [script, '--json'],
    { cwd: root, signal: opt.signal, timeoutMs: opt.timeoutMs || 5 * 60 * 1000 })

  // 1) 根本没起来（PCB_AUTO_NODE 指错了 / Node 被换掉）⇒ ENV_MISSING，exit 2。
  if (r.code === null) {
    const msg = explainNotStarted(r, NODE_WHAT) || `自检脚本没能启动（${nodeBin()}）`
    return {
      ...invocationError('ENV_MISSING', msg, { bin: nodeBin() },
        '装 Node.js >= 18.17，或用 PCB_AUTO_NODE 指向 node 可执行文件'),
      checks: [], blockerCount: 0, warnCount: 0, okCount: 0, blockers: '', warns: '',
      raw: tail((r.out + r.err).trim(), 1200),
    }
  }

  // 2) 退出了但输出不是 JSON ⇒ 自检器坏了。归 2（没能测），**绝不**猜结论。
  let j = null
  try { j = JSON.parse(String(r.out).trim().split(/\r?\n/).pop() || '') } catch { /* 落到下面 */ }
  if (!j || !Array.isArray(j.checks)) {
    return {
      ...invocationError('MEASUREMENT_FAILED', '自检脚本没有输出合法 JSON —— 无法判定这台机器是否就绪',
        { exitCode: r.code, stdout: String(r.out).slice(0, 300) },
        `直接跑一次看原始输出：${runHint}`),
      checks: [], blockerCount: 0, warnCount: 0, okCount: 0, blockers: '', warns: '',
      raw: tail((r.out + r.err).trim(), 1500),
    }
  }

  const blockers = j.checks.filter((c) => c && c.status === 'blocker').map((c) => c.message)
  const warns = j.checks.filter((c) => c && c.status === 'warn').map((c) => c.message)
  const oks = j.checks.filter((c) => c && c.status === 'ok').map((c) => c.message)
  const exitCode = typeof r.code === 'number' ? r.code : 2
  // review 通道的**信息行**（不是阻塞项）：Python 版本、vendored 树是否完整、哪些 stage 可用。
  // 它只影响 `review`，不影响 build / fabcheck / verify —— 所以绝不能进 blockers/warns，
  // 否则一台「主线全能跑、只是没装 ngspice」的机器会被 doctor 判成不可用。
  let reviewInfo = null
  try {
    reviewInfo = await probeReview({ signal: opt.signal })
  } catch (e) {
    reviewInfo = { error: String(e && e.message ? e.message : e) }
  }
  return {
    ok: exitCode === 0,
    exitCode,
    at: now(),
    checks: j.checks,
    blockerCount: blockers.length,
    warnCount: warns.length,
    okCount: oks.length,
    blockers: blockers.join('\n'),
    warns: warns.join('\n'),
    review: reviewInfo,
    // 「有阻塞项」是有结论的「否」（1），不是调用错误（2）。这两者处置相反。
    ...(exitCode === 1
      ? {
        reason: `有 ${blockers.length} 个阻塞项：${blockers.map((b) => b.split('\n')[0]).join('；')}`,
        nextAction: '按上面每个阻塞项给出的那条命令修；修完重跑 pcb doctor',
      }
      : {}),
    raw: exitCode === 2 ? tail((r.out + r.err).trim(), 1500) : '',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 调用错误（exit 2）的结构化信封
// ─────────────────────────────────────────────────────────────────────────────

/** Node 解释器缺失时的说明（doctor / 任何用 nodeBin() 拉子进程的操作共用）。 */
const NODE_WHAT = {
  bin: 'node',
  needs: '需要 Node.js >= 18.17（package.json 的 engines 就是这么写的）',
  envVar: 'PCB_AUTO_NODE',
}

/**
 * exit 2 的稳定错误码。**只增不改**：调用方按 `code` 分支，
 * 改一个值、或把 `ENV_MISSING` 并进 `BAD_ARGS`，就是破坏契约。
 *
 * 为什么必须能机器判：exit 1 与 exit 2 的处置**相反** ——
 *   1 = 有结论且结论是「否」（板子/设计有问题）→ 去修板子；
 *   2 = 没能测（缺依赖 / 参数错 / 路径不对）→ 去修环境或调用。
 * 把 2 记成 1 会让读者得出正好相反的结论，所以这两个状态不能靠散文区分。
 */
export const ERROR_CODES = Object.freeze({
  BAD_ARGS: '参数缺失或不合法',
  UNKNOWN_OP: '没有这个操作',
  MISSING_INPUT: '必需的输入文件不存在',
  ENV_MISSING: '本机缺少运行时依赖（Node / pwsh / Python / EDA）',
  NOT_A_DIR: '给的不是一个目录',
  // 下面三个是「exit 2 但原因不是参数」的细分：超时 / 取消 / 量具自己崩了。
  // 处置各不相同（等一等 / 重来 / 修量具），所以不能合并成一个。
  TIMEOUT: '操作超时，已杀整棵进程树',
  ABORTED: '调用被取消，已杀整棵进程树',
  MEASUREMENT_FAILED: '量具自己退出了非 0 或输出不可解析',
})

/**
 * 构造 exit 2 的结构化信封。
 *
 * 形状固定为 `{ ok:false, exitCode:2, at, error:{code,message,detail}, nextAction? }`。
 * `nextAction` 是一句**能照做**的话（装什么、改哪个参数），不是「请重试」。
 *
 * @param {keyof typeof ERROR_CODES} code 稳定枚举，调用方按它分支
 * @param {string} message 一句话事实
 * @param {Record<string, unknown>} [detail] 机器可判的细节（路径 / 参数名 / 退出码）
 * @param {string} [nextAction] 一句话可执行的下一步
 * @returns {{ok: false, exitCode: 2, at: string, error: {code: string, message: string, detail: Record<string, unknown>}, nextAction?: string}}
 */
export function invocationError(code, message, detail = {}, nextAction = '') {
  if (!Object.prototype.hasOwnProperty.call(ERROR_CODES, code)) {
    throw new Error(`未登记的 error code：${code}（可用：${Object.keys(ERROR_CODES).join(', ')}）`)
  }
  const env = {
    ok: false,
    exitCode: 2,
    at: now(),
    error: { code, message, detail },
  }
  // 空字符串不写：`nextAction: ''` 会被读成「有建议但内容是空」，和「没有」不是一回事。
  if (nextAction) env.nextAction = nextAction
  return env
}

/** JSON Schema 允许的具名类型。`null` 不在内：core 的声明表里没有可空参数。 */
const JSON_SCHEMA_TYPES = Object.freeze(['string', 'number', 'integer', 'boolean', 'array', 'object'])
const JSON_SCHEMA_TYPE_SET = new Set(JSON_SCHEMA_TYPES)

/**
 * `'X[]'` 糖里 X 允许的取值：只允许**标量**元素。
 * 元素还是数组时必须换一种写法 —— 于是 `'string[][]'` 在这里被拒，
 * 而不是生成一个嵌套 array、让 `items.type` 又变成非法字符串。
 */
const ARRAY_ITEM_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object'])

/** 声明值的可读形式：字符串带引号；`undefined` 不能被打印成空串。 */
function declText(t) {
  if (typeof t === 'string') return `'${t}'`
  if (t === undefined) return 'undefined'
  try { return JSON.stringify(t) ?? String(t) } catch { return String(t) }
}

const ALLOWED_DECL_TEXT = `可用：${JSON_SCHEMA_TYPES.join(' / ')}，或 'X[]' 形式的数组`

/** 非法声明抛的错：**必须**点名参数名 + 拿到的声明 + 允许清单，读者才能直接照做。 */
function badDecl(name, got, hint) {
  return new Error(`pcb-auto: 参数 ${name} 的类型声明 ${declText(got)} 不是合法 JSON Schema 类型（${ALLOWED_DECL_TEXT}）`
    + (hint ? `。${hint}` : ''))
}

/**
 * 裸 `'array'` 声明：`array` 本身是合法类型，但**缺元素类型** ⇒ 写不出合法的 `items`。
 * 猜一个元素类型（比如 string）会让 schema「合法但语义错」，而且没有任何闸门会红 ——
 * 所以拒绝，并给出能直接照做的写法。
 */
function bareArrayDecl(name) {
  return new Error(`pcb-auto: 参数 ${name} 声明为 'array' 但没有元素类型 —— 无法生成合法的 items；`
    + `请写成 '<元素类型>[]'（例如 'string[]'）。可用的元素类型：${[...ARRAY_ITEM_TYPES].join(' / ')}`)
}

/**
 * 生成结果的最后一道自检。
 *
 * 这段代码同时驱动 DSH 插件（`ctx.tools.register`）、MCP 的 `tools/list` 与
 * CLI 的 `describe`，其中前两个会把 schema **整份**交给模型 API。所以自检不是
 * 「测试里再验一遍」，而是生产路径上最后一道拦网：`toJsonSchema` 一旦吐出非法
 * schema，外面没有任何一层会替它挡住。
 *
 * @param {Record<string, unknown>} schema
 */
function assertJsonSchema(schema) {
  const problems = []
  if (!schema || schema.type !== 'object') problems.push('根节点必须是 type:object')
  if (!schema || schema.additionalProperties !== false) problems.push('根节点必须 additionalProperties:false')
  const props = (schema && schema.properties) || {}
  if (props === null || typeof props !== 'object' || Array.isArray(props)) problems.push('properties 必须是对象')
  for (const [k, p] of Object.entries(props)) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) { problems.push(`属性 '${k}' 不是对象`); continue }
    if (typeof p.type !== 'string' || !JSON_SCHEMA_TYPE_SET.has(p.type)) {
      problems.push(`属性 '${k}' 的 type=${declText(p.type)} 不在允许集合（${JSON_SCHEMA_TYPES.join(' / ')}）`)
    }
    if (p.type === 'array') {
      const it = p.items
      if (!it || typeof it !== 'object' || typeof it.type !== 'string' || !JSON_SCHEMA_TYPE_SET.has(it.type)) {
        problems.push(`属性 '${k}' 是 array 但 items.type=${declText(it && it.type)} 不是合法类型`)
      }
    }
    if (typeof p.description !== 'string') problems.push(`属性 '${k}' 的 description 不是字符串`)
  }
  if (schema && schema.required !== undefined) {
    if (!Array.isArray(schema.required)) {
      problems.push('required 必须是数组')
    } else {
      for (const r of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(props, r)) problems.push(`required 里的 '${r}' 不在 properties 里`)
      }
    }
  }
  if (problems.length) {
    throw new Error('pcb-auto: toJsonSchema 生成结果自检失败 —— 这份 schema 会被送进模型 API，'
      + '非法 ⇒ 400 ⇒ 整个会话每次请求都不可用：\n  - ' + problems.join('\n  - '))
  }
  return schema
}

/**
 * 把 core 的参数声明翻译成**标准 JSON Schema**。
 *
 * MCP 的 `tools/list` 与 DSH 插件的 `ctx.tools.register` 都要这个形状，
 * 所以只写一份 —— 两份一定会漂，漂开的表现是「文档说 A、接口做 B」。
 *
 * ## 为什么非法声明必须**抛错**，而不是透传或猜一个类型（2026-12-09 真实事故）
 *
 * 曾经这里把 core 内部的声明糖 `'string[]'` 原样写进 `type` 字段，生成
 * `{"type":"string[]"}`。那不是合法 JSON Schema，模型 API 直接回
 * `400 tools.37.function.parameters/properties/lcsc/type: invalid JSON Schema`，
 * 并拒掉**整个 tools 数组**。后果不是「pcb 工具不可用」，而是**整个 DSH 会话每次请求都 400**
 * —— 连「把它改好」的那个会话都起不来。
 *
 * 所以规矩是：不认识就大声失败（本仓库硬规矩：静默降级比大声失败更危险）。
 * 透传一个不认识的字符串 = 把一次 400 装进一个「函数成功返回」的外观里；
 * 猜一个类型更糟 —— schema 看起来合法、语义是错的，而且没有任何闸门会红。
 *
 * @param {Record<string, {type: string, required?: boolean, description?: string}>} spec
 */
export function toJsonSchema(spec) {
  const properties = {}
  const required = []
  for (const [k, v] of Object.entries(spec || {})) {
    const decl = (v && typeof v === 'object') ? v : {}
    const rawType = decl.type
    // description 缺省是空串（既有契约），但**非字符串**不静默改写 —— 交给下面的自检报错。
    const description = decl.description === undefined || decl.description === null ? '' : decl.description
    let prop
    if (typeof rawType !== 'string' || rawType === '') {
      throw badDecl(k, rawType)
    } else if (rawType.endsWith('[]')) {
      const itemType = rawType.slice(0, -2)
      if (!ARRAY_ITEM_TYPES.has(itemType)) throw badDecl(k, rawType)
      prop = { type: 'array', items: { type: itemType }, description }
    } else if (rawType === 'array') {
      // 没有元素类型就写不出合法的 items；猜一个（如 string）会让 schema「合法但语义错」。
      throw bareArrayDecl(k)
    } else if (JSON_SCHEMA_TYPE_SET.has(rawType)) {
      // `integer` 与 JSON Schema 同名，原样保留（不要翻成 number：那会把整数约束丢掉）。
      prop = { type: rawType, description }
    } else {
      throw badDecl(k, rawType)
    }
    properties[k] = prop
    if (decl.required) required.push(k)
  }
  const s = { type: 'object', properties, additionalProperties: false }
  if (required.length) s.required = required
  return assertJsonSchema(s)
}

/**
 * 操作名 → 是否存在。**必须用 own property**：
 * `OPS['constructor']` / `OPS['toString']` 会从 Object.prototype 上取到函数，
 * 于是 `pcb describe constructor` 会打印一个「操作」并退出 0 —— 调用错误被当成成功。
 *
 * @param {string} opName
 * @returns {boolean}
 */
export function hasOp(opName) {
  return typeof opName === 'string' && Object.prototype.hasOwnProperty.call(OPS, opName)
}

/**
 * 单个操作的完整契约（`pcb describe <op>` 用它，MCP 的 `tools/list` 也从同一张表取）。
 * 未知操作返回 `null` —— 调用方负责把它变成 exit 2 的 `UNKNOWN_OP`。
 *
 * @param {string} opName
 */
export function opContract(opName) {
  if (!hasOp(opName)) return null
  const op = OPS[opName]
  return {
    name: opName,
    summary: op.summary,
    summaryEn: op.summaryEn,
    // access 是「typed action」的骨架：调它之前就能知道它会写盘吗、要不要 EDA、退出码怎么读。
    access: {
      effect: op.access.effect,
      needsEda: op.access.needsEda,
      needs: [...op.access.needs],
      idempotent: op.access.idempotent,
      exitCodes: { ...op.access.exitCodes },
    },
    args: Object.fromEntries(Object.entries(op.args).map(([k, v]) => [k, {
      type: v.type, required: Boolean(v.required), description: v.description,
    }])),
    // 同一份声明再给一个标准 JSON Schema 形状：MCP / DSH 直接能喂。
    inputSchema: toJsonSchema(op.args),
    example: op.example,
  }
}

/** 全部操作的契约（`pcb list` 用它）。顺序与 OPS 的声明顺序一致。 */
export function listContracts() {
  return Object.keys(OPS).map((name) => opContract(name))
}

// ─────────────────────────────────────────────────────────────────────────────
// 操作目录：CLI 与 MCP 共用同一张表，避免两套参数定义漂移
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 每个操作的自描述。CLI 用它生成 `--help` / `list` / `describe`，
 * MCP 用它生成 `tools/list`，所以**不存在**「文档说有、接口里没有」这种漂移。
 *
 * `access` 是这张表的第二半：
 *   · `effect`     —— 会不会写盘 / 会不会拉 EDA（read | write | spawn）
 *   · `needsEda`   —— 只有 build 为 true；其余操作在没有 EDA 的机器上也能跑
 *   · `needs`      —— 运行时依赖（缺了就是 exit 2 的 ENV_MISSING，不是 exit 1）
 *   · `exitCodes`  —— 三态各自的含义（0 / 1 / 2；1 是结果，2 是没能测）
 *   · `idempotent` —— 同样参数重跑一次，副作用是否可叠加
 */
export const OPS = {
  'idea-to-design': {
    fn: ideaToDesign,
    summary: '把一句中文想法编译成设计 JSON（确定性：同一句想法 → 字节相同）',
    summaryEn: 'Compile a Chinese board idea into a design JSON (deterministic).',
    example: 'node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板，I2C 经排针引出" --dry',
    args: {
      idea: { type: 'string', required: true, description: '中文想法，例如「做一个 SHT30 温湿度采集板，I2C 经排针引出」' },
      out: { type: 'string', description: '输出路径，默认 designs/gen-<slug>.json' },
      dry: { type: 'boolean', description: '只打印，不写盘' },
      allowPartial: { type: 'boolean', description: '接受「想法点名了但配方装不上」的器件（默认拒绝，因为静默丢器件会做出一块少料的板却照样报通过）' },
    },
    access: {
      effect: 'write',
      needsEda: false,
      needs: ['node'],
      idempotent: true,
      exitCodes: {
        0: '设计 JSON 已生成（--dry 时只打印，不写盘）',
        1: '想法被拒绝：点名了但配方装不上的器件（未加 --allow-partial）',
        2: '调用错误：缺 idea 参数 / 脚本没能运行（缺 Node）',
      },
    },
  },
  charm: {
    fn: charmOp,
    summary: '一张动漫/二次元角色图 → PCB 挂件：几何 JSON / 拟真工艺预览（沉金·喷锡·OSP·沉银·沉锡，可混合示意）/ EDA payload / 离线 Gerber，并给出 fabcheck 结论',
    summaryEn: 'One character-art image → a decorative PCB charm: geometry JSON, colour previews, EDA payload, offline Gerber, plus the fabcheck verdict.',
    example: 'node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A" --finish enig',
    args: {
      image: { type: 'string', required: true, description: '输入图片路径（绝对，或相对仓库根）' },
      out: { type: 'string', description: '输出目录，默认 out/charm-<slug>-<YYYYMMDD-HHmmss>' },
      width: { type: 'number', description: '成品主体宽度 mm（默认 55）' },
      mask: { type: 'string', description: '阻焊底色 hex（如 "#2C4E8A"）；空则按原图配色推荐' },
      finish: {
        type: 'string',
        description: '表面处理工艺的拟真预览：enig 沉金（默认）/ hasl 喷锡 / osp 裸铜 / silver 沉银 / tin 沉锡 / flat 旧平涂（保留上游平涂预览）。'
          + '配合 --finish-scheme mixed/auto 时它是基准（兜底）工艺',
      },
      'finish-scheme': {
        type: 'string',
        description: '表面处理的分配方式：solid（默认，基准/整板单一工艺，可被 --zones-file 覆盖）| auto / mixed（同一块板上按几何自动混用：'
          + '宽金属区域/挂环/贴深色阻焊的线→喷锡，主轮廓与贴白油细线→沉金，贴浅色阻焊的线→OSP；可用 --zones-file 显式覆盖）。'
          + '注意：这是观感示意，不是可下单能力——嘉立创标准打样按整单选一种表面处理，所以只要最终分配了多种金属工艺，预览就会打说明条、回执标 feasibility=not_fabricable_jlc_standard',
      },
      'finish-policy': {
        type: 'string',
        description: '表面处理策略：hypothetical（默认；允许 mixed/auto 混合示意，图带说明条）| jlc-standard'
          + '（本项目的单一表面处理约束：只接受 solid 且无 zones-file，否则 BAD_ARGS；过策略 ≠ 工厂确认该工艺可下单，manufacturerCapability 恒为 unverified）。依据：官方帮助写明金手指只在选 ENIG 时镀金、选 HASL 则为锡',
      },
      'zones-file': {
        type: 'string',
        description: '显式分区 JSON：{zones:[{finish:"hasl", name:"...", coordinateSystem?:"design"|"board-local", polygons:[[[x,y],...]]}]}；'
          + '坐标 mm、x 向右 y 向上，默认 design.json 原始坐标系（不平移到板框左下角；board-local 才以板框左下角为原点）；polygons 元素可为 [[x,y],...] 或 {ext,holes}；'
          + '先出现的优先，只作用于开窗金属层；可与 --finish-scheme auto/mixed 叠加',
      },
      'mask-color': {
        type: 'string',
        description: '仅渲染用的阻焊色覆盖 hex（如 "#2C4E8A"）；默认跟随 --mask / design.json 的 mask_hex，不改 Gerber',
      },
      layers: { type: 'integer', description: '层数，2 或 6（默认 2）' },
      'gold-dense': {
        type: 'number',
        description: '沉金线稿的挖空强度（默认 0.65）：越大 = 挖得越轻 = 保留越多实心块 = 金区越大；'
          + '越小 = 挖得越狠 = 线更细 = 金区越小',
      },
      'line-mode': { type: 'string', description: '线稿提取模式：auto / skeleton / boundary / centerline（默认 auto）' },
      'back-image': { type: 'string', description: '背面图路径（双面独立图案）；空则背面镜像正面' },
      tab: { type: 'string', description: '挂孔位置：auto / left / right / none（默认 auto）' },
      preprocess: {
        type: 'boolean',
        description: '设计前先跑上游 preprocess.py 去掉投影/水印并紧裁主体（默认 true）；'
          + '产物 <out>/preprocessed.png，--preprocess=false 用原图',
      },
      'tab-xy': {
        type: 'string',
        description: '显式钉住挂孔中心（mm，原点=图片左上角、y 向下，如 "32.9,7"）；'
          + '外形不对称或紧裁后 auto 会偏时用它，与 --tab left/right/none 互斥',
      },
      'no-skin-silk': {
        type: 'boolean',
        description: '关闭默认「肤色打白油」：卡通角色大片奶油色（肚子/脸）会印成一块白油，'
          + '预览上像挖空；开了它改归无铜浅色（透基材底色），视觉上是一层浅色阻焊',
      },
      gerber: { type: 'boolean', description: '导出离线 Gerber.zip 与 board-manifest.json（默认 true）' },
      fabcheck: { type: 'boolean', description: 'Gerber 出完后跑 fabcheck，给出「能不能下单」（默认 true，依赖 --gerber）' },
      push: { type: 'boolean', description: '灌进嘉立创EDA专业版（默认 false；需要嘉立创EDA专业版客户端 V4.1.70+，DRC 与成品导出在 EDA 里做）' },
      clear: { type: 'boolean', description: '与 --push 同用时先清空当前文档图元（默认 false；需要嘉立创EDA专业版客户端 V4.1.70+）' },
      project: { type: 'string', description: '与 --push 同用时新建的工程名（默认不新建；需要嘉立创EDA专业版客户端 V4.1.70+）' },
      'cli-path': { type: 'string', description: 'lceda-pro 可执行文件路径（不在 PATH 时用；需要嘉立创EDA专业版客户端 V4.1.70+）' },
      'charm-dir': { type: 'string', description: '显式指定第三方技能目录（默认自动发现 vendor/anime-pcb-charm、~/.dsh/skills/anime-pcb-charm）' },
      install: { type: 'boolean', description: '技能目录缺失时从 Gitee 克隆到 vendor/anime-pcb-charm 并 uv sync（默认 false）' },
      'dry-run': { type: 'boolean', description: '只解析路径与命令并打印计划，不执行、不写盘（默认 false）' },
    },
    access: {
      // 写盘（design.json / 预览 / eda_payload / Gerber.zip / 回执）；
      // push 是可选的 EDA 路径，不是硬依赖 —— 标成 needsEda 会让离线出图被误报成环境不满足。
      effect: 'write',
      needsEda: false,
      needs: ['node', 'uv'],
      idempotent: false,
      exitCodes: {
        0: '产物齐全（design.json / 预览 / eda_payload；--gerber 时另含 Gerber.zip 与 board-manifest.json）；要求 fabcheck 时它判可下单',
        1: '结论为否：design / export_eda / gerber 任一阶段非 0，或 fabcheck 判不可下单（有阻断）。同 build 的口径 —— 上游跑起来了但没过，这是结论不是错误；1 优先于 2',
        2: '没能测：缺 uv / 技能目录找不到（未给 --install）/ 图片不存在 / 超时或取消 / 适配层补包失败（空 GTP、zip 追加、改名）/ fabcheck 输出不可解析或它自己退 2 / --push 失败',
      },
    },
  },
  build: {
    fn: build,
    summary: '跑完整条流水线：设计 JSON → 布局 → 布线 → DRC → Gerber/BOM/PnP（2–20 分钟）',
    summaryEn: 'Run the full pipeline: design JSON → layout → routing → DRC → Gerber/BOM/PnP (2–20 min).',
    example: 'node cli/pcb.mjs build designs/gen-sht30.json',
    args: {
      design: { type: 'string', required: true, description: '设计 JSON 路径（相对仓库根或绝对路径）' },
      allowUnverified: {
        type: 'boolean',
        required: false,
        description: '允许在「器件引脚表未知」的情况下构建（默认拦住）。'
          + '引脚表未知时无法校验引脚名，构建可能白跑；只在确实知道自己在做什么时用。'
          + '注意：这**不改变** fabcheck 的结论，也不代表电路正确。',
      },
    },
    access: {
      effect: 'spawn',
      needsEda: true,
      needs: ['node', 'pwsh', 'eda'],
      idempotent: false,
      exitCodes: {
        0: '流水线跑完且产物齐（_run.json.ok=true）—— 这仍**不是**可下单',
        1: '流水线跑完但有闸门没过（DRC / 导出）—— 这是结果，不是错误',
        2: '没能运行：缺 pwsh / 设计文件不存在 / 构建前 lint 拦住（含引脚未验证）/ 超时或取消',
      },
    },
  },
  'build-board': {
    fn: buildBoard,
    summary: '完整构建链：流水线 → 3.2mm 安装孔注入 → 3D 外壳 → 外壳自证闸门（比 build 多这两段）',
    summaryEn: 'Full build chain: pipeline → mounting-hole injection → 3D enclosure → enclosure self-proof gate.',
    example: 'node cli/pcb.mjs build-board designs/gen-sht30.json',
    args: {
      design: { type: 'string', required: true, description: '设计 JSON 路径（相对仓库根或绝对路径）' },
      skipPipeline: { type: 'boolean', description: '跳过流水线，只对已有产物做安装孔+外壳（需要 --out 指向已有目录）' },
      noEnclosure: { type: 'boolean', description: '只做到安装孔，不出外壳' },
      out: { type: 'string', description: '配合 --skip-pipeline：已有产物目录' },
    },
    access: {
      effect: 'spawn',
      needsEda: true,
      needs: ['node', 'pwsh', 'eda'],
      idempotent: false,
      exitCodes: {
        0: '全部阶段成功（流水线 / fabcheck / 安装孔 / 外壳 / 外壳闸门）—— 仍**不是**「可下单」，那看 fabcheck 退出码',
        1: '某阶段结论为否（DRC / fabcheck 阻断 / 外壳闸门红）—— 这是结果，不是错误',
        2: '没能运行：缺 pwsh / 设计文件不存在 / 超时或取消 / fabcheck 自己返回 2（环境问题）',
      },
    },
  },
  fabcheck: {
    fn: fabcheck,
    summary: '离线 DFM 闸门：这个目录能不能直接下单（退出码 0 可 / 1 阻断 / 2 调用错误）',
    summaryEn: 'Offline DFM gate: can this directory be ordered as-is (exit 0 / 1 / 2).',
    example: 'node cli/pcb.mjs fabcheck examples/d1',
    args: {
      dir: { type: 'string', required: true, description: '产物目录（相对仓库根或绝对路径）' },
      review: { type: 'boolean', description: '附加一份静态评审（kicad-happy），写在结果信封的 review 字段里；不改变 fabcheck 自己的结论/退出码' },
    },
    access: {
      effect: 'read',
      needsEda: false,
      needs: ['node'],
      idempotent: true,
      exitCodes: {
        0: '可下单（0 条阻断）',
        1: '不可下单（≥1 条阻断）—— 这是结论，不是错误',
        2: '调用错误：缺 dir / 目录不存在 / 给的不是目录',
      },
    },
  },
  'place-audit': {
    fn: placeAuditOp,
    summary: '布板质量代理量具：MST 长度 / 交叉数（含随机打乱基线）/ 去耦距离 / 填充率（只读，不判定好坏）',
    summaryEn: 'Placement quality proxies: ratsnest MST length, crossing count with a shuffled baseline, decoupling distances, fill ratio (read-only; it measures, it does not judge).',
    example: 'node cli/pcb.mjs place-audit out/AI_按键板_4p4rpj-20261206-122419',
    args: {
      dir: { type: 'string', required: true, description: '产物目录（含 _design.snapshot.json 或 Netlist.json + PnP.csv + Gerber.zip）' },
      seeds: { type: 'string', description: '逗号分隔的整数 seed（随机打乱基线用；默认 1,2,3）' },
      maxNets: { type: 'integer', description: '最多分析多少条信号网（默认 200；截断会写进 notes）' },
    },
    access: {
      // 只读；它不写任何文件，也不改产物目录。
      effect: 'read',
      needsEda: false,
      needs: ['node'],
      idempotent: true,
      exitCodes: {
        // 与 census 同口径：这个量具**不产生「结论为否」**——它给读数，好/坏要人（或下游闸门）判。
        // 所以 1 保留不用，绝不用它兼职「读数不好看」。
        0: '量具跑完，读数在信封里（0 条交叉也要看分母：可分析信号网为 0 时它是 0/0，不是「完美布局」）',
        1: '保留不用：place-audit 不产生「结论为否」',
        2: '没能测：缺输入（没有设计/NList、没有 PnP.csv、没有 Gerber.zip 板框）/ 目录不存在 / 读不到 SIZES 表',
      },
    },
  },
  review: {
    fn: review,
    summary: '静态评审：对产物/工程目录跑 kicad-happy 的 Gerber / 原理图 / 布局 / 交叉 / EMC / 热 / SPICE 检查（只读）',
    summaryEn: 'Static review of a board directory with vendored kicad-happy analyzers (read-only).',
    example: 'node cli/pcb.mjs review examples/d1',
    args: {
      dir: { type: 'string', required: true, description: '目标目录：含 .kicad_sch / .kicad_pcb / 含 Gerber 的 zip / 散装 Gerber+钻孔' },
      stages: { type: 'string', description: '逗号分隔的 stage 名（gerbers,schematic,pcb,cross,emc,thermal,spice,bom）；不写 = 默认集' },
      strict: { type: 'boolean', description: '严格模式：warning>0 也退 1（默认只让 error 级发现退 1）' },
      online: { type: 'boolean', description: '允许 online 组（bom）跑；默认离线，不联网' },
    },
    access: {
      effect: 'read',
      needsEda: false,
      // Python 是硬依赖（≥3.10）；SPICE 模拟器与分销商 key 是可选能力，缺了不算失败。
      needs: ['node', 'python>=3.10'],
      idempotent: true,
      exitCodes: {
        0: '所有执行的 stage 完成，且 error 级发现 0（warning 允许；status 为 pass/warn）',
        1: '有 error 级发现 / --strict 下 warning>0 / 有 stage 失败 —— 这是结果，不是错误',
        2: '没能测：缺 Python≥3.10 / 目录不存在 / 没有可评审产物 / 显式点名的 stage 跑不起来（缺模拟器或 --online）',
      },
    },
  },
  census: {
    fn: census,
    summary: '对全部已沉淀产物目录跑 DFM 闸门，给出可打样率',
    summaryEn: 'Run the DFM gate over every settled product directory and report the pass rate.',
    example: 'node cli/pcb.mjs census --settle 180',
    args: {
      settle: { type: 'integer', description: '目录要静默多少秒才算沉淀（默认 180）' },
    },
    access: {
      // 语料只读；它会把新报告写回 out/_probe/fab-census.json（量具的产物，不是语料）。
      effect: 'read',
      needsEda: false,
      needs: ['node', 'python'],
      idempotent: true,
      exitCodes: {
        0: '普查跑完（dirs:0 是「没有样本」，不是「全部通过」）',
        1: '保留不用：census 不产生「结论为否」—— 红/绿在 fabOk / blocked 的计数里',
        2: '没能测：缺 Python / 量具超时、取消或退出非 0',
      },
    },
  },
  verify: {
    fn: verify,
    summary: '重跑全部交付一致性判据（跨文件对账、闸门覆盖、产物格式、孤儿目录）',
    summaryEn: 'Re-run every delivery consistency assertion.',
    example: 'node cli/pcb.mjs verify --skipCensus',
    args: {
      skipCensus: { type: 'boolean', description: '跳过 DFM 普查（约 17 s → 6 s）' },
      review: { type: 'boolean', description: '附加一份对仓库根的静态评审（写在结果信封的 review 字段里）；不改变 verify 自己的结论/退出码' },
    },
    access: {
      effect: 'read',
      needsEda: false,
      needs: ['node', 'pwsh'],
      idempotent: true,
      exitCodes: {
        0: '全部判据通过',
        1: '有判据没过 —— 这是结果，不是错误',
        2: '没能测：缺 pwsh / 语料为空（NOSAMPLE）',
      },
    },
  },
  doctor: {
    fn: doctor,
    summary: '只读自检：这台机器现在能不能跑 pcb-auto（10 项前置检查）',
    summaryEn: 'Read-only self-check: can this machine run pcb-auto right now (10 preflight checks).',
    example: 'node cli/pcb.mjs doctor',
    args: {},
    access: {
      effect: 'read',
      needsEda: false,
      needs: ['node'],
      idempotent: true,
      exitCodes: {
        0: '全部就绪（没有阻塞项）',
        1: '有阻塞项（结论为否）—— 例如没有 EDA，则 build 不可用',
        2: '没能测：自检器自己没能运行（缺 Node / 脚本缺失 / 输出不是 JSON）',
      },
    },
  },
  'design-lint': {
    fn: designLint,
    summary: '构建前校验任意设计 JSON（毫秒级）：结构、位号、引脚名、网络闭合、引脚表可用性',
    summaryEn: 'Pre-build validation of any design JSON (millisecond): schema, designators, pin names, net closure, pin-table availability.',
    example: 'node cli/pcb.mjs design-lint designs/my-board.json',
    args: {
      design: { type: 'string', required: true, description: '设计 JSON 路径（相对仓库根或绝对路径）' },
      allowUnverified: {
        type: 'boolean',
        required: false,
        description: '把「引脚表未知」从挡住构建降级为警告（默认挡住）。不改变 fabcheck 的结论。',
      },
    },
    access: {
      effect: 'read',
      needsEda: false,
      needs: ['node'],
      idempotent: true,
      exitCodes: {
        0: '可构建（所有引脚都核对过，或已用 --allow-unverified 显式接受未验证项）',
        1: '发现问题：结构/引用错误，或存在未验证项（这是**结论**，不是错误）',
        2: '没能测：设计文件读不到 / 不是合法 JSON / lint 模块缺失',
      },
    },
  },
  'resolve-parts': {
    fn: resolveParts,
    summary: '用 EDA 现场解析任意 LCSC 料号的引脚表，写进 designs/_catalog.auto.json 叠加层',
    summaryEn: 'Resolve pin tables for arbitrary LCSC part numbers via EDA, writing them into the designs/_catalog.auto.json overlay.',
    example: 'node cli/pcb.mjs resolve-parts C14663 C1525',
    args: {
      lcsc: {
        type: 'string[]',
        required: true,
        description: '一个或多个立创料号（C 开头 + 数字），例如 C14663。',
      },
      dryRun: {
        type: 'boolean',
        required: false,
        description: '只解析并打印，不写叠加层。',
      },
    },
    access: {
      effect: 'write',
      needsEda: true,
      needs: ['node', 'pwsh', 'eda'],
      idempotent: true,
      exitCodes: {
        0: '全部解析成功并写入叠加层',
        1: '有料号在立创库里查不到、或拿到但无引脚表（这是**结论**，不是错误）',
        2: '没能测：没有 EDA / 没有会话 / invoke 失败 / 输出不是 JSON',
      },
    },
  },
  'board-verdict': {
    fn: boardVerdict,
    summary: '板级放行结论：把一块板的全部证据汇总成可审计的六态裁定（可选写证据包）',
    summaryEn: 'Board-level verdict: aggregate all evidence for one board into an auditable six-state decision (optionally write an evidence pack).',
    example: 'node cli/pcb.mjs board-verdict out/AI_xxx-20261206-122419 --pack out/packs/xxx',
    args: {
      board: { type: 'string', required: true, description: '一块板的产物目录（相对仓库根或绝对路径）' },
      pack: {
        type: 'string',
        required: false,
        description: '把结论写成证据包到该目录（原子写入：失败不留半成品）。'
          + '目录已存在时拒绝覆盖 —— 证据包是「一次裁定的快照」。',
      },
    },
    access: {
      effect: 'write',
      needsEda: false,
      needs: ['node'],
      idempotent: false,
      exitCodes: {
        0: '结论是「无硬伤」：CONDITIONAL 或 VERIFIED（**不等于可下单**，可下单看 fabcheck）',
        1: '结论为否：BLOCKED / HOLD_FOR_HUMAN_ECO / UNVERIFIED_CHECKER（这是**结论**，不是错误）',
        2: '没能测：目录不存在 / 环境未就绪 / 证据包没写成',
      },
    },
  },
}

/**
 * 按操作名分发，并把参数规范化。
 *
 * 未知操作抛出的 Error 带 `code = 'UNKNOWN_OP'` 与 `available` 列表：
 * 调用方（CLI / MCP）把它翻成 exit 2 的结构化信封，而不是「一个普通的异常」——
 * 后者会被读成「服务器崩了」。
 *
 * @param {string} opName
 * @param {Record<string, unknown>} rawArgs
 * @param {{signal?: AbortSignal, root?: string, timeoutMs?: number}} [opt]
 */
export async function dispatch(opName, rawArgs, opt = {}) {
  if (!hasOp(opName)) {
    const err = new Error(`未知操作：${opName}（可用：${Object.keys(OPS).join(', ')}）`)
    err.code = 'UNKNOWN_OP'
    err.available = Object.keys(OPS)
    throw err
  }
  return OPS[opName].fn(rawArgs || {}, opt)
}
