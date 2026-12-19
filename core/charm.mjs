/**
 * pcb-auto · 一张二次元角色图 → 一块可检查的 PCB 挂件产物（集成层）
 *
 * ## 这个文件为什么存在
 *
 * 「图 → 挂件」这件事已经有一个成熟的上游技能（`anime-pcb-charm`，作者挽洲，GPL-3.0）。
 * 它的价值在图像处理（分色、提线、几何求解）与 Gerber 导出，而这两块**不该在本仓库重写一遍**
 * —— 重写出来的两份实现一定漂移，然后就会出现「技能说 A、pcb-auto 做 B」。
 *
 * 所以本模块只做三件本仓库特有的、上游不负责的事：
 *
 *   1. **把参数与路径收成一个可机判的信封**（exit 0 可下单 / 1 结论为否 / 2 没能测），
 *      与 `core/ops.mjs` 的其余操作同形 —— CLI / MCP / 插件都按同一个形状读。
 *   2. **产物适配**：上游的 Gerber 包里没有钢网层，而 fabcheck 需要一个能解析的钢网层
 *      才能分清「装饰板本来就没有贴片」与「导出漏了」。补一个**合法空 GTP**，
 *      再把 `charm-Gerber.zip` 复制成 fabcheck 唯一认的 `Gerber.zip`，
 *      并落一份 `board-manifest.json` 把「按板类不需要」写成可审计的声明。
 *   3. **把 fabcheck 的结论带回来**：可下单性的唯一权威是 fabcheck 的退出码
 *      （见 AGENTS.md §三条不许），本模块不发明第二个权威值。
 *
 * ## 两个刻意的实现选择
 *
 * · **不 import `core/ops.mjs`**。ops.mjs 会 import 本模块（把 `charm` 注册进 `OPS` 表），
 *   反向 import 会形成循环依赖。所以 exit 2 的信封在这里**同形状**构造一遍，
 *   `ERROR_CODES` 的真源仍是 ops.mjs：本文件只登记自己真的会返回的那几个 code。
 * · **计划与执行共用一份 `buildStagePlan()`**。dry-run 打的就是真跑会执行的那串命令，
 *   不是另写一份「大概是这样」的展示文本 —— 两份文本必然漂，而漂了没人会发现。
 *
 * @module pcb-auto/charm
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTree, spawnTree } from './proc-utils.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 仓库自身的位置：`core/` 的上一级。技能目录的默认落点从这里拼，不写死任何本机路径。 */
const REPO = resolve(join(HERE, '..'))
/** 操作根：默认就是 REPO。`PCB_AUTO_ROOT` 可以覆盖（测试 / 换机部署）。 */
const ROOT = resolve(process.env.PCB_AUTO_ROOT || REPO)

/** 单份输出最多留 48KB：够看一段回溯，又不会把内存吃满（与 ops.run 同一个上限）。 */
const CAP = 48 * 1024

/** 上游技能的 Gitee 地址。只有 `--install` 才会用到。 */
const CHARM_REPO = 'https://gitee.com/xuelianer1218/anime-pcb-charm.git'

/** 空钢网层的文件名。名字带板名，是因为 fabcheck 按 `Gerber_*.GTP` 认层。 */
const GTP_NAME = 'Gerber_charm_TopSteelPaste.GTP'

/**
 * 合法空 GTP 的**全部内容**（六行，逐字）。
 *
 * 为什么必须是「只含文件头」：钢网层描述的是 SMD 锡膏开窗，而这块板 0 器件。
 * 一个带图元的假钢网会让 fabcheck 以为有贴片，比缺这一层更危险；一个解析不了的空文件
 * 又会被当成「导出坏了」。只写头部 + `M02*` 是唯一诚实的形态：可解析、且什么都不承诺。
 */
const GTP_HEADER = [
  'G04 empty steel-paste layer: 0 SMD on this decorative board*',
  '%TF.FileFunction,Paste,Top*%',
  '%FSLAX46Y46*%',
  '%MOMM*%',
  'G01*',
  'M02*',
].join('\n') + '\n'

/**
 * ## 为什么自己读写 zip，而不是 spawn `python zipfile` 或系统 `zip`
 *
 * 第一版是 spawn 系统 `python -c "import zipfile…"`，`zip` 作退路。它在开发机上一直绿，
 * 却在**干净的 Windows** 上必然红：PATH 里只有 uv + node 时，两条命令都是 ENOENT，
 * 于是「出一块可下单的板」这件事悄悄依赖了一个没人声明过的外部依赖
 * （README 只写了「另需 uv」）。
 *
 * 现在全部在 Node 里做：只写**一个**条目、只用 STORE（method 0，不压缩）、
 * 几百 KB 的包，所以不需要 DEFLATE，也就不需要 `node:zlib` 的压缩流。
 * 写完**立刻回读**（`zipList`）自证条目真在包里 —— 兜底路径也必须自证，
 * 否则「补了但没补上」会以「fabcheck 报缺层」的形式出现在一个完全无关的地方。
 *
 * 不支持 ZIP64（>4GB / >65535 条目）：这个技能的产物只有几百 KB，
 * 真碰上就显式报错，而不是写一个坏包让它下游炸在别处。
 */

/** CRC-32 查表。不用 `zlib.crc32`：仓库的 Node 下限是 18.17，那个 API 还不存在。 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c
  }
  return table
})()

/** @param {Buffer} buf @returns {number} 无符号 32 位 CRC */
function crc32(buf) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

const SIG_EOCD = 0x06054b50
const SIG_CEN = 0x02014b50
const SIG_LOC = 0x04034b50

/**
 * 定位 End of Central Directory。
 *
 * 从尾部往前找签名，并要求 `offset + 22 + commentLen === 文件长度`
 * （只看签名会在注释里恰好含有 EOCD 字节时选错位置；zip 注释可以任意长，最多 65535 字节）。
 */
function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 0xFFFF)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) !== SIG_EOCD) continue
    const commentLen = buf.readUInt16LE(i + 20)
    if (i + 22 + commentLen === buf.length) return i
  }
  return -1
}

/**
 * 读 zip 里的条目名（按 central directory 逐条走）。
 * 读不出结构时**抛错**，绝不返回空数组 —— 空数组会让调用方得出「一个条目都没有，
 * 所以缺钢网层」，然后往一个坏包上再追加一次，把问题埋得更深。
 *
 * @param {string} zipPath
 * @returns {string[]}
 */
function zipList(zipPath) {
  const buf = readFileSync(zipPath)
  if (buf.length < 22) throw new Error(`不是 zip（只有 ${buf.length} 字节）`)
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('找不到 End of Central Directory（不是 zip，或包被截断）')
  const disk = buf.readUInt16LE(eocd + 4)
  const entries = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (disk !== 0) throw new Error('不支持分卷 zip')
  if (cdOffset === 0xFFFFFFFF || entries === 0xFFFF) throw new Error('不支持 ZIP64')
  const names = []
  let p = cdOffset
  for (let i = 0; i < entries; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CEN) {
      throw new Error(`central directory 第 ${i + 1} 条损坏（偏移 ${p}）`)
    }
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    names.push(buf.toString('utf8', p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen
  }
  return names
}

/** DOS 时间戳：固定成 1980-01-01 00:00，让同样的输入产出**逐字节相同**的包。 */
const DOS_DATE = ((1980 - 1980) << 9) | (1 << 5) | 1
const DOS_TIME = 0

/**
 * 往 zip 追加一个 STORE 条目（已存在则原样返回，幂等）。
 *
 * 结构：`[已有本地条目][新本地头+数据][旧 central directory][新 central 条目][EOCD]`。
 * 之所以必须整体重写 CD 与 EOCD：central directory 是**偏移表**，插进去 100 字节之后
 * 每条记录的 local header offset 都不再适用（这里只在 CD 末尾追加，所以旧偏移仍成立）。
 *
 * @param {string} zipPath
 * @param {string} entryName
 * @param {Buffer} data
 * @returns {{added: boolean, entries: string[]}}
 */
function zipAppend(zipPath, entryName, data) {
  const buf = readFileSync(zipPath)
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('找不到 End of Central Directory（不是 zip，或包被截断）')
  if (buf.readUInt16LE(eocd + 4) !== 0) throw new Error('不支持分卷 zip')

  const oldEntries = buf.readUInt16LE(eocd + 10)
  const oldCdSize = buf.readUInt32LE(eocd + 12)
  const oldCdOffset = buf.readUInt32LE(eocd + 16)
  if (oldEntries === 0xFFFF || oldCdOffset === 0xFFFFFFFF || oldCdSize === 0xFFFFFFFF) {
    throw new Error('不支持 ZIP64')
  }

  // CD 必须正好贴在本地条目之后：不成立说明这个包的结构不是「先本地、后 CD」，
  // 硬插会写坏它。宁可报错，也不交一个偶发坏包。
  if (oldCdOffset + oldCdSize !== eocd) {
    throw new Error(`zip 结构不符合预期：CD 结束于 ${oldCdOffset + oldCdSize}，EOCD 在 ${eocd}`)
  }

  const nameBuf = Buffer.from(entryName, 'utf8')
  const crc = crc32(data)

  const local = Buffer.alloc(30)
  local.writeUInt32LE(SIG_LOC, 0)
  local.writeUInt16LE(20, 4)             // version needed 2.0
  local.writeUInt16LE(0, 6)              // flags
  local.writeUInt16LE(0, 8)              // method 0 = STORE
  local.writeUInt16LE(DOS_TIME, 10)
  local.writeUInt16LE(DOS_DATE, 12)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)   // compressed size
  local.writeUInt32LE(data.length, 22)   // uncompressed size
  local.writeUInt16LE(nameBuf.length, 26)
  local.writeUInt16LE(0, 28)             // extra len
  const localRec = Buffer.concat([local, nameBuf, data])

  const cen = Buffer.alloc(46)
  cen.writeUInt32LE(SIG_CEN, 0)
  cen.writeUInt16LE(20, 4)               // version made by
  cen.writeUInt16LE(20, 6)               // version needed
  cen.writeUInt16LE(0, 8)                // flags
  cen.writeUInt16LE(0, 10)               // method
  cen.writeUInt16LE(DOS_TIME, 12)
  cen.writeUInt16LE(DOS_DATE, 14)
  cen.writeUInt32LE(crc, 16)
  cen.writeUInt32LE(data.length, 20)
  cen.writeUInt32LE(data.length, 24)
  cen.writeUInt16LE(nameBuf.length, 28)
  cen.writeUInt16LE(0, 30)               // extra
  cen.writeUInt16LE(0, 32)               // comment
  cen.writeUInt16LE(0, 34)               // disk start
  cen.writeUInt16LE(0, 36)               // internal attrs
  cen.writeUInt32LE(0, 38)               // external attrs
  cen.writeUInt32LE(oldCdOffset, 42)     // 新条目的本地头就在旧 CD 的起始位置
  const cenRec = Buffer.concat([cen, nameBuf])

  const newEntries = oldEntries + 1
  const newCdSize = oldCdSize + cenRec.length
  const newCdOffset = oldCdOffset + localRec.length

  const eocdBuf = Buffer.alloc(22)
  eocdBuf.writeUInt32LE(SIG_EOCD, 0)
  eocdBuf.writeUInt16LE(0, 4)            // disk
  eocdBuf.writeUInt16LE(0, 6)            // disk with CD
  eocdBuf.writeUInt16LE(newEntries, 8)
  eocdBuf.writeUInt16LE(newEntries, 10)
  eocdBuf.writeUInt32LE(newCdSize, 12)
  eocdBuf.writeUInt32LE(newCdOffset, 16)
  eocdBuf.writeUInt16LE(0, 20)           // comment len

  const out = Buffer.concat([
    buf.subarray(0, oldCdOffset),   // 原本地条目
    localRec,                        // 新本地条目
    buf.subarray(oldCdOffset, eocd), // 原 central directory
    cenRec,                          // 新 central 条目
    eocdBuf,
  ])
  writeFileSync(zipPath, out)
  return { added: true, entries: zipList(zipPath) }
}

/** 各阶段的默认超时。uv 相关一律放宽：首次同步要下载依赖，设计阶段还要跑三档对比。 */
const T = Object.freeze({
  probe: 60 * 1000,
  install: 5 * 60 * 1000,
  /** 依赖同步只发生一次，所以给它 10 分钟；运行期的 `uv run --no-sync` 绝不会再联网解析锁文件。 */
  sync: 10 * 60 * 1000,
  design: 20 * 60 * 1000,
  export: 5 * 60 * 1000,
  gerber: 10 * 60 * 1000,
  /** 拟真渲染：2x 超采样 5 种工艺；55mm 挂件实测约 13s，给 2 分钟余量。 */
  render: 2 * 60 * 1000,
  fabcheck: 5 * 60 * 1000,
  push: 15 * 60 * 1000,
})

/** 当前时间戳，ISO 8601。所有输出都带它 —— 一个没有时刻的记录不是记录。 */
const now = () => new Date().toISOString()

const pad2 = (n) => String(n).padStart(2, '0')

/** 输出目录名用的本地时间戳 `YYYYMMDD-HHmmss`（`now()` 是 UTC，目录名要看本地时间）。 */
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`
    + `-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
}

// ─────────────────────────────────────────────────────────────────────────────
// 信封（同形状的本地副本，见模块头注：不能 import ops.mjs）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 本文件会返回的 exit 2 code。**真源是 `core/ops.mjs` 的 `ERROR_CODES`**：
 * 这里只抄会用到的那几个，不抄全表 —— 抄全表就是等着它漂。
 */
const LOCAL_CODES = Object.freeze({
  BAD_ARGS: '参数缺失或不合法',
  MISSING_INPUT: '必需的输入文件不存在',
  ENV_MISSING: '本机缺少运行时依赖（Node / pwsh / Python / EDA）',
  NOT_A_DIR: '给的不是一个目录',
  TIMEOUT: '操作超时，已杀整棵进程树',
  ABORTED: '调用被取消，已杀整棵进程树',
  MEASUREMENT_FAILED: '量具自己退出了非 0 或输出不可解析',
})

/** 形状与 `core/ops.mjs` 的 `invocationError` 逐字一致：`{ok:false,exitCode:2,at,error,nextAction?}`。 */
function invocationError(code, message, detail = {}, nextAction = '') {
  if (!Object.prototype.hasOwnProperty.call(LOCAL_CODES, code)) {
    throw new Error(`charm: 未登记的 error code：${code}`)
  }
  const env = { ok: false, exitCode: 2, at: now(), error: { code, message, detail } }
  // 空串不写：`nextAction: ''` 会被读成「有建议但内容是空」，和「没有」不是一回事。
  if (nextAction) env.nextAction = nextAction
  return env
}

/** 一段输出截尾。超长时保留尾部 —— 报错原因几乎总在最后几行。 */
const tail = (s, n) => (s.length <= n ? s : `…(已截断 ${s.length - n} 字符)\n${s.slice(-n)}`)

// ─────────────────────────────────────────────────────────────────────────────
// 子进程：一律 spawnTree（无 shell），超时/取消杀整棵树
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 把子进程吐的字节解成文本。
 *
 * Windows 上 Python / PowerShell 往**被重定向的** stdout 写中文时用的是系统代码页
 * （cp936），按 UTF-8 解只会得到一串 U+FFFD 而且**不报错** —— 报错原因就这么没了。
 * 合法 UTF-8 永远不含 U+FFFD，所以「出现替换字符才用 GBK 重解」不会破坏任何正确输入。
 */
function decodeText(buf) {
  if (!buf || buf.length === 0) return ''
  const utf8 = buf.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    const gbk = new TextDecoder('gbk').decode(buf)
    if (!gbk.includes('\uFFFD')) return gbk
  } catch {
    // 这个 Node 没带 GBK 解码表（--without-intl）：那就只能用 UTF-8 的结果，原样可见。
  }
  return utf8
}

/**
 * 跑一个子进程并捕获有界输出。非零退出码是**数据**，不是异常。
 *
 * 取消/超时先 `killTree(pid)` 再结算：只杀掉直接子进程的话，
 * `uv → python` 这类两层结构会把孙进程留在后台继续写产物，而调用方已经拿到「超时」。
 *
 * @param {string} cmd
 * @param {string[]} argv
 * @param {{cwd?: string, signal?: AbortSignal, timeoutMs?: number}} [opts]
 * @returns {Promise<{code: number|null, out: string, err: string, timedOut: boolean, aborted: boolean}>}
 */
function spawnCapture(cmd, argv, opts = {}) {
  return new Promise((settle) => {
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
        if (!k.ok) spawnErr += `\n[charm] 杀进程树失败 pid=${child.pid}（${k.via} ${k.detail || ''}）`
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
      child = spawnTree(cmd, argv, {
        cwd: opts.cwd,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: '1',
          // 不上这两条，Windows 上 Python 打管道会用本地代码页，中文摘要直接崩在途中。
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      spawnErr = String((e && e.message) || e)
      finish(null)
      return
    }

    child.stdout.on('data', collect('out'))
    child.stderr.on('data', collect('err'))
    child.on('error', (e) => {
      spawnErr += (spawnErr ? '\n' : '') + String((e && e.message) || e)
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

/** Node 解释器的稳定入口（`PCB_AUTO_NODE` 可覆盖，与 ops.mjs 同一套约定）。 */
const nodeBin = () => process.env.PCB_AUTO_NODE || process.execPath

/** 一行可复制的命令文本：带空格的参数加引号，否则报错里那行命令是抄不动的。 */
function quoteArg(a) {
  const s = String(a)
  return /[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s
}

const fmtCmd = (cmd, argv) => [cmd, ...argv].map(quoteArg).join(' ')

/** 任务上下文：共享的阶段表、取消信号与总预算。 */
function newCtx(root, opt) {
  const budget = Number(opt.timeoutMs)
  return {
    root,
    signal: opt.signal,
    deadline: Number.isFinite(budget) && budget > 0 ? Date.now() + budget : 0,
    stages: [],
  }
}

/** 这一步可用的超时 = min(这一步自己的上限, 总预算剩余)。剩 0 就别启动了。 */
function stageTimeout(ctx, fallback) {
  if (!ctx.deadline) return fallback
  return Math.max(0, Math.min(fallback, ctx.deadline - Date.now()))
}

/**
 * 跑一个阶段并登记到 `stages`。
 * 阶段名是稳定枚举（dry-run 的计划用同一份名字），`charm.json` 与返回信封共用这张表。
 */
async function execStage(ctx, spec) {
  const started = Date.now()
  const timeoutMs = stageTimeout(ctx, spec.timeoutMs)
  if (timeoutMs <= 0) {
    const rec = { name: spec.name, cmd: fmtCmd(spec.cmd, spec.argv), exitCode: 2, elapsedMs: 0, ok: false }
    ctx.stages.push(rec)
    return { rec, r: { code: null, out: '', err: '总预算已用尽，本阶段未启动', timedOut: true, aborted: false } }
  }
  const r = await spawnCapture(spec.cmd, spec.argv, {
    cwd: spec.cwd || ctx.root,
    signal: ctx.signal,
    timeoutMs,
  })
  const rec = {
    name: spec.name,
    cmd: fmtCmd(spec.cmd, spec.argv),
    exitCode: typeof r.code === 'number' ? r.code : 2,
    elapsedMs: Date.now() - started,
    ok: r.code === 0,
  }
  ctx.stages.push(rec)
  return { rec, r }
}

/** 取最后一行非空文本：上游的结论几乎总在最后一行，比整段回溯更适合放进 reason。 */
function lastLine(s) {
  const lines = String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1] : ''
}

/**
 * 从 `scripts/preprocess.py` 的 stdout 里取两个读数。
 *
 * 上游打印的是（缩进两格、全角冒号也可能出现）：
 *   预处理完成：<out>
 *     主体 bbox: (22, 24) - (453, 477)
 *     涂白的边缘墨迹像素: 0
 *
 * **解析失败不报错、置 null**：这两个数只是「这次清洗动了什么」的旁注，
 * 不是可下单判据。为了一个格式变更把整条流水线判红，是用旁注否决主结论。
 * 全程解析不到 ⇒ null（而不是一堆 null 字段），让「没读到」与「读到 0」可区分。
 *
 * @param {string} stdout
 * @returns {{subjectBbox: number[]|null, whitenedPx: number|null}|null}
 */
function parsePreprocessReadout(stdout) {
  const text = String(stdout || '')
  const bbox = text.match(
    /主体\s*bbox\s*[:：]\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*-\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/)
  const white = text.match(/涂白的边缘墨迹像素\s*[:：]\s*(\d+)/)
  if (!bbox && !white) return null
  return {
    subjectBbox: bbox && bbox.slice(1, 5).every((v) => Number.isFinite(Number(v)))
      ? bbox.slice(1, 5).map(Number)
      : null,
    whitenedPx: white ? Number(white[1]) : null,
  }
}

/**
 * 从 `report.txt` 里取「成品尺寸」与「挂环中心」。
 *
 * 上游那两行的实际形态（见 `_tmp/charm-real/final2/report.txt`）：
 *   成品尺寸 : 55.90 x 76.85 mm（--width 55 指主体宽度，成品还含边缘余量）
 *   挂环 : 板内中心 (44.77, 4.00) mm；外形 Ø7.2 / 焊盘 Ø4.5（环壁 0.45）/ 孔 Ø3.6
 *
 * 读不到就返回 null（**不编数字**）：report.txt 的措辞是上游的事，
 * 它一变，正确的行为是「这次不给挂孔提醒」，而不是拿一个默认几何去吓人。
 *
 * @param {string} outDir
 * @returns {{x: number, y: number, width: number, height: number}|null}
 */
function parseReportTab(outDir) {
  let text
  try { text = readFileSync(join(outDir, 'report.txt'), 'utf8') } catch { return null }
  const size = text.match(/成品尺寸\s*[:：]\s*([\d.]+)\s*[x×]\s*([\d.]+)\s*mm/)
  const tab = text.match(/挂环\s*[:：]\s*板内中心\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*mm/)
  if (!size || !tab) return null
  const [width, height, x, y] = [Number(size[1]), Number(size[2]), Number(tab[1]), Number(tab[2])]
  if (![width, height, x, y].every(Number.isFinite)) return null
  return { x, y, width, height }
}

/**
 * 挂孔不在顶部 1/3 时的提醒。
 *
 * 为什么值得一条 warning：`--tab auto` 找的是「轮廓最高点」，外形不对称（帽子 / 歪头 /
 * 紧裁 / 有投影）时最高点会跑到侧下方，挂环落在左下（实测 (14.68, 50.15) mm），
 * 挂起来是歪的 —— 而产物、fabcheck、Drc 全绿，没有任何一步会报错。这个提醒是唯一
 * 会说出「把它挂起来会歪」的地方。
 *
 * 阈值取 H/3：顶部 1/3 是「能挂着不翻」的经验区；比这更靠下的位置，重心已经不对。
 * 提醒里给的是**可以直接抄**的命令（x 取 W/2 保留一位小数、y 建议 7），
 * 而不是「请调整挂孔位置」这种抄不动的话。
 */
function tabWarning(t) {
  if (t.y <= t.height / 3) return null
  const suggest = `${(t.width / 2).toFixed(1)},7`
  return {
    id: 'charm.tab.not_top',
    msg: `挂孔在 y=${t.y} mm（板高 ${t.height}），不在顶部；想挂在顶部用 --tab-xy ${suggest} 重跑（y 取 5~8 之间均可）`,
    detail: { x: t.x, y: t.y, height: t.height },
  }
}

/** 每个阶段失败时，能真正照着做的那一句（不是「请重试」）。 */
function nextActionForStage(stage, charmDir) {
  switch (stage) {
    /*
     * preprocess 失败是唯一一条「可能跟图本身有关」的前置失败：上游跑起来了、读了图、
     * 然后拒绝它（不是标准 PNG/JPG、已损坏、或整张图都被判成边缘墨迹）。处置是
     * 「先确认图片本身，再考虑绕过这一步」—— 绕过时必须显式 `--preprocess=false`，
     * 不能让我们偷偷退回原图（那会把「清洗没跑」变成「清洗跑了但没用」，读者分不清）。
     */
    case 'preprocess':
      return '图片可能不是标准 PNG/JPG 或已损坏；先用 --preprocess=false 试原图，'
        + '确认是图片的问题还是清洗这一步的问题（要保留清洗就换一张导出的 PNG 重试）'
    case 'design':
      return '按 stderr 里的上游提示调参数重跑：--gold-dense 0.7~0.8 或 --line-mode centerline；'
        + '主体不足 200px 的小图会被拒（换清晰原图）；双面参数也可以先去掉 --back-image 试一张'
    case 'export':
      return 'design.json 已产出但转 EDA payload 失败（多半是几何自相交）：先看 report.txt 的形状，'
        + '换 --width / --line-mode 重跑 design 再试；也可以只交付 Gerber 不走 EDA'
    case 'gerber':
      return 'design.json 可读但 Gerber 导出失败：先看 stderrTail 的原始报错，'
        + '换一组参数（--width / --gold-dense）重跑 design 后再导出'
    case 'render':
      return '拟真渲染器（core/render/finish_render.py）没跑成：按 stderr 查 design.json / numpy / Pillow；'
        + '只想先拿旧平涂预览可加 --finish flat；或检查 vendor/.venv 是否完整'
    case 'sync':
      return '在技能目录里手工跑一次 uv sync 看完整回溯（网络/镜像不可达是最常见的）'
    default:
      return `在 ${charmDir} 里手工重跑这一步，看完整回溯后调整参数`
  }
}

/**
 * 阶段失败的信封。**两档，按仓库既有口径（先例：`core/ops.mjs` 的 build）**：
 *
 *   1 = 上游跑起来了、给了非 0 ⇒ **结论为否**：这张图 / 这组参数在 charm 那里没过，
 *       或者转换没产出。这是结果，不是错误。
 *   2 = 根本没跑起来（spawn 失败 ENOENT / 超时 / 取消）⇒ **没能测**。
 *
 * 为什么必须分开：同一个 `1` 在 build 里就表示「流水线跑完但有闸门没过（含导出失败）」，
 * 如果 charm 把「上游拒绝」也写成 2，同一个词在两个操作里意思就不同了，
 * 而调用的处置是相反的（改参数 vs 修环境）。
 */
function stageEnvelope(ctx, rec, r, charmDir) {
  const stderrTail = tail(String((r && (r.err || r.out)) || '').trim(), 800)

  // 「没跑起来」：spawn 失败（code 为 null）、超时、被取消。这三种都归 2。
  if (!r || r.aborted || r.timedOut || r.code === null) {
    const code = r && r.aborted ? 'ABORTED' : r && r.timedOut ? 'TIMEOUT' : 'MEASUREMENT_FAILED'
    const why = r && r.aborted ? '调用被取消，已杀整棵进程树'
      : r && r.timedOut ? `阶段 ${rec.name} 超时，已杀整棵进程树`
        : `阶段 ${rec.name} 根本没起来（命令不可执行 / 不存在）`
    return {
      ...invocationError(code, `${why}${stderrTail ? `：${stderrTail}` : ''}`,
        { stage: rec.name, cmd: rec.cmd, exitCode: rec.exitCode },
        '这是「没能跑」，不是「图不行」；先按 detail 修好可执行文件 / 依赖再重试'),
      stages: ctx.stages,
    }
  }

  // 拟真渲染器自己的退出码约定：2 = 参数/输入/依赖问题（没能测），不是「图被拒」。
  if (rec.name === 'render' && rec.exitCode === 2) {
    return {
      ...invocationError('MEASUREMENT_FAILED',
        `拟真渲染器没能运行（exit 2）${stderrTail ? `：${stderrTail}` : ''}`,
        { stage: rec.name, cmd: rec.cmd, exitCode: rec.exitCode },
        '按上面的原因修渲染器的输入/依赖（numpy / Pillow / design.json）；这不是图被拒'),
      stages: ctx.stages,
    }
  }

  // 上游真的跑了并给了非 0：结论为否。
  return {
    ok: false,
    exitCode: 1,
    at: now(),
    stage: rec.name,
    charmExit: rec.exitCode,
    reason: `上游 charm 的 ${rec.name} 阶段退出码 ${rec.exitCode}`
      + (lastLine(stderrTail) ? `：${lastLine(stderrTail)}` : '（没有输出原因）'),
    stderrTail,
    nextAction: nextActionForStage(rec.name, charmDir),
    charmDir,
    stages: ctx.stages,
  }
}

/**
 * 取消 / 超时优先于任何别的原因：这时候手里的「失败」不是结论，是没测完。
 * 每个 `if (code !== 0)` 分支都先过这一道 —— 否则「用户按了取消」会被写成
 * 「uv 调不通」或「figs 几何有问题」，而两者的处置完全不同。
 */
function interrupted(ctx, rec, r) {
  if (!r || (!r.aborted && !r.timedOut)) return null
  return stageEnvelope(ctx, rec, r, '')
}

// ─────────────────────────────────────────────────────────────────────────────
// 参数
// ─────────────────────────────────────────────────────────────────────────────

const LINE_MODES = ['auto', 'skeleton', 'boundary', 'centerline']
const TABS = ['auto', 'left', 'right', 'none']
/** 表面处理工艺的拟真预览（与 core/render/finish_render.py 的注册表一一对应）。 */
const FINISHES = ['enig', 'hasl', 'osp', 'silver', 'tin', 'flat']
/** 混合表面处理的分配方式：solid = 整板单一工艺（默认，与 v1.1 前行为相同）；auto = 按几何自动分区。 */
const FINISH_SCHEMES = ['solid', 'auto', 'mixed']
/** 表面处理策略：hypothetical（默认，允许混合示意；图带水印）；jlc-standard（本项目的单一表面处理约束；过策略 ≠ 工厂确认可下单）。 */
const FINISH_POLICIES = ['hypothetical', 'jlc-standard']
/** 本仓库自己的拟真渲染器（MIT；不属于上游 GPL 技能目录，不修改 vendor）。 */
const RENDER_SCRIPT = join(REPO, 'core', 'render', 'finish_render.py')

/**
 * `--tab-xy` 的合法形态：`x,y`，两个十进制数（可负、可带小数），逗号两侧空格随意。
 * 与上游 `parse_xy` 的接受面同宽 —— 宽一倍会让我们放过去一个上游必拒的值，
 * 窄一分会把用户抄来的 `32.9, 7` 拦在门外。
 */
const TAB_XY_RE = /^\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?\s*$/

/** 布尔值收三种形态：MCP 传布尔、CLI 传字符串、配置文件传 0/1。 */
function asBool(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  return !/^(false|0|no|off)$/i.test(String(v).trim())
}

/** 数字参数：空 → undefined（用默认值）；给了但不是数 → NaN（由调用点判成 BAD_ARGS）。 */
function asNum(v) {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

/** 枚举参数：空串/未给 → ''（= 不传给上游）；给了非法值 → { bad: true }。 */
function asEnum(v, allowed) {
  if (v === undefined || v === null) return { value: '' }
  const s = String(v).trim()
  if (!s) return { value: '' }
  if (!allowed.includes(s)) return { bad: true, value: s }
  return { value: s }
}

/** 输出目录名里的 slug：小写、非字母数字一律折成 `-`（中文文件名会折成空 → `img`）。 */
function slugOf(p) {
  const base = basename(p).replace(/\.[^.]+$/, '')
  const s = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return s || 'img'
}

const absFrom = (root, p) => (isAbsolute(p) ? p : resolve(root, p))

function isFile(p) {
  try { return existsSync(p) && statSync(p).isFile() } catch { return false }
}

function isDir(p) {
  try { return existsSync(p) && statSync(p).isDirectory() } catch { return false }
}

/** 预清洗产物落在输出目录里（与 design.json / report.txt 同处，便于整目录留档）。 */
const preprocessedPath = (conf) => join(conf.outDir, 'preprocessed.png')

/**
 * `design` 阶段真正吃的输入图。
 *
 * 预清洗开着就吃清洗后的图，**且不看文件在不在**：实跑时 preprocess 阶段退 0 之后
 * 会验产物（缺 / 0 字节 ⇒ MEASUREMENT_FAILED，见 STAGE_OUTPUTS），所以走到 design 时
 * 文件必然存在。dry-run 时它当然还不存在 —— 而计划要显示的正是「真跑会用哪张图」，
 * 拿 `existsSync` 去判会让干跑显示原图、实跑显示清洗图，两者漂开。
 * 换句话说：这里的判据是**配置**，不是**磁盘**；磁盘那一半由 preprocess 的产物校验负责。
 */
const designImageFor = (conf) => (conf.preprocess ? preprocessedPath(conf) : conf.imagePath)

/**
 * 解析并校验参数。**全部校验都在这里做完**：跑一次 design 要几十秒，
 * 为了一个拼错的 `--layers 4` 付这个时间，是最不值得的等待。
 *
 * @returns {{error?: object, conf?: object}}
 */
function parseCharmArgs(args, root) {
  const raw = args && typeof args === 'object' ? args : {}

  const image = typeof raw.image === 'string' ? raw.image.trim() : ''
  if (!image) {
    return {
      error: invocationError('BAD_ARGS', '必须给 image（角色图路径）', { arg: 'image' },
        '把图片路径作为 image 传入，例如：pcb charm --image ./face.png'),
    }
  }
  const imagePath = absFrom(root, image)
  if (!isFile(imagePath)) {
    return {
      error: invocationError('MISSING_INPUT', `输入图片不存在或不是文件：${imagePath}`,
        { image: imagePath, root },
        '检查路径拼写；相对路径按仓库根解析（也接受绝对路径）'),
    }
  }

  const widthRaw = asNum(raw.width)
  if (widthRaw !== undefined && !(widthRaw > 0)) {
    return { error: invocationError('BAD_ARGS', `width 必须是正数（mm）：${raw.width}`, { arg: 'width', value: raw.width }) }
  }
  const width = widthRaw ?? 55

  const layersRaw = asNum(raw.layers)
  const layers = layersRaw ?? 2
  if (layers !== 2 && layers !== 6) {
    return {
      error: invocationError('BAD_ARGS', `layers 只能是 2 或 6：${raw.layers}`, { arg: 'layers', value: raw.layers },
        '2 层（默认，便宜）或 6 层；其它数值上游技能不接受'),
    }
  }

  const goldRaw = asNum(raw['gold-dense'])
  if (goldRaw !== undefined && !(goldRaw > 0 && goldRaw <= 1)) {
    return {
      error: invocationError('BAD_ARGS', `gold-dense 必须在 (0,1] 之间：${raw['gold-dense']}`,
        { arg: 'gold-dense', value: raw['gold-dense'] },
        '默认 0.65；调大 = 保留更多实心金块，调小 = 更细的线'),
    }
  }
  const goldDense = goldRaw ?? 0.65

  let mask = ''
  if (raw.mask !== undefined && raw.mask !== null && String(raw.mask).trim()) {
    const hex = String(raw.mask).trim().replace(/^#/, '')
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        error: invocationError('BAD_ARGS', `mask 必须是 6 位 hex 颜色：${raw.mask}`, { arg: 'mask', value: raw.mask },
          '例如 --mask "#2C4E8A"；不传则让技能按原图推荐'),
      }
    }
    mask = `#${hex.toLowerCase()}`
  }

  // 表面处理工艺（拟真预览）：默认 enig 沉金；flat = 原样保留上游平涂预览。
  let finish = 'enig'
  if (raw.finish !== undefined && raw.finish !== null && String(raw.finish).trim()) {
    const f = String(raw.finish).trim().toLowerCase()
    if (!FINISHES.includes(f)) {
      return {
        error: invocationError('BAD_ARGS', `finish 不在合法枚举里：${raw.finish}`,
          { arg: 'finish', value: raw.finish, allowed: FINISHES },
          `可选：${FINISHES.join(' / ')}（默认 enig 沉金；flat = 旧平涂预览）`),
      }
    }
    finish = f
  }

  // 混合表面处理方案：solid（默认）| auto（finish_zones.py 的通用分区策略）。
  let finishScheme = 'solid'
  if (raw['finish-scheme'] !== undefined && raw['finish-scheme'] !== null && String(raw['finish-scheme']).trim()) {
    const sc = String(raw['finish-scheme']).trim().toLowerCase()
    if (!FINISH_SCHEMES.includes(sc)) {
      return {
        error: invocationError('BAD_ARGS', `finish-scheme 不在合法枚举里：${raw['finish-scheme']}`,
          { arg: 'finish-scheme', value: raw['finish-scheme'], allowed: FINISH_SCHEMES },
          `可选：${FINISH_SCHEMES.join(' / ')}（默认 solid 整板单一工艺；auto = 同一块板上按几何自动混用多种工艺）`),
      }
    }
    finishScheme = sc
  }
  if (finishScheme !== 'solid' && finish === 'flat') {
    return {
      error: invocationError('BAD_ARGS', '--finish flat 只能配 --finish-scheme solid（旧平涂不重绘，不能分区）',
        { arg: 'finish-scheme', value: finishScheme, finish }),
    }
  }

  // 显式分区文件（可选）：{zones:[{finish, name?, polygons:[[[x,y],...]]}]}，先出现的优先。
  let zonesFile = ''
  if (raw['zones-file'] !== undefined && raw['zones-file'] !== null && String(raw['zones-file']).trim()) {
    zonesFile = absFrom(root, String(raw["zones-file"]).trim())
    if (!isFile(zonesFile)) {
      return {
        error: invocationError('NOT_FOUND', `zones 文件不存在：${zonesFile}`, { arg: 'zones-file', value: raw['zones-file'] },
          '给一个 {zones:[{finish, polygons}]} 的 JSON 文件；不传则只有 --finish-scheme auto 的自动分区'),
      }
    }
  }

  // 工艺策略：嘉立创标准打样整板只接一种表面处理；mixed/auto 只能配 hypothetical（示意、带水印）。
  let finishPolicy = 'hypothetical'
  if (raw['finish-policy'] !== undefined && raw['finish-policy'] !== null && String(raw['finish-policy']).trim()) {
    const po = String(raw['finish-policy']).trim().toLowerCase()
    if (!FINISH_POLICIES.includes(po)) {
      return {
        error: invocationError('BAD_ARGS', `finish-policy 不在合法枚举里：${raw['finish-policy']}`,
          { arg: 'finish-policy', value: raw['finish-policy'], allowed: FINISH_POLICIES },
          `可选：${FINISH_POLICIES.join(' / ')}（默认 hypothetical 示意；jlc-standard = 只接受整板单一工艺）`),
      }
    }
    finishPolicy = po
  }
  if (finishPolicy === 'jlc-standard' && (finishScheme !== 'solid' || zonesFile)) {
    return {
      error: invocationError('BAD_ARGS',
        '本项目 jlc-standard 表面处理约束（依据嘉立创标准打样的公开说明：官方帮助写明金手指只在选 ENIG 时镀金、选 HASL 则为锡；官方问答回复不支持局部喷锡保护后再镀金）'
        + '要求整板只分配一种表面处理：--finish-policy jlc-standard 不能配 mixed/auto/--zones-file。'
        + '这是本项目的策略检查，工厂是否开放你选的工艺/层数档位以下单页为准；本工具不核验工厂能力。',
        { arg: 'finish-policy', value: finishPolicy, 'finish-scheme': finishScheme }),
    }
  }
  if (finish === 'flat' && zonesFile) {
    return {
      error: invocationError('BAD_ARGS', '--finish flat 不能配 --zones-file（旧平涂不重绘，不能分区）',
        { arg: 'zones-file', value: raw['zones-file'], finish }),
    }
  }
  // 仅渲染用的阻焊色覆盖（不改 Gerber）；缺省跟随 --mask / design.json 的 mask_hex。
  let maskColor = ''
  if (raw['mask-color'] !== undefined && raw['mask-color'] !== null && String(raw['mask-color']).trim()) {
    const hex = String(raw['mask-color']).trim().replace(/^#/, '')
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        error: invocationError('BAD_ARGS', `mask-color 必须是 6 位 hex 颜色：${raw['mask-color']}`,
          { arg: 'mask-color', value: raw['mask-color'] },
          '例如 --mask-color "#2C4E8A"；它只影响拟真预览的阻焊底色，不改 Gerber'),
      }
    }
    maskColor = `#${hex.toLowerCase()}`
  }

  const lineMode = asEnum(raw['line-mode'], LINE_MODES)
  if (lineMode.bad) {
    return {
      error: invocationError('BAD_ARGS', `line-mode 不在合法枚举里：${lineMode.value}`,
        { arg: 'line-mode', value: lineMode.value, allowed: LINE_MODES },
        '可选：auto / skeleton / boundary / centerline；不传 = 不干预（技能自己诊断）'),
    }
  }

  const tab = asEnum(raw.tab, TABS)
  if (tab.bad) {
    return {
      error: invocationError('BAD_ARGS', `tab 不在合法枚举里：${tab.value}`,
        { arg: 'tab', value: tab.value, allowed: TABS }),
    }
  }

  /*
   * `--tab-xy`：钉死挂环中心（mm，原点 = 图片左上角，y 向下）。
   *
   * 为什么需要它：上游的 `--tab auto` 是「找轮廓最高点放挂环」，外形不对称时
   * （帽子 / 歪头 / 侧脸 / 紧裁）最高点不在正中，挂环会偏到一侧（实测偏到左下
   * (14.68, 50.15) mm），挂起来是歪的。上游文档的推荐做法就是拿 `--tab-xy` 钉住。
   *
   * 为什么和 `--tab` 的 left/right/none **互斥**：auto/left/right/none 是「让上游按
   * 规则自己选位置」，tab-xy 是「我已经算好了，别猜」。两者同时给时上游会以一个
   * 优先级静默覆盖另一个 —— 用户写下的那条被丢掉，而结果看起来完全正常。
   * 本仓库对「静默忽略你明确说的那句话」一律报错（同 discoverSkill 的显式路径策略）。
   * `--tab auto` 与 tab-xy 同给不算冲突：auto 本来就是默认值，我们只是不再显式传它。
   */
  let tabXy = ''
  if (raw['tab-xy'] !== undefined && raw['tab-xy'] !== null && String(raw['tab-xy']).trim()) {
    const rawXy = String(raw['tab-xy']).trim()
    if (!TAB_XY_RE.test(rawXy)) {
      return {
        error: invocationError('BAD_ARGS', `tab-xy 格式不对（要 "x,y"，单位 mm）：${rawXy}`,
          { arg: 'tab-xy', value: rawXy },
          '合法写法例如 --tab-xy 32.9,7（水平 32.9mm、从图片顶边往下 7mm）'),
      }
    }
    tabXy = rawXy.replace(/\s+/g, '')
    if (tab.value && tab.value !== 'auto') {
      return {
        error: invocationError('BAD_ARGS',
          `tab 与 tab-xy 互斥（tab=${tab.value} 是让上游自己选位置，tab-xy 是你已经算好的位置）：二选一`,
          { arg: 'tab-xy', value: tabXy, tab: tab.value },
          '要自己钉住挂孔就只给 --tab-xy 32.9,7；要让上游按规则选就只给 --tab left|right|none 或都不用'),
      }
    }
  }

  let backImage = ''
  if (typeof raw['back-image'] === 'string' && raw['back-image'].trim()) {
    backImage = absFrom(root, raw['back-image'].trim())
    if (!isFile(backImage)) {
      return {
        error: invocationError('MISSING_INPUT', `背面图不存在或不是文件：${backImage}`,
          { 'back-image': backImage }, '检查路径拼写；不给则背面同坐标复制正面（不镜像）'),
      }
    }
  }

  const gerber = asBool(raw.gerber, true)
  // fabcheck 读的是 Gerber.zip；没有 Gerber 就没有可下单判定，所以它只能跟着 gerber 走。
  const wantFabcheck = asBool(raw.fabcheck, true)
  const push = asBool(raw.push, false)
  /*
   * 预清洗（默认**开**）。为什么默认开：真跑一张从网上抓来的角色图，左下角的
   * 灰色投影/水印会被当成主体描进金层 —— 板子多出一块「影子板」，挂孔也随之跑偏。
   * 上游 `scripts/preprocess.py` 已经用连通域把与主体分离的边缘墨迹涂白（实测
   * 涂白 0 像素 = 原图本来就干净，是幂等无害的），所以「默认开」比「让人先踩一次坑
   * 再回来加开关」正确。要拿原图直接跑（已手工清洗过的 PNG）用 --preprocess=false。
   */
  const preprocess = asBool(raw.preprocess, true)
  const cliPath = typeof raw['cli-path'] === 'string' ? raw['cli-path'].trim() : ''
  const project = typeof raw.project === 'string' ? raw.project.trim() : ''

  const outRaw = typeof raw.out === 'string' ? raw.out.trim() : ''
  const outDir = outRaw
    ? absFrom(root, outRaw)
    : join(root, 'out', `charm-${slugOf(imagePath)}-${stamp()}`)
  if (existsSync(outDir) && !isDir(outDir)) {
    return {
      error: invocationError('NOT_A_DIR', `out 已存在且不是目录：${outDir}`, { out: outDir },
        '换一个输出目录，或把那个同名文件挪走'),
    }
  }

  return {
    conf: {
      imagePath,
      outDir,
      width,
      layers,
      goldDense,
      mask,
      finish,
      finishScheme,
      finishPolicy,
      zonesFile,
      maskColor,
      lineMode: lineMode.value,
      backImage,
      tab: tab.value,
      tabXy,
      preprocess,
      gerber,
      fabcheck: wantFabcheck && gerber,
      fabcheckSkipped: wantFabcheck && !gerber,
      push,
      clear: asBool(raw.clear, false),
      project,
      cliPath,
      charmDirArg: typeof raw['charm-dir'] === 'string' ? raw['charm-dir'].trim() : '',
      install: asBool(raw.install, false),
      // 默认关（= 保持上游默认的「肤色打白油」）。卡通角色那片奶油色肚子/脸如果被印成
      // 一大块白油，预览上会像挖空；这个开关把它改归「无铜浅色」（透基材底色），
      // 视觉上就是一层浅色阻焊，实测白油面积 218 → 14 mm²。
      noSkinSilk: asBool(raw['no-skin-silk'], false),
      dryRun: asBool(raw['dry-run'], false),
    },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 技能目录：发现 / 安装 / 版本
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 判定一个目录「是技能目录」：两个文件同时存在。
 * 只看其中一个是错的 —— `pyproject.toml` 在无数 Python 项目里都有，
 * `scripts/pcb_charm.py` 才是这个技能的本体，两者同时在场才算装对了。
 */
function looksLikeSkillDir(dir) {
  return isFile(join(dir, 'scripts', 'pcb_charm.py')) && isFile(join(dir, 'pyproject.toml'))
}

/**
 * 按固定优先级发现技能目录：显式参数 > 环境变量 > 仓库内 vendor > 用户 skills 目录。
 *
 * **显式给出的路径不许静默回退。** 设了 `PCB_CHARM_DIR=/nonexistent` 却去用 vendor 里的副本，
 * 等于把用户明确说的那句话丢掉 —— 而「静默忽略了参数但看起来一切正常」正是本仓库最反对的
 * 一类宽容（参见 CLI 里 `--dry` 被吞进 `allowPartial` 的那次事故）。所以只要显式路径存在
 * 但不是技能目录，就直接报 `broken`，由调用方决定给不给 `--install` 这条出路。
 *
 * `searched` 一定要带回去：找不到时，「我试过哪几处」比「没找到」有用得多。
 */
function discoverSkill(root, explicitDir, opt = {}) {
  const explicit = []
  if (explicitDir) explicit.push({ dir: absFrom(root, explicitDir), source: '--charm-dir' })
  if (process.env.PCB_CHARM_DIR && !opt.ignoreEnv) {
    explicit.push({ dir: absFrom(root, process.env.PCB_CHARM_DIR), source: 'PCB_CHARM_DIR' })
  }
  const fallback = [
    { dir: join(root, 'vendor', 'anime-pcb-charm'), source: 'vendor' },
    // 用户自己按 DSH 技能目录装的现场：用 homedir 拼，绝不写死某台机器的用户名。
    { dir: join(homedir(), '.dsh', 'skills', 'anime-pcb-charm'), source: 'home' },
  ]
  const searched = []
  for (const c of [...explicit, ...fallback]) if (!searched.includes(c.dir)) searched.push(c.dir)

  for (const c of explicit) {
    if (looksLikeSkillDir(c.dir)) return { dir: c.dir, source: c.source, broken: null, searched }
    return { dir: null, source: '', broken: c, searched }
  }
  for (const c of fallback) {
    if (looksLikeSkillDir(c.dir)) return { dir: c.dir, source: c.source, broken: null, searched }
  }
  return { dir: null, source: '', broken: null, searched }
}

/** 技能版本：唯一真源是它自己的 `pyproject.toml`（不猜、不写死）。 */
function charmVersion(dir) {
  try {
    const toml = readFileSync(join(dir, 'pyproject.toml'), 'utf8')
    const m = toml.match(/^version\s*=\s*"([^"]+)"/m)
    return m ? m[1] : '0.0.0-unknown'
  } catch {
    return '0.0.0-unknown'
  }
}

const installTarget = (root) => join(root, 'vendor', 'anime-pcb-charm')

// ─────────────────────────────────────────────────────────────────────────────
// 计划：dry-run 打印的就是真跑会执行的那串（同一份函数）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 构建阶段计划。**dry-run 与执行共用这里**，所以计划不可能与实跑漂开。
 *
 * @param {object} conf 解析后的参数
 * @param {string} charmDir 技能目录（可能尚不存在：`--install` 的预演）
 */
function buildStagePlan(conf, charmDir) {
  const scripts = join(charmDir, 'scripts')
  const pc = join(scripts, 'pcb_charm.py')
  const plan = []

  /*
   * 依赖自愈：`.venv` 在就跳过，不在就先同步一次。
   *
   * 为什么运行期一律 `--no-sync`：`uv run` 默认每次都校验/解析锁文件，会重复联网。
   * 同步只该发生一次 —— 在这里。手工 clone 后没跑过 `uv sync` 的现场也能自己站起来，
   * 而不是让用户去读一条 ImportError 回溯。
   */
  plan.push({
    name: 'sync',
    cmd: 'uv',
    argv: ['sync'],
    cwd: charmDir,
    timeoutMs: T.sync,
    conditional: '只当 .venv 缺失时执行（运行期其余 uv 调用一律 --no-sync，不同步就不重复联网）',
  })

  /*
   * 预清洗：先去掉与主体不连通的边缘墨迹（投影 / 水印 / logo），再交给 design。
   *
   * 为什么不能省（哪怕默认只多花几秒）：不清洗时那些边缘小块会被当成主体的一部分，
   * 板框跟着长出一块「影子板」，挂孔位置也随之偏移。而这是**默认行为**，
   * 不是用户显式选择的参数 —— 一个默认就错的流水线，跑得再快也没用。
   * 超时沿用 export 的 5 分钟：这一步只是连通域 + 涂白，比 design 轻一个量级。
   */
  if (conf.preprocess) {
    plan.push({
      name: 'preprocess',
      cmd: 'uv',
      argv: ['run', '--no-sync', 'python', join(scripts, 'preprocess.py'),
        conf.imagePath, '-o', preprocessedPath(conf)],
      cwd: charmDir,
      timeoutMs: T.export,
    })
  }

  const designArgv = [
    'run', '--no-sync', 'python', pc, 'design', designImageFor(conf),
    '-o', conf.outDir,
    '--width', String(conf.width),
    '--layers', String(conf.layers),
  ]
  if (conf.mask) designArgv.push('--mask', conf.mask)
  designArgv.push('--gold-dense', String(conf.goldDense))
  if (conf.lineMode) designArgv.push('--line-mode', conf.lineMode)
  if (conf.backImage) designArgv.push('--back-image', conf.backImage)
  /*
   * tab-xy 与 tab 二选一：给了坐标就**不再**传 `--tab`（连默认的 `auto` 也不传）。
   * auto 是「让上游找最高点」，tab-xy 是「我已经算好了」；两个一起给，上游只能用其中
   * 一个，另一个被静默丢弃 —— 而读者从命令串上看不出谁赢。所以在这里就把它们分岔。
   * 未给 tab-xy 时如果用户没提挂环（conf.tab === ''），也不补 `--tab auto`：
   * 多传一个上游默认值不是信息，还会把「用户没提」伪装成「用户选了 auto」。
   */
  if (conf.tabXy) designArgv.push('--tab-xy', conf.tabXy)
  else if (conf.tab) designArgv.push('--tab', conf.tab)
  if (conf.noSkinSilk) designArgv.push('--no-skin-silk')
  /*
   * 上游 design 的 --finish 只认 enig / osp 两值。拟真渲染工艺映射：
   *   enig / flat → 不传（上游默认 enig，保持现有默认计划不变）
   *   osp / hasl / silver / tin → 传 osp：走「非沉金 / 裸开窗」口径，
   *   避免上游按沉金券口径写说明；design.json 的 finish 会记 osp（上游两值模型的限制），
   *   charm.json 的 finish.id 才是用户选的工艺。
   */
  if (conf.finish && conf.finish !== 'enig' && conf.finish !== 'flat') designArgv.push('--finish', 'osp')
  plan.push({ name: 'design', cmd: 'uv', argv: designArgv, cwd: charmDir, timeoutMs: T.design })

  plan.push({
    name: 'export',
    cmd: 'uv',
    argv: ['run', '--no-sync', 'python', join(scripts, 'export_eda.py'),
      join(conf.outDir, 'design.json'), '-o', join(conf.outDir, 'eda_payload.json')],
    cwd: charmDir,
    timeoutMs: T.export,
  })

  if (conf.gerber) {
    plan.push({
      name: 'gerber',
      cmd: 'uv',
      argv: ['run', '--no-sync', 'python', pc, 'gerber',
        join(conf.outDir, 'design.json'), '-o', conf.outDir, '--name', 'charm'],
      cwd: charmDir,
      timeoutMs: T.gerber,
    })
  }

  /*
   * 拟真表面处理渲染：读 design.json 几何，覆盖上游平涂 preview_front/back/real.png，
   * 写 finish.json。放在 gerber 之后、fabcheck 之前；即使 gerber=false 也执行。
   */
  const renderArgv = ['run', '--no-sync', 'python', RENDER_SCRIPT,
    '--design', join(conf.outDir, 'design.json'), '--out-dir', conf.outDir,
    '--finish', conf.finish || 'enig', '--quiet']
  if (conf.maskColor) renderArgv.push('--mask-color', conf.maskColor)
  if (conf.finishScheme && conf.finishScheme !== 'solid') renderArgv.push('--finish-scheme', conf.finishScheme)
  if (conf.zonesFile) renderArgv.push('--zones-file', conf.zonesFile)
  if (conf.finishPolicy) renderArgv.push('--finish-policy', conf.finishPolicy)
  // 本轮运行 token：写进回执 runId；之后 collectOutputs 只收 runId 对得上的回执（证明「本轮运行写的」）。
  // 不进种子、不影响画面；每次 charm 调用/每次 plan 构建都生成新的。
  const renderRunId = randomUUID()
  renderArgv.push('--run-id', renderRunId)
  plan.push({ name: 'render', cmd: 'uv', argv: renderArgv, cwd: charmDir, timeoutMs: T.render, runId: renderRunId })

  if (conf.fabcheck) {
    plan.push({
      name: 'fabcheck',
      cmd: nodeBin(),
      argv: [join(conf.root || ROOT, 'cli', 'pcb.mjs'), 'fabcheck', conf.outDir],
      cwd: conf.root || ROOT,
      timeoutMs: T.fabcheck,
    })
  }

  if (conf.push) {
    const argv = ['--payload', join(conf.outDir, 'eda_payload.json'),
      '--merge', '15', '--batch', '2', '--layers', String(conf.layers)]
    if (conf.clear) argv.push('--clear', '--yes')
    if (conf.project) argv.push('--new-project', conf.project)
    if (conf.cliPath) argv.push('--cli', conf.cliPath)
    plan.push({
      name: 'push',
      cmd: nodeBin(),
      argv: [join(charmDir, 'scripts', 'push_eda.js'), ...argv],
      cwd: charmDir,
      timeoutMs: T.push,
    })
  }

  return plan
}

/** dry-run 的可读形式：一条一行，条件阶段带注释（不做任何探活、不写盘）。 */
function planLines(plan) {
  return plan.map((s) => (s.conditional ? `${fmtCmd(s.cmd, s.argv)}   # ${s.conditional}` : fmtCmd(s.cmd, s.argv)))
}

// ─────────────────────────────────────────────────────────────────────────────
// 产物适配：空钢网层 / Gerber.zip / board-manifest.json
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 每个阶段**必须**留下的文件。上游退 0 可以是「跑完了但什么都没写」
 * （假技能实测：`export_eda.py` 退 0 却不写 payload），所以「退出码为 0」不能当成交付。
 */
const STAGE_OUTPUTS = Object.freeze({
  /*
   * preprocess 的产物必须进这张表：它退 0 却一张图都没写（磁盘满 / 路径奇怪 / 上游
   * 版本把 `-o` 改了）时，design 会拿原图继续跑 —— 于是「清洗没生效」被静默降级成
   * 「这次不清洗」，而那正是这个开关存在的唯一理由。所以缺产物 ⇒ 2（MEASUREMENT_FAILED），
   * 与 design 的产物校验同一口径。
   */
  preprocess: ['preprocessed.png'],
  design: ['design.json', 'preview_front.png', 'report.txt'],
  export: ['eda_payload.json'],
  gerber: ['charm-Gerber.zip'],
  render: ['preview_front.png', 'preview_back.png', 'preview_real.png', 'finish.json'],
})

/**
 * 校验某阶段该产出的文件真的存在且非空。
 * @returns {{expected: string[], missing: string[]}}
 */
function checkStageOutputs(stage, outDir) {
  const expected = STAGE_OUTPUTS[stage] || []
  const missing = expected.filter((name) => {
    const f = join(outDir, name)
    try { return !(existsSync(f) && statSync(f).size > 0) } catch { return true }
  })
  return { expected, missing }
}

/** 「上游退 0 但没写产物」⇒ 2（没能测）。它不是「图不行」，也不该让下游拿着 null 继续跑。 */
function missingOutputsEnvelope(ctx, stage, outDir, check) {
  return {
    ...invocationError('MEASUREMENT_FAILED',
      `阶段 ${stage} 退 0 但没有留下它该产出的文件：缺 ${check.missing.join('、')}`,
      { stage, expected: check.expected, missing: check.missing, dir: outDir },
      '上游退 0 却没写产物：看该阶段的 stdout/stderr 与磁盘权限（写盘失败时它常常只是打一行警告）'),
    dir: outDir,
    stages: ctx.stages,
  }
}

/**
 * Gerber 产物适配（`gerber` 为真时必做）。
 *
 * ① 缺钢网层 → 补一个合法空 GTP 并**自证条目已在包里**（回读 `zipList`）；
 * ② 复制成 `Gerber.zip`（fabcheck 只认这个名字）；
 * ③ 落 `board-manifest.json`，把「0 器件因此没有 BOM/PnP/网表/贴片图」写成可审计声明。
 *
 * 为什么不硬失败在「没钢网层」：那是该板类的固有属性。真正的风险是**静默少一层**，
 * 而 fabcheck 分不清「板类不需要」与「导出漏了」—— 所以补层 + 声明，两件事一起做。
 *
 * **判据只看 zip 里的条目，不看目录里有没有同名文件。** 曾经（2026-12-11 复核实测）
 * 目录里预置一个 `Gerber_TopSteelPaste.GTP`、而 zip 里没有，代码就跳过补包 ⇒
 * fabcheck 退 1 报 `gerber.layer.missing` —— 一个假阻断，正好是这段代码自称要防的
 * 「静默少层」。目录文件只作参考（它甚至可能是上一次留下的残渣）。
 */
function adaptGerber(ctx, conf, compat) {
  const outDir = conf.outDir
  const srcZip = join(outDir, 'charm-Gerber.zip')
  if (!isFile(srcZip)) {
    return { error: `Gerber 阶段没有产出 ${srcZip}（结果不可交付）` }
  }

  const noteParts = []
  let entries
  try {
    entries = zipList(srcZip)
  } catch (e) {
    // 读不出结构 = 我们的适配层没法判断缺不缺层 ⇒ 2（不是「图不行」）。
    return { error: `读不出 ${srcZip} 的 zip 结构：${(e && e.message) || e}` }
  }
  const hasPasteInZip = entries.some((n) => /\.G(T|B)P$/i.test(n))

  if (hasPasteInZip) {
    noteParts.push('Gerber 包里本来就有钢网层条目，未改动')
  } else {
    const gtpPath = join(outDir, GTP_NAME)
    writeFileSync(gtpPath, GTP_HEADER, 'utf8')
    let added
    try {
      // 幂等：条目已在包里就不会走到这里（上面已判过），重跑同目录仍是 1 条。
      added = zipAppend(srcZip, GTP_NAME, Buffer.from(GTP_HEADER, 'utf8'))
    } catch (e) {
      return { error: `补钢网层失败（写 zip 时出错）：${(e && e.message) || e}` }
    }
    // **有兜底就必须自证**：写完再读一次，确认条目真的在包里。
    const readback = added.entries.includes(GTP_NAME)
    if (!readback) {
      return { error: `补钢网层后回读不到 ${GTP_NAME}（自证失败，包仍是缺层状态）` }
    }
    compat.addedLayers = ['GTP']
    noteParts.push('钢网层为空是 0 器件装饰板的固有属性（不是漏导出），'
      + `用纯 Node 写入了合法空 ${GTP_NAME}（无外部命令）并回读自证条目在包内`)
  }

  // fabcheck 只认 `Gerber.zip`：上游产出的名字是 `charm-Gerber.zip`。
  copyFileSync(srcZip, join(outDir, 'Gerber.zip'))
  // 改名后的副本也要能读出条目 —— 一个复制坏的包会让 fabcheck 报「解析失败」，
  // 那个结论跟真实原因（复制/磁盘）毫无关系。
  const copied = zipList(join(outDir, 'Gerber.zip'))
  if (copied.length !== entries.length + (hasPasteInZip ? 0 : 1)) {
    return { error: `Gerber.zip 副本条目数不对（${copied.length}），复制可能不完整` }
  }
  compat.renamedGerberZip = true
  noteParts.push('charm-Gerber.zip 已复制为 Gerber.zip（fabcheck 只认这个文件名）')

  writeFileSync(join(outDir, 'board-manifest.json'), JSON.stringify({
    schemaVersion: 1,
    boardClass: 'decorative',
    declaredAbsent: ['bom', 'pnp', 'netlist', 'board_pdf', 'testpoints'],
    rationale: '0 器件装饰挂件：没有 BOM / PnP / 网表 / 贴片图；钢网层为空是该板类固有属性（不是漏导出），'
      + '随包补了一个合法空 GTP 并在 charm.json 里记明。',
  }, null, 2) + '\n', 'utf8')

  compat.note = noteParts.join('；')
  return { ok: true }
}

/** 产物清单：存在的给绝对路径，没产出的给 null —— 「空字符串」会被读成「产出但路径为空」。 */
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

/**
 * 读 out-dir 的 finish.json，并校验它与同目录 design.json 的绑定（inputSha256）。
 * 明确三态，不把「缺失」和「坏了/对不上」混成 null：
 *   { state: 'missing' }                         —— 文件不存在（例如只跑到上游 design、没有 render）
 *   { state: 'invalid', reason }                 —— 存在但坏 JSON / 结构不对 / 设计哈希对不上 / design.json 缺
 *   { state: 'valid', receipt }                  —— 结构合法且绑定当前 design.json
 * 注意：valid 只证明「这组文件与一份绑定当前 design 字节的回执自洽」，**不**证明它是本轮运行写的；
 * 本轮身份由 runId（charm 生成、传给渲染器写进回执、收集时核对）建立。
 */
export function readFinishReceipt(outDir) {
  const fp = join(outDir, 'finish.json')
  // 只有「路径根本不存在」才是 missing；存在但不是普通文件（目录等）是 invalid，不能借兼容开关放行
  let exists = false
  try { exists = existsSync(fp) } catch { exists = true }
  if (!exists) return { state: 'missing' }
  if (!isFile(fp)) return { state: 'invalid', reason: 'finish.json 存在但不是普通文件（目录/不可读）' }
  let fin
  try {
    fin = JSON.parse(readFileSync(fp, 'utf8'))
  } catch (e) { return { state: 'invalid', reason: `finish.json 不是合法 JSON：${e.message}` } }
  if (!fin || typeof fin !== 'object' || Array.isArray(fin)) return { state: 'invalid', reason: 'finish.json 顶层不是对象' }
  if (!fin.outputs || typeof fin.outputs !== 'object' || Array.isArray(fin.outputs)) return { state: 'invalid', reason: 'finish.json.outputs 不是对象' }
  if (!SHA256_HEX_RE.test(String(fin.inputSha256 || ''))) return { state: 'invalid', reason: 'finish.json.inputSha256 不是 64 位 hex' }
  const designFile = join(outDir, 'design.json')
  if (!isFile(designFile)) return { state: 'invalid', reason: '同目录缺 design.json，无法核对回执绑定' }
  try {
    const designSha = createHash('sha256').update(readFileSync(designFile)).digest('hex')
    if (designSha !== String(fin.inputSha256).toLowerCase()) return { state: 'invalid', reason: 'design.json 的 sha256 与回执 inputSha256 不一致' }
  } catch (e) { return { state: 'invalid', reason: `读 design.json 失败：${e.message}` } }
  return { state: 'valid', receipt: fin }
}

/**
 * 收集 out-dir 的产物清单：存在的给绝对路径，没产出的给 null。
 *
 * 契约（v1.5 起，窄而明确）：
 *  - 回执 valid：三张主预览（front/back/real）与分区派生产物（zones/zonesBack/zonesJson）**都**按回执条目校验：
 *    条目必须是对象、file 必须等于约定文件名、sha256 必须是 64 位 hex 且与磁盘字节一致；缺条目/坏条目一律 null。
 *  - 回执 invalid（坏 JSON/结构不对/设计哈希不符/缺 design）：主预览与派生产物**全部 null**（校验失败不放宽信任）。
 *  - 回执 missing：默认也全部 null；仅当调用方显式传 `allowWithoutReceipt: true`（兼容旧 out-dir / 只跑上游的
 *    调用方）时，主预览退回「存在即可」的 p(name)，派生产物仍为 null。
 *  - `expectedRunId`：给出非空值时要求回执 `runId` 与之相等，否则视为 invalid（用于证明「本轮运行写的」）；
 *    该要求优先于 `allowWithoutReceipt`：没有回执就没有运行身份凭据，兼容开关不能绕过它。
 *  - 其余文件（design/preprocess/report/eda/gerber 等）不由渲染回执管辖，仍按存在性给出。
 */
export function collectOutputs(outDir, opts = {}) {
  const { allowWithoutReceipt = false, expectedRunId = null } = opts || {}
  const p = (name) => {
    const f = join(outDir, name)
    return isFile(f) ? f : null
  }
  const res = readFinishReceipt(outDir)
  let fin = res.state === 'valid' ? res.receipt : null
  const requireRunId = expectedRunId !== null && expectedRunId !== undefined && String(expectedRunId) !== ''
  if (requireRunId) {
    // 运行身份要求优先：给出非空 expectedRunId 时，回执缺失/非法/runId 不符一律视为 invalid，
    // allowWithoutReceipt 不能覆盖它（没有回执就没有运行身份凭据）。
    if (res.state === 'missing') { res.state = 'invalid'; res.reason = '调用方要求本轮 runId，但没有 finish.json' }
    if (fin && String(fin.runId || '') !== String(expectedRunId)) { fin = null; res.state = 'invalid'; res.reason = '回执 runId 与本轮 token 不一致（不是本轮写的）' }
  }
  const verified = (name, key) => {
    const f = p(name)
    if (!f || !fin) return null
    const ent = fin.outputs[key]
    if (!ent || typeof ent !== 'object' || Array.isArray(ent)) return null
    if (ent.file !== name) return null
    if (!SHA256_HEX_RE.test(String(ent.sha256 || ''))) return null
    try {
      const actual = createHash('sha256').update(readFileSync(f)).digest('hex')
      return actual === String(ent.sha256).toLowerCase() ? f : null
    } catch { return null }
  }
  const main = (name, key) => {
    if (fin) return verified(name, key)
    if (res.state === 'missing' && allowWithoutReceipt) return p(name)
    return null
  }
  return {
    // 预清洗产物：关掉 preprocess 时它不存在 ⇒ null（不是空串，见上面的注释）。
    preprocessedImage: p('preprocessed.png'),
    design: p('design.json'),
    previewFront: main('preview_front.png', 'front'),
    previewBack: main('preview_back.png', 'back'),
    previewReal: main('preview_real.png', 'real'),
    previewZones: verified('preview_zones.png', 'zones'),
    previewZonesBack: verified('preview_zones_back.png', 'zonesBack'),
    finish: p('finish.json'),
    zonesJson: verified('zones.json', 'zonesJson'),
    upstreamPreviews: p('upstream_previews.json'),
    report: p('report.txt'),
    edaPayload: p('eda_payload.json'),
    gerberZip: p('Gerber.zip'),
    manifest: p('board-manifest.json'),
  }
}

/** 上游平涂三图的名字（与 finish_render.py 的 outputs 键一一对应）。 */
const UPSTREAM_PREVIEWS = [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]

/**
 * design 阶段开始前把 out-dir 里已有的这三张预览 + 旧来源清单移进隐藏备份目录。
 * 这样 design 之后还留在根目录的三图只可能是本轮 design 写出的；旧图即便 mtime 很新也不会被当成本轮来源。
 * 返回 { dir, moved: [{name, from, to}], failed: [name] }。
 */
export function isolateUpstreamPreviews(outDir) {
  const dir = join(outDir, `.upstream_old_${process.pid}_${Date.now()}`)
  const rec = { dir, moved: [], failed: [] }
  try { unlinkSync(join(outDir, 'upstream_previews.json')) } catch { /* 本来就没有 */ }
  for (const [, name] of UPSTREAM_PREVIEWS) {
    const from = join(outDir, name)
    if (!isFile(from)) continue
    try {
      mkdirSync(dir, { recursive: true })
      const to = join(dir, name)
      renameSync(from, to)
      rec.moved.push({ name, from, to })
    } catch { rec.failed.push(name) }
  }
  return rec
}

/**
 * design 失败/缺产物时尝试把备份里的旧图移回根目录。**不保证完整恢复旧状态**：
 *  - 成功移回的项：备份里的副本被 rename 走（备份目录里不再有它）。
 *  - 恢复失败项（renameSync 抛错）：旧字节仍留在备份目录里，**保留备份不删**，返回 {name, backup, error}。
 *  - 冲突项（根目录已有同名新文件，例如 design 部分写出 front 后失败）：不覆盖新文件，**保留备份里的旧图**，返回 {name, backup, reason}。
 *  - 只有「全部移回成功、没有失败/冲突」时才删掉空备份目录。
 * 返回 { restored: [name], failed: [{name, backup, error}], conflicts: [{name, backup, reason}], backupDir }。
 * 旧来源清单（upstream_previews.json）保持撤销，不随文件恢复（可能与混合目录不符）。
 */
export function restoreUpstreamPreviews(outDir, rec, deps = {}) {
  // deps 仅供测试注入 rename 失败（默认用真实 fs）
  const rename = deps.rename || renameSync
  const exists = deps.exists || existsSync
  const rmdir = deps.rmdir || rmdirSync
  const out = { restored: [], failed: [], conflicts: [], backupDir: rec && rec.dir ? rec.dir : null }
  if (!rec) return out
  for (const m of rec.moved) {
    if (exists(m.from)) {
      out.conflicts.push({ name: m.name, backup: m.to, reason: '根目录已有同名新文件（design 部分写出后失败）；保留旧备份，不覆盖新文件' })
      continue
    }
    try {
      if (exists(m.to)) { rename(m.to, m.from); out.restored.push(m.name) }
    } catch (e) {
      out.failed.push({ name: m.name, backup: m.to, error: `${e.name || 'Error'}: ${e.message}` })
    }
  }
  // 仅当没有失败/冲突且备份目录已空时才移除目录；否则保留备份路径供人工恢复
  if (!out.failed.length && !out.conflicts.length) {
    try { rmdir(rec.dir) } catch { /* 非空或已不存在 */ }
    out.backupDir = exists(rec.dir) ? rec.dir : null
  }
  return out
}

/** 把恢复结果写成一行人类可读的诊断（stderr 用）。无失败/冲突时返回空串。 */
export function describeRestore(res) {
  if (!res || (!res.failed.length && !res.conflicts.length)) return ''
  const parts = []
  for (const f of res.failed) parts.push(`${f.name} 恢复失败（${f.error}；旧字节保留在 ${f.backup}）`)
  for (const c of res.conflicts) parts.push(`${c.name} 冲突（${c.reason}；旧字节保留在 ${c.backup}）`)
  return `旧平涂预览未能全部恢复到根目录：${parts.join('；')}。备份目录保留在 ${res.backupDir}，需要旧图时请手动取回。`
}

/** 丢弃备份（design 成功后旧平涂三图已过时）；只删备份目录里登记过的文件，成功才删空目录。 */
export function discardUpstreamBackup(rec) {
  if (!rec) return
  let left = 0
  for (const m of rec.moved) {
    try { if (existsSync(m.to)) unlinkSync(m.to) } catch { left++ }
  }
  if (!left) { try { rmdirSync(rec.dir) } catch { /* 空目录删不掉也无妨 */ } }
}

/**
 * design 成功后写 upstream_previews.json（临时文件 + rename 原子替换），并丢弃旧图备份。
 * 强来源的前提：调用方在 design 前用 isolateUpstreamPreviews 把旧三图移走了，所以这里根目录里存在
 * 的三图只可能是本轮 design 写出的；mtime 只作 sanity（不早于本阶段开始）。
 * 返回 { ok: true, manifest } 或 { ok: false, warning }（失败时撤掉旧清单，不写坏文件）。
 */
export function recordUpstreamManifest(outDir, designBackup, designStartedMs) {
  const manifestPath = join(outDir, 'upstream_previews.json')
  let tmpManifest = null
  try {
    if (designBackup && designBackup.failed.length) {
      throw new Error(`旧 ${designBackup.failed.join('/')} 隔离失败（仍留在根目录），无法证明根目录三图都由本轮 design 写出`)
    }
    const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
    const previews = {}
    for (const [key, fn] of UPSTREAM_PREVIEWS) {
      const fp = join(outDir, fn)
      if (!isFile(fp)) throw new Error(`design 阶段结束后缺 ${fn}（旧图已隔离，说明本轮 design 没有写出它）`)
      if (statSync(fp).mtimeMs < designStartedMs - 2000) throw new Error(`${fn} 的修改时间早于本次 design 阶段`)
      previews[key] = { file: fn, sha256: shaOf(fp) }
    }
    const manifest = {
      schema: 'charm-upstream-previews/1',
      designSha256: shaOf(join(outDir, 'design.json')),
      previews,
      writtenAt: new Date().toISOString(),
      method: 'design-stage-isolated',   // 旧三图在 design 前被移走 → 这里的三图是本轮 design 写出的
    }
    tmpManifest = join(outDir, `.upstream_previews.${process.pid}.tmp`)
    writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2) + '\n')
    renameSync(tmpManifest, manifestPath)
    tmpManifest = null
    return { ok: true, manifest }
  } catch (e) {
    try { unlinkSync(manifestPath) } catch { /* 已不存在 */ }
    return { ok: false, warning: `上游平涂来源清单（upstream_previews.json）没能写出：${e.message}。之后 --finish flat 将无法证明保留的是上游平涂（会标 legacySource=unverified，校验不了旧清单）` }
  } finally {
    if (tmpManifest) { try { unlinkSync(tmpManifest) } catch { /* ignore */ } }
    discardUpstreamBackup(designBackup)   // 旧平涂图已被本轮 design 取代
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// EDA 探活 / JSON 解析
// ─────────────────────────────────────────────────────────────────────────────

/** 从一段可能带杂音的 stdout 里取最后一个 JSON 对象（`lceda-pro` 会把警告写到 stdout 前面）。 */
function lastJson(text) {
  const lines = String(text || '').split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim()
    if (!s.startsWith('{')) continue
    try { return JSON.parse(s) } catch { /* 继续往上找 */ }
  }
  return null
}

/**
 * 灌 EDA 前的探活。**没确认 `doctor.connected` 就开工是最坏的一种失败**：
 * design/export/gerber 全跑完了才在最后一步发现连不上，白等几分钟。
 */
async function probeEda(ctx, conf) {
  const cli = conf.cliPath || 'lceda-pro'
  if (conf.cliPath && !isFile(conf.cliPath)) {
    return {
      ok: false,
      detail: { cli: conf.cliPath, reason: 'cli-path 指向的文件不存在' },
    }
  }
  const { rec, r } = await execStage(ctx, {
    name: 'eda.probe',
    cmd: cli,
    argv: ['doctor'],
    cwd: ctx.root,
    timeoutMs: T.probe,
  })
  const env = lastJson(r.out)
  const connected = Boolean(env && env.ok !== false && env.value && env.value.connected === true)
  const raw = { rec, r }
  if (r.code === 0 && connected) return { ok: true, cli, detail: { cli }, raw }
  return {
    ok: false,
    cli,
    raw,
    detail: {
      cli,
      exitCode: r.code,
      notStarted: r.code === null && /ENOENT/.test(String(r.err || '')),
      connected,
      stderrTail: tail(String(r.err || r.out || '').trim(), 400),
    },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 主操作
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 一张角色图 → 挂件产物（design / 预览 / EDA payload / Gerber.zip / board-manifest / charm.json）。
 *
 * 退出码语义与仓库其余操作一致：
 *   0 = 产物齐全且（若开了 fabcheck）可下单
 *   1 = **结论为否**：fabcheck 有阻断（这是结果，不是错误）
 *   2 = 没能测：参数不对 / 缺依赖 / 图片不存在 / 阶段自己挂了 / 取消 / 超时
 *
 * @param {object} args 见模块说明；键名 kebab-case，与 CLI / MCP 一致
 * @param {{root?: string, signal?: AbortSignal, timeoutMs?: number}} [opt]
 * @returns {Promise<object>} 结构化信封
 */
export async function charmOp(args = {}, opt = {}) {
  const root = resolve(opt.root || ROOT)
  const ctx = newCtx(root, opt)

  // ── ① 参数（毫秒级，先做：别为拼错的参数等三分钟）─────────────────
  const parsed = parseCharmArgs(args, root)
  if (parsed.error) return parsed.error
  const conf = parsed.conf
  conf.root = root

  // ── ② 技能目录 ────────────────────────────────────────────────
  let found = discoverSkill(root, conf.charmDirArg)
  let charmDir = found.dir

  const missingSkill = (searched, why, extra = {}) => ({
    ...invocationError('ENV_MISSING',
      why || '找不到 anime-pcb-charm 技能目录（同时含 scripts/pcb_charm.py 与 pyproject.toml 的目录）',
      { searched, ...extra },
      `git clone ${CHARM_REPO} vendor/anime-pcb-charm   # 或给本操作加 --install 自动安装`),
  })

  // 显式给了一个「不是技能目录」的路径：报错，不回退（理由见 discoverSkill 的注释）。
  if (found.broken && !conf.install) {
    return missingSkill(found.searched,
      `指定的技能目录不像 anime-pcb-charm（缺 scripts/pcb_charm.py 或 pyproject.toml）：${found.broken.dir}`,
      { explicit: found.broken })
  }
  if (found.broken) {
    // --install 是明确的「请把它装上」：此刻才允许绕过那个坏路径，回退到官方落点。
    found = discoverSkill(root, '', { ignoreEnv: true })
    charmDir = found.dir
  }

  if (!charmDir && !conf.dryRun) {
    if (!conf.install) return missingSkill(found.searched)
    // --install：克隆到仓库内 vendor/。不删任何已有文件；目录已存在且不是技能目录时明说。
    const target = installTarget(root)
    if (existsSync(target)) {
      return {
        ...invocationError('ENV_MISSING',
          `目标目录已存在但不是技能目录：${target}`,
          { target, searched: found.searched },
          '把它挪走（或换成 --charm-dir 指向别处）后重试；本操作不删任何文件'),
      }
    }
    const clone = await execStage(ctx, {
      name: 'install',
      cmd: 'git',
      argv: ['clone', '--depth', '1', CHARM_REPO, target],
      cwd: root,
      timeoutMs: T.install,
    })
    if (clone.r.code !== 0) {
      const notStarted = clone.r.code === null && /ENOENT/.test(String(clone.r.err || ''))
      const why = notStarted ? '安装失败：这台机器找不到 git' : `安装失败：git clone 退出码 ${clone.rec.exitCode}`
      const errTail = tail(String(clone.r.err || '').trim(), 400)
      return {
        ...invocationError('ENV_MISSING', `${why}${errTail ? `：${errTail}` : ''}`,
          { target, exitCode: clone.rec.exitCode, notStarted },
          notStarted
            ? '装 git 后重试；或不装 git，手工下载 zip 解到 vendor/anime-pcb-charm'
            : '确认能访问 Gitee；或手工 clone 到 vendor/anime-pcb-charm'),
        stages: ctx.stages,
      }
    }
    found = discoverSkill(root, target)
    charmDir = found.dir
    if (!charmDir) {
      return {
        ...missingSkill(found.searched, `克隆完成但目录仍不像技能目录：${target}`),
        stages: ctx.stages,
      }
    }
  }

  // 预演用的技能目录：找不到就给「本来会装到哪」，让 plan 里的路径仍然可读。
  const planDir = charmDir || installTarget(root)

  /*
   * 技能目录「像一个技能」不等于「整条链路都能跑」：`looksLikeSkillDir` 只认两个文件，
   * 而 export / push 各自还要自己的脚本。缺脚本属于**跑不起来**（2），
   * 不补这一步的话，读者会在几十秒后收到一个看起来像「图里几何有问题」的失败。
   */
  const requiredScripts = () => {
    if (!planDir) return []
    const need = ['pcb_charm.py', 'export_eda.py']
    // 要跑的脚本才要求在场：preprocess 关掉时缺它不算「目录不完整」（此时它确实不会被用到）。
    if (conf.preprocess) need.push('preprocess.py')
    if (conf.push) need.push('push_eda.js')
    return need.filter((f) => !isFile(join(planDir, 'scripts', f)))
  }
  const missingScripts = requiredScripts()
  if (missingScripts.length && !conf.dryRun) {
    return {
      ...invocationError('ENV_MISSING',
        `技能目录不完整，缺脚本：${missingScripts.map((f) => `scripts/${f}`).join('、')}`,
        { charmDir: planDir, missing: missingScripts },
        '重新装一份完好的技能（--install），或更新 vendor/anime-pcb-charm 那个 clone'),
      charmDir: planDir,
      stages: ctx.stages,
    }
  }

  // ── ③ dry-run：零写盘、零子进程（连 `uv --version` 都不探）─────────
  if (conf.dryRun) {
    const plan = buildStagePlan(conf, planDir)
    const notes = [charmDir
      ? '路径与命令已解析；真跑时按顺序执行上面的命令'
      : '技能目录尚未安装：上面的路径是 --install 的落点']
    if (missingScripts.length) notes.push(`注意：技能目录里缺 ${missingScripts.map((f) => `scripts/${f}`).join('、')}，真跑会在开跑前被拦住`)
    return {
      ok: true,
      exitCode: 0,
      at: now(),
      plan: {
        charmDir: planDir,
        charmDirFound: Boolean(charmDir),
        out: conf.outDir,
        commands: planLines(plan),
        install: !charmDir && conf.install
          ? `git clone --depth 1 ${CHARM_REPO} ${installTarget(root)}`
          : null,
        note: notes.join('；'),
      },
    }
  }

  // ── ④ uv：没有它整条链路一步都跑不了 ───────────────────────────
  const uvProbe = await execStage(ctx, {
    name: 'uv.probe', cmd: 'uv', argv: ['--version'], cwd: charmDir, timeoutMs: T.probe,
  })
  if (uvProbe.r.code !== 0) {
    const stop = interrupted(ctx, uvProbe.rec, uvProbe.r)
    if (stop) return { ...stop, charmDir }
    const notStarted = uvProbe.r.code === null && /ENOENT/.test(String(uvProbe.r.err || ''))
    return {
      ...invocationError('ENV_MISSING',
        notStarted ? '找不到 uv（这台机器一次都没开始跑）' : `uv 调不通（退出码 ${uvProbe.rec.exitCode}）`,
        { bin: 'uv', exitCode: uvProbe.rec.exitCode, stderrTail: tail(String(uvProbe.r.err || '').trim(), 400) },
        '装 uv：powershell -c "irm https://astral.sh/uv/install.ps1 | iex"（装完重开终端让 PATH 生效）'),
      charmDir,
      stages: ctx.stages,
    }
  }

  // ── ⑤ push 探活（放在干活之前：连不上 EDA 就别烧几分钟算图）────────
  if (conf.push) {
    const eda = await probeEda(ctx, conf)
    if (!eda.ok) {
      // 取消/超时不是「EDA 没开」：先结算成 ABORTED / TIMEOUT，别冤枉环境。
      const stop = eda.raw ? interrupted(ctx, eda.raw.rec, eda.raw.r) : null
      if (stop) return { ...stop, charmDir }
      return {
        ...invocationError('ENV_MISSING',
          '灌 EDA 前探活失败：需要嘉立创EDA专业版客户端 V4.1.70+，且已在客户端里打开工程 + PCB 文档'
          + '（`lceda-pro doctor` 必须给出 connected:true）',
          eda.detail,
          'client 已经在跑但连不上：在客户端里打开工程并切到 PCB 文档后重试；'
          + 'lceda-pro 不在 PATH 时用 --cli-path 指定客户端自带 CLI 的完整路径'),
        charmDir,
        stages: ctx.stages,
      }
    }
  }

  // ── ⑥ 开跑 ────────────────────────────────────────────────────
  mkdirSync(conf.outDir, { recursive: true })
  const plan = buildStagePlan(conf, charmDir)
  const compat = { addedLayers: [], renamedGerberZip: false, note: '' }

  // 依赖自愈：`.venv` 在就跳过（并把「跳过了」写进 stages，别让读的人以为它跑过）。
  const needSync = !isDir(join(charmDir, '.venv'))
  if (needSync) {
    const sync = await execStage(ctx, plan.find((s) => s.name === 'sync'))
    if (sync.r.code !== 0) {
      const stop = interrupted(ctx, sync.rec, sync.r)
      if (stop) return { ...stop, dir: conf.outDir }
      return {
        ...invocationError('ENV_MISSING',
          `依赖同步失败（uv sync 退出码 ${sync.rec.exitCode}）${tail(String(sync.r.err || '').trim(), 600) ? `：${tail(String(sync.r.err || '').trim(), 600)}` : ''}`,
          { charmDir, exitCode: sync.rec.exitCode },
          '网络/镜像不可达时常见；可先手工在技能目录跑 uv sync 看完整回溯'),
        dir: conf.outDir,
        stages: ctx.stages,
      }
    }
  } else {
    ctx.stages.push({
      name: 'sync',
      cmd: 'uv sync',
      exitCode: 0,
      elapsedMs: 0,
      ok: true,
      skipped: true,
      note: '.venv 已存在，跳过同步（运行期一律 --no-sync）',
    })
  }

  // 清洗 → 设计 → EDA payload → Gerber。任一阶段非 0 就停：后面的阶段都以这一步的产物为输入。
  // 非 0 是「这张图/这组参数没通过」⇒ exit 1（只有跑不起来才归 2，见 stageEnvelope）。
  // **退 0 也要验产物**：上游可以「跑完但什么都没写」，那种情况必须报 2，不能报 0。
  //
  // preprocess 排在最前且走同一套结算：它是「上游跑了但拒绝了这张图」（⇒ 1，
  // 要去换图 / 换参数）还是「这一步根本没起来 / 超时」（⇒ 2，要修环境）的分岔口，
  // 与 design 完全同形 —— 所以不需要第二套退出码语义。
  let preprocessReading = null
  let upstreamManifestWarning = null
  let renderRunId = null
  for (const name of ['preprocess', 'design', 'export', 'gerber', 'render']) {
    const spec = plan.find((s) => s.name === name)
    if (!spec) continue
    const designStartedMs = Date.now()
    let designBackup = null
    if (name === 'design') {
      // 隔离：旧三图 + 旧清单先移进隐藏备份目录。之后根目录的三图只能来自本轮 design；
      // design 失败/缺产物时再把旧图移回（见下面两个失败分支）。
      designBackup = isolateUpstreamPreviews(conf.outDir)
    }
    const { rec, r } = await execStage(ctx, spec)
    const failedEarly = (env) => {
      // design 失败/缺产物：尝试移回旧平涂三图；失败或冲突时保留备份并明确警告（不保证完整恢复旧状态）
      if (!designBackup) return env
      const rr = restoreUpstreamPreviews(conf.outDir, designBackup)
      const note = describeRestore(rr)
      if (note) {
        try { process.stderr.write(`[charm] 警告：${note}\n`) } catch { /* ignore */ }
        return { ...env, upstreamRestore: { restored: rr.restored, failed: rr.failed, conflicts: rr.conflicts, backupDir: rr.backupDir, warning: note } }
      }
      return env
    }
    if (rec.exitCode !== 0) {
      return { ...failedEarly({ ...stageEnvelope(ctx, rec, r, charmDir), dir: conf.outDir }) }
    }
    const check = checkStageOutputs(name, conf.outDir)
    if (check.missing.length) {
      return failedEarly(missingOutputsEnvelope(ctx, name, conf.outDir, check))
    }
    // 读数只在前一步成功、产物已验之后才取：失败路径的理由在 stderr，不在这些旁注里。
    if (name === 'preprocess') preprocessReading = parsePreprocessReadout(r.out)
    if (name === 'render' && spec.runId) renderRunId = spec.runId
    if (name === 'design') {
      /*
       * 上游平涂三图此刻刚由 design 阶段写出，还没有被 render 的拟真渲染覆盖。
       * 记下「当时的 design.json + 三张平涂图」的 sha256（upstream_previews.json），
       * 之后 `--finish flat` 只认清单里哈希一致的三张图，免得把上一轮拟真渲染的图当平涂保留下单。
       *
       * 清单：同目录临时文件 → rename 原子替换；三张预览必须都在且修改时间不早于本阶段开始
       * （否则可能是上一轮遗留的旧图，不给它背书）。任何一步失败：撤掉旧清单并记一条 warning，
       * 让 flat 走 legacySource=unverified / 或明确失败，而不是让旧清单冒充本轮来源。
       */
      const dm = recordUpstreamManifest(conf.outDir, designBackup, designStartedMs)
      if (!dm.ok) upstreamManifestWarning = dm.warning
    }
  }

  // 产物适配
  if (conf.gerber) {
    const adapted = await adaptGerber(ctx, conf, compat)
    if (adapted.error) {
      return {
        ...invocationError('MEASUREMENT_FAILED', adapted.error,
          { dir: conf.outDir, stages: ctx.stages.map((s) => s.name) },
          '这是适配层自己的问题（我们的代码），不是图不行：按上面的原因修，或报 issue'),
        dir: conf.outDir,
        stages: ctx.stages,
      }
    }
    // 适配的产出同样要验：`Gerber.zip` 与 `board-manifest.json` 缺一个都不算可交付。
    const adaptCheck = {
      expected: ['Gerber.zip', 'board-manifest.json'],
      missing: ['Gerber.zip', 'board-manifest.json']
        .filter((n) => { try { return !(existsSync(join(conf.outDir, n)) && statSync(join(conf.outDir, n)).size > 0) } catch { return true } }),
    }
    if (adaptCheck.missing.length) {
      return missingOutputsEnvelope(ctx, 'adapt', conf.outDir, adaptCheck)
    }
  } else {
    compat.note = '未出 Gerber（gerber=false）：因此没有层适配，也没有可下单判定'
  }

  // ── ⑦ fabcheck：可下单性的唯一权威 ─────────────────────────────
  let fabResult = null
  let fabRaw = null
  if (conf.fabcheck) {
    const spec = plan.find((s) => s.name === 'fabcheck')
    const { rec, r } = await execStage(ctx, spec)
    const stop = interrupted(ctx, rec, r)
    if (stop) return { ...stop, dir: conf.outDir }
    /*
     * fabcheck 的退出码**只接受 0 与 1**：0 可下单 / 1 有阻断。
     * 其它任何值（含 `null`：进程根本没起来或被杀）都意味着「没量成」⇒ 2。
     *
     * 这里曾经只看 `j.error` 是否存在：`scripts/fabcheck.js` 自己崩掉时，CLI 仍会打一个
     * `{orderable:false, blockerCount:0, raw:"<崩溃栈>"}` 的 JSON 并**退 1**，于是
     * 「量具崩了」被读成「板子不可下单」—— 方向正好相反（一个会让人去改板子，
     * 另一个会让人去修量具）。所以判据必须是退出码本身。
     */
    if (rec.exitCode !== 0 && rec.exitCode !== 1) {
      return {
        ...invocationError('MEASUREMENT_FAILED',
          `fabcheck 没能给出结论（退出码 ${rec.exitCode}）—— 这不是「不可下单」，是没量成`,
          { cmd: rec.cmd, exitCode: rec.exitCode, stderrTail: tail(String(r.err || '').trim(), 400) },
          '先手工跑 node cli/pcb.mjs fabcheck <产物目录> 看它报什么，再回来重试'),
        dir: conf.outDir,
        stages: ctx.stages,
      }
    }
    // 两种流都试：脚本崩掉时 JSON 可能只出现在其中一边。
    const parsed = lastJson(String(r.out || '')) || lastJson(String(r.err || ''))
    if (!parsed) {
      return {
        ...invocationError('MEASUREMENT_FAILED',
          `fabcheck 退出码 ${rec.exitCode}，但 stdout/stderr 里都没有可解析的结论 JSON`,
          { cmd: rec.cmd, exitCode: rec.exitCode, stdoutTail: tail(String(r.out || '').trim(), 400) },
          '这条命令必须能打出 JSON 结论；先手工跑一遍核对，别用「没有 error 字段」当成功的判据'),
        dir: conf.outDir,
        stages: ctx.stages,
      }
    }
    fabRaw = parsed
    fabResult = {
      exitCode: rec.exitCode,
      // 可下单性的权威是退出码：0 才算可下单（JSON 里的 orderable 只是复述）。
      orderable: rec.exitCode === 0 && parsed.orderable === true,
      blockerCount: Number(parsed.blockerCount || 0),
      warningCount: Number(parsed.warningCount || 0),
    }
  }

  // ── ⑧ push（失败不回滚已产出的文件，但必须如实写出来）────────────
  let pushResult = null
  if (conf.push) {
    const spec = plan.find((s) => s.name === 'push')
    const { rec, r } = await execStage(ctx, spec)
    pushResult = {
      ok: rec.exitCode === 0,
      exitCode: rec.exitCode,
      stderrTail: rec.exitCode === 0 ? '' : tail(String(r.err || r.out || '').trim(), 600),
    }
    // 被取消 / 超时：不是「EDA 那边拒绝了」，先结算成 ABORTED / TIMEOUT。
    const stop = interrupted(ctx, rec, r)
    if (stop) {
      /*
       * **1 优先于 2**（仓库既有口径：真失败优先于没量成）。
       * push 之前 fabcheck 已经给出「不可下单」时，一个连接问题不能把那个结论降级成
       * 「没测成」—— 否则读者看到 2 会去重试连接，而真正该做的事是改板子。
       */
      if (fabResult && !fabResult.orderable) {
        return {
          ok: false,
          exitCode: 1,
          at: now(),
          dir: conf.outDir,
          stages: ctx.stages,
          charm: { dir: charmDir, version: charmVersion(charmDir) },
          fabcheck: fabResult,
          push: { ...pushResult, aborted: Boolean(r && r.aborted), timedOut: Boolean(r && r.timedOut) },
          reason: `push 未完成（${r && r.aborted ? '被取消' : '超时'}），但 fabcheck 的结论仍为否：`
            + `不可下单（${fabResult.blockerCount} 条阻断）`,
          blockerCount: fabResult.blockerCount,
          nextAction: '先按 fabcheck 的阻断改板子/参数；push 只是把结果灌进 EDA，不影响可下单判定',
        }
      }
      return { ...stop, dir: conf.outDir, push: pushResult }
    }
  }

  // 本轮 token：render 阶段确实以这个 runId 调了渲染器；回执里 runId 对不上（或缺失）→ 主预览/派生产物全部 null
  const outputs = collectOutputs(conf.outDir, { expectedRunId: renderRunId })
  const at = now()
  const sha = (() => {
    try { return createHash('sha256').update(readFileSync(conf.imagePath)).digest('hex') } catch { return '' }
  })()

  /*
   * 挂孔位置提醒（design 之后才有 report.txt，所以放在这里而不是更早）。
   *
   * `warnings` 恒为数组：一个「有时有这个键、有时没有」的字段，消费方一定会在某个分支上
   * 读到 undefined 然后静默跳过 —— 那正好会让这条**唯一**能说出「挂起来会歪」的提醒消失。
   */
  const warnings = []
  const reportTab = parseReportTab(conf.outDir)
  const tabWarn = reportTab ? tabWarning(reportTab) : null
  if (tabWarn) warnings.push(tabWarn)
  if (upstreamManifestWarning) warnings.push({ code: 'UPSTREAM_MANIFEST', message: upstreamManifestWarning })

  /*
   * 挂环的**结构化**记录：要么是钉住的坐标，要么是让上游自选的模式。
   * `conf.tab` 为空时上游的实际默认值就是 auto（design 子命令的 --tab default="auto"），
   * 这里如实写 auto，而不是写一个空串 —— 空串读起来像「不知道」。
   */
  const tabRecord = conf.tabXy ? { xy: conf.tabXy } : { mode: conf.tab || 'auto' }
  const designImage = designImageFor(conf)
  /*
   * `inputs` 存在的理由只有一个：重放。`designImage` 与 `image` 可能不是同一张
   * （默认开 preprocess），只记 `image` 的话，「为什么这块板的轮廓跟我给的原图不一样」
   * 就永远查不出来。
   */
  const inputs = { image: conf.imagePath, designImage, preprocessed: conf.preprocess }

  // 拟真渲染回执：finish.json 是渲染器写的唯一凭据；这里原样并入 charm.json，
  // 并保留 requested（用户要的工艺）与 receipt（读不到时为 null）。
  let finishRecord = { requested: conf.finish || 'enig', scheme: conf.finishScheme || 'solid', receipt: null }
  try {
    const finishJsonPath = join(conf.outDir, 'finish.json')
    if (isFile(finishJsonPath)) {
      const fj = JSON.parse(readFileSync(finishJsonPath, 'utf8'))
      finishRecord = { requested: conf.finish || 'enig', ...fj }
    }
  } catch { /* 读不到保持 receipt:null；finish.json 的存在性已由 render 阶段产物校验覆盖 */ }

  // ── ⑨ 回执：它就是「这次到底产出了什么」的可审计记录 ──────────────
  const receipt = {
    schemaVersion: 1,
    at,
    image: { path: conf.imagePath, sha256: sha },
    charm: { dir: charmDir, version: charmVersion(charmDir) },
    inputs,
    preprocess: preprocessReading,
    tab: tabRecord,
    finish: finishRecord,
    warnings,
    args: {
      image: conf.imagePath,
      out: conf.outDir,
      width: conf.width,
      mask: conf.mask || '',
      finish: conf.finish || 'enig',
      'finish-scheme': conf.finishScheme || 'solid',
      'finish-policy': conf.finishPolicy || 'hypothetical',
      'zones-file': conf.zonesFile || '',
      'mask-color': conf.maskColor || '',
      layers: conf.layers,
      'gold-dense': conf.goldDense,
      'line-mode': conf.lineMode || '',
      'back-image': conf.backImage || '',
      tab: conf.tab || '',
      'tab-xy': conf.tabXy || '',
      // 非默认开关必须进回执：`charm.json` 是这块板的「怎么造出来的」唯一记录，
      // 少一个开关就重放不出同一块板（stage 的 cmd 里有，但那是命令串，不是结构化参数）。
      // preprocess 默认是 **true**，所以真正「非默认」的是写成 false 的那一次 ——
      // 而正是那一次需要被记住（它说明这块板吃的是原图，不是清洗图）。
      preprocess: conf.preprocess,
      'no-skin-silk': conf.noSkinSilk,
      gerber: conf.gerber,
      fabcheck: conf.fabcheck,
      push: conf.push,
      clear: conf.clear,
      project: conf.project,
      'cli-path': conf.cliPath,
      'charm-dir': conf.charmDirArg,
      install: conf.install,
      'dry-run': false,
    },
    stages: ctx.stages,
    outputs,
    compat,
    fabcheck: fabResult,
    push: pushResult,
  }
  /*
   * 回执是「这次到底产出了什么」的凭据，也是**必须验的产物之一**：
   * 写不出来（磁盘满 / 只读目录）说明这一趟交付不完整，不能说 exit 0。
   */
  const receiptPath = join(conf.outDir, 'charm.json')
  try {
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8')
  } catch (e) {
    return missingOutputsEnvelope(ctx, 'receipt', conf.outDir, {
      expected: ['charm.json'],
      missing: [`charm.json（写入失败：${(e && e.message) || e}）`],
    })
  }
  const receiptOk = (() => { try { return statSync(receiptPath).size > 0 } catch { return false } })()
  if (!receiptOk) {
    return missingOutputsEnvelope(ctx, 'receipt', conf.outDir,
      { expected: ['charm.json'], missing: ['charm.json（写入后为空）'] })
  }

  // ── ⑩ 结论 ────────────────────────────────────────────────────
  const notes = []
  /*
   * 「没有可下单结论」必须显式说出来。`ok:true` 只回答「产物齐了没有」，
   * 而读者很容易把它当成「这块板能下单」—— 那正是 AGENTS.md 禁止的那类混淆。
   */
  if (!conf.fabcheck) {
    notes.push(conf.fabcheckSkipped
      ? 'fabcheck 需要 Gerber.zip：gerber=false 时自动跳过，本次没有可下单判定'
      : '按 fabcheck=false 跳过可下单判定 —— 本次没有结论，不等于可下单')
  }

  const base = {
    at,
    dir: conf.outDir,
    image: conf.imagePath,
    charm: receipt.charm,
    inputs,
    preprocess: preprocessReading,
    tab: tabRecord,
    // 恒在（可能是空数组）：见上面 warnings 的注释。
    warnings,
    stages: ctx.stages,
    outputs,
    compat,
    fabcheck: fabResult,
    push: pushResult,
    ...(notes.length ? { notes } : {}),
  }

  if (fabResult && !fabResult.orderable) {
    // 这是**结论**，不是错误：exit 1 表示「有阻断，去修板子/参数」。
    const reason = (typeof fabRaw.blockers === 'string' && fabRaw.blockers.trim())
      || (typeof fabRaw.raw === 'string' && fabRaw.raw.trim())
      || `fabcheck 退出码 ${fabResult.exitCode}，但未给出阻断原因（这本身就是一个缺陷）`
    return {
      ok: false,
      exitCode: 1,
      ...base,
      reason: tail(reason, 1200),
      blockerCount: fabResult.blockerCount,
      hint: '阻断明细看 reason / fabcheck.blockerCount；旧产物没有回滚，改参数重跑即可',
    }
  }

  /*
   * push 失败 = EDA 侧没能完成 ⇒ 2（没量成），产物照旧保留、不回滚。
   * 但它排在 fabcheck 的 1 之后：仓库既有口径是「真失败优先于没量成」，
   * 一次运行里已经拿到「不可下单」的结论时，不该被一条连接问题降级成「没测成」。
   */
  if (pushResult && !pushResult.ok) {
    return {
      ...invocationError('MEASUREMENT_FAILED',
        `灌 EDA 失败（push 退出码 ${pushResult.exitCode}）：${lastLine(pushResult.stderrTail) || '没有输出原因'}`,
        { dir: conf.outDir, push: pushResult },
        '产物已保留在 dir 里，不需要重跑 design；修好 EDA 连接（打开工程 + PCB 文档）后单独重跑 push'),
      ...base,
      push: pushResult,
    }
  }

  /*
   * 提示里的布尔开关必须写成 `--x=true`：CLI 的布尔参数**不取值**，
   * 写成 `--gerber true` 时那个 `true` 会按位置参数绑到下一个参数（实测会在仓库根建出
   * 一个叫 `true/` 的目录）。一句抄不动的提示比没有提示更糟。
   */
  const hint = conf.fabcheck
    ? '可下单（fabcheck 退 0）。先看 preview_front.png 确认层次与配色，金区比例见 report.txt；'
      + '要调线稿按 report.txt 的诊断加 --line-mode 重跑。'
    : conf.gerber
      ? '产物齐全，但按 fabcheck=false 没做可下单判定；要结论就加 --fabcheck=true 重跑。'
      : '只出了 design.json 与预览（gerber=false）；要可下单判定就加 --gerber=true 重跑。'

  return { ok: true, exitCode: 0, ...base, hint }
}
