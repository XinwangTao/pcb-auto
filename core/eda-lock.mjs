/**
 * eda-lock.mjs —— 嘉立创 EDA 单客户端的**跨进程互斥**（唯一实现）。
 *
 * ── 为什么需要这个模块 ────────────────────────────────────────────
 *
 * EDA 专业版是**单客户端**程序：两个进程同时驱动它，结果是「导出挂死 + EDA 未响应」。
 * 所以同一台机器上、同一份仓库里，任何时刻只允许**一个**流水线持有 EDA。
 *
 * 现状是：`.pipeline.lock` 的取锁/放锁逻辑在仓库里**各有实现**：
 *   - `run-all.ps1` 的 `Acquire-Lock` / `Release-Lock`（权威，CreateNew 原子创建）
 *   - `run-overnight.ps1` 的 `Get-ForeignLockHolder` + 「抢锁→清理→放锁」
 * 两套口径必须逐字一致，否则就是 bug 的温床。本模块给**新**的调用方（Node 侧）
 * 一个唯一实现，并让 `cli/pcb.mjs eda-lock …` 成为人手与 agent 都能用的观察面。
 *
 * ── 兼容性硬约束（改格式前先读这一节）──────────────────────────
 *
 * `.pipeline.lock` 是 **key=value 多行文本**，已有 4 个独立消费方：
 *   | 消费方 | 读哪些键 | 用途 |
 *   |---|---|---|
 *   | `out/_probe/fab-census.py` `lock_start()` | `start=` | 「在飞目录」护栏：写盘时间晚于锁 start 的目录不算沉降 |
 *   | `core/ops.mjs` `readLock()` | `pid=` `start=` `design=` | 报「谁在跑」 |
 *   | `run-overnight.ps1` `Get-ForeignLockHolder()` | 第一行 `pid=` | 判锁是否被外人持有 |
 *   | `test/runall-exitcode-gate.mjs` | `pid=` `start=` | 活锁时退 2（没量成） |
 *   | `verify-delivery.ps1` | `design=` | 仅 INFO |
 *
 * 所以本模块**只增加键，不改既有键的语义与格式**，并且 `start=` 保持
 * `Get-Date -Format o` 那种带偏移的 ISO-8601（Python 3.11 的 `fromisoformat` 能解析
 * 7 位小数秒 —— 已实测）。任何「改成单行 JSON」的重构都会**一次性打断**这五个消费方。
 *
 * ── 存活探测：Windows 上的那条红线 ────────────────────────────────
 *
 * AGENTS.md：**绝对不要用 `os.kill(pid, 0)` 探测存活** —— Windows CPython 里它是
 * `TerminateProcess(handle, 0)`，会把持锁进程**真的杀掉**（退出码 0，看起来像正常退出）。
 *
 * 本模块是 Node，`process.kill(pid, 0)` 在 Node 上是**纯检查**语义（不终止进程），
 * 所以这里可以用。但为了不鼓励别人照抄到 Python 侧，这里把判断收在一个函数里，
 * 并在注释里点明「这段只能用于 Node」。
 */

import { existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

/** 锁文件名（仓库根，**不是** out/ 里）。 */
export const LOCK_NAME = '.pipeline.lock'

/**
 * 可重入令牌的环境变量名。
 *
 * 语义：值是**持有锁的那个进程的 pid**。任何子进程看到它、且该 pid 仍活着时，
 * 就认为自己「已经在锁内」，不再抢锁。这是防止「包装进程 → 流水线 → 再抢同一把锁」
 * 自我死锁的唯一手段。`run-all.ps1` 也读写同一个变量。
 */
export const TOKEN_ENV = 'PCB_AUTO_EDA_LOCK_TOKEN'

/** 等锁的默认上限：与 `run-all.ps1` 的 90 分钟保持一致，避免两处语义漂移。 */
export const DEFAULT_WAIT_MS = 90 * 60 * 1000

/** 轮询间隔：与 `run-all.ps1` 的 10 秒保持一致。 */
export const DEFAULT_POLL_MS = 10 * 1000

/**
 * 判陈旧的阈值（仅当锁**没有** heartbeat 字段时使用，例如 `run-all.ps1` 写的锁）。
 * 取 90 分钟与现有 mtime 判据完全一致 —— 不改变老调用方的行为。
 */
export const DEFAULT_STALE_MS = 90 * 60 * 1000

/**
 * 有 heartbeat 字段时，多久没心跳算「持有者卡死」。
 * 15 分钟：一次构建 2–20 分钟，正常持锁者每 15 秒打一次心跳；
 * 15 分钟无心跳基本只可能是进程被挂起或死亡而未释放。
 */
export const DEFAULT_HUNG_MS = 15 * 60 * 1000

/** @param {string} root */
export const lockPath = (root) => join(root, LOCK_NAME)

/**
 * 从 argv 推一个可读的命令行（给没显式传 cmd 的调用方兜底）。
 *
 * 为什么需要兜底：可观测字段一旦是「调用方可选」，就一定会被漏传，
 * 而且漏传是**静默**的（formatLock 里 `if (o.cmd)` 直接跳过这一行）。
 * 锁里缺「在跑什么」，第二个会话就没法判断该等它还是接管它。
 *
 * 只做最小加工：绝对路径的 node.exe 换成 `node`（读起来有意义），其余原样。
 * 截断到 500 字符 —— 锁文件是给人看的，不是完整日志。
 */
export function deriveCmd(argv) {
  const parts = (argv || []).map((a) => String(a))
  if (parts.length > 1 && /[\\/]node(\.exe)?$/i.test(parts[0])) parts[0] = 'node'
  const s = parts.join(' ')
  return s.length > 500 ? s.slice(0, 500) + '…' : s
}

/**
 * 解析 `.pipeline.lock`。**永不抛异常**（读不到就返回 null）——
 * 一个只读工具不该因为锁文件写了一半就崩掉。
 *
 * @param {string} root
 * @returns {{pid:number|null, start:string, startEpoch:number|null, design:string,
 *            label:string, host:string, cmd:string, heartbeat:string,
 *            heartbeatEpoch:number|null, expectMin:number|null,
 *            tookOverFrom:number|null, raw:string, path:string}|null}
 */
export function readLock(root) {
  const path = lockPath(root)
  if (!existsSync(path)) return null
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  const kv = {}
  for (const line of raw.split(/\r?\n/)) {
    const i = line.indexOf('=')
    if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  const e = kv.start ? Date.parse(kv.start) : NaN
  const hb = kv.heartbeat ? Date.parse(kv.heartbeat) : NaN
  const pid = Number(kv.pid)
  return {
    pid: Number.isFinite(pid) && pid > 0 ? pid : null,
    start: kv.start || '',
    startEpoch: Number.isFinite(e) ? e : null,
    design: kv.design || '',
    label: kv.label || '',
    host: kv.host || '',
    cmd: kv.cmd || '',
    heartbeat: kv.heartbeat || '',
    heartbeatEpoch: Number.isFinite(hb) ? hb : null,
    expectMin: Number.isFinite(Number(kv.expect_min)) ? Number(kv.expect_min) : null,
    tookOverFrom: Number.isFinite(Number(kv.took_over_from)) ? Number(kv.took_over_from) : null,
    raw,
    path,
  }
}

/**
 * 进程是否还活着。**这段语义只在 Node 里成立**：
 * Node 的 `process.kill(pid, 0)` 是「只检查、不发送信号」，不会终止目标进程。
 * （Python 里同样的写法是 `TerminateProcess`，会杀人 —— 见模块头注释。）
 *
 * @param {number|null} pid
 * @returns {boolean}
 */
export function isAlive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM = 进程存在但没权限（仍然是「活着」，不能判死）
    if (e && e.code === 'EPERM') return true
    return false
  }
}

/**
 * 读锁文件 mtime（毫秒 epoch）。
 *
 * 单独一个函数，因为 `assess()` 里两处要用，而直接在 `catch { }` 里吞掉异常
 * 会让「读不到」和「很旧」变成同一件事 —— 那正是 AGENTS.md 点名的
 * 「`catch {}` 退回空集合」陷阱。这里显式把「读不到」映射成 0（= 1970），
 * 于是调用方的 `now - 0` 是一个极大的年龄，语义明确：**不知道就是旧**。
 */
function statMtimeSafe(path) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * 判定当前锁的状态。这是**唯一**的判据来源，不要在各个调用点各写一遍。
 *
 * @param {string} root
 * @param {{now?:number, staleMs?:number, hungMs?:number}} [opt]
 * @returns {{state:'none'|'live'|'stale', lock:object|null, reason:string, ageMs:number}}
 */
export function assess(root, opt = {}) {
  const now = opt.now ?? Date.now()
  const staleMs = opt.staleMs ?? DEFAULT_STALE_MS
  const hungMs = opt.hungMs ?? DEFAULT_HUNG_MS
  const lock = readLock(root)
  if (!lock) return { state: 'none', lock: null, reason: '没有锁文件', ageMs: 0 }

  const ageMs = lock.startEpoch != null ? Math.max(0, now - lock.startEpoch) : 0

  // ① pid 明确存在且已死 ⇒ 陈旧（不比时间戳更保守：进程没了就一定没在驱动 EDA）
  if (lock.pid && !isAlive(lock.pid)) {
    return { state: 'stale', lock, reason: `持有者 pid=${lock.pid} 已不存在`, ageMs }
  }

  // ② 有 heartbeat ⇒ 用它判卡死（这才是 heartbeat 存在的理由）
  if (lock.heartbeatEpoch != null) {
    const hbAge = Math.max(0, now - lock.heartbeatEpoch)
    /*
     * **纵深防御：heartbeat 旧但 mtime 新鲜 ⇒ 仍判活的。**
     *
     * 事故：`run-all.ps1` 的心跳 job 第一版只 touch mtime、不重写 `heartbeat=` 字段。
     * 于是跑满 15 分钟以上的构建出现两个答案：pwsh 看 mtime（新鲜）说活着，
     * 本模块看 heartbeat 字段（停在创建那一刻）说卡死。实测 2026-12-07T22:56+08:00
     * 起的 run-all（pid=36008）持有 5 分钟时 `eda-lock status` 报「心跳 320s 前」。
     *
     * 修法分两层：① 让 run-all 的心跳同时写字段与 mtime（已做）；
     * ② 这里把 **mtime 新鲜也当作活动证据** —— 这样即使将来又有别的实现只刷 mtime，
     *    也不会被误判成卡死。判据取「任一新鲜即活着」，因为两者都是活动证据，
     *    而误判「活着」的代价（多等一会儿）远小于误判「卡死」（两个进程同时驱动 EDA）。
     */
    let mtimeFresh = false
    try {
      const mt = statSync(lock.path).mtimeMs
      mtimeFresh = now - mt <= hungMs
    } catch { /* 读不到 mtime 就只信 heartbeat 字段 */ }

    if (hbAge > hungMs && !mtimeFresh) {
      return {
        state: 'stale', lock, ageMs,
        reason: `心跳已停 ${Math.round(hbAge / 1000)}s 且锁 mtime 也停在 ${Math.round((now - statMtimeSafe(lock.path)) / 1000)}s 前（皆 >${Math.round(hungMs / 1000)}s），持有者 pid=${lock.pid} 疑似卡死`,
      }
    }
    if (hbAge > hungMs && mtimeFresh) {
      // 字段旧但文件在被动 ⇒ 有人在写它（可能是别的实现的 touch）。判活的并说清楚。
      return {
        state: 'live', lock, ageMs,
        reason: `pid=${lock.pid} 存活；heartbeat 字段停在 ${Math.round(hbAge / 1000)}s 前，但锁 mtime 是新鲜的 —— 按活动证据判为活的`,
      }
    }
    return { state: 'live', lock, reason: `pid=${lock.pid} 存活，心跳 ${Math.round(hbAge / 1000)}s 前`, ageMs }
  }

  // ③ 没有 heartbeat（老格式，例如 run-all.ps1 写的）⇒ 退回 **mtime** 判据，
  //    阈值与旧实现（`((Get-Date) - (Get-Item $LockFile).LastWriteTime).TotalMinutes -gt 90`）
  //    完全一致，**不改变老调用方的行为**。
  //    用 mtime 而不是 start= 是有意的：老锁的 mtime 就是它被创建的时刻；
  //    如果将来有别的工具 touch 过它，mtime 会前移 —— 那正是「有人还在动它」的正面信号。
  let mtimeMs = null
  try {
    mtimeMs = statSync(lock.path).mtimeMs
  } catch {
    mtimeMs = null
  }
  const ageForStale = mtimeMs != null ? Math.max(0, now - mtimeMs) : ageMs
  if (ageForStale > staleMs) {
    return {
      state: 'stale', lock, ageMs,
      reason: `锁 mtime 距今 ${Math.round(ageForStale / 60000)} 分钟（>${Math.round(staleMs / 60000)} 分钟）且无心跳字段`,
    }
  }
  if (!lock.pid) {
    return { state: 'stale', lock, reason: '锁里没有可解析的 pid=', ageMs }
  }
  return { state: 'live', lock, reason: `pid=${lock.pid} 存活（无心跳字段，按 mtime 判据）`, ageMs }
}

/** 把字段序列化成 key=value 文本（顺序固定，便于人读与 diff）。 */
function formatLock(o) {
  const lines = [
    `pid=${o.pid}`,
    `start=${o.start}`,
    `design=${o.design || ''}`,
  ]
  if (o.label) lines.push(`label=${o.label}`)
  if (o.host) lines.push(`host=${o.host}`)
  if (o.cmd) lines.push(`cmd=${o.cmd}`)
  if (o.heartbeat) lines.push(`heartbeat=${o.heartbeat}`)
  if (o.expectMin != null) lines.push(`expect_min=${o.expectMin}`)
  if (o.tookOverFrom) lines.push(`took_over_from=${o.tookOverFrom}`)
  // 尾随换行：留一个空行，与 run-all.ps1 的 WriteLine 行为一致
  return lines.join('\n') + '\n'
}

/** 带偏移的 ISO-8601，与 `Get-Date -Format o` 同形（Python fromisoformat 可解析）。 */
function isoNow(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `.${pad(d.getMilliseconds(), 3)}0000${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** `wx` 原子创建；已存在返回 false（不抛）。 */
function tryCreate(path, text) {
  try {
    writeFileSync(path, text, { flag: 'wx', encoding: 'utf8' })
    return true
  } catch (e) {
    if (e && e.code === 'EEXIST') return false
    throw e
  }
}

/**
 * 抢锁。抢不到就在 `waitMs` 内轮询；期间遇到陈旧锁会安全接管。
 *
 * ## 接管为什么安全（不会两个进程同时抢到）
 * 判陈旧是**读**，删除是**写**，两者之间有窗口 —— 直接「读→删→建」会让两个进程
 * 都判定陈旧、都删、都建，最后两个都以为自己是持有者。
 * 所以接管用 `renameSync`：**rename 的原子性保证只有一个进程能成功**，
 * 失败的那个拿到 ENOENT，回到循环重新读锁（此时会看到新持有者，转为正常等待）。
 *
 * @param {{root:string, design?:string, label?:string, cmd?:string, expectMin?:number,
 *          waitMs?:number, pollMs?:number, staleMs?:number, hungMs?:number,
 *          signal?:AbortSignal, now?:()=>number}} opt
 * @returns {Promise<{ok:true, lock:object, tookOverFrom:number|null, waitedMs:number}
 *                  | {ok:false, reason:string, holder:object|null, waitedMs:number}>}
 */
export async function acquire(opt) {
  const root = opt.root
  const path = lockPath(root)
  const waitMs = opt.waitMs ?? DEFAULT_WAIT_MS
  const pollMs = opt.pollMs ?? DEFAULT_POLL_MS
  const t0 = Date.now()
  let tookOverFrom = null
  let lastReason = ''

  for (;;) {
    if (opt.signal && opt.signal.aborted) {
      return { ok: false, reason: '等待锁时被取消（没有拉起任何 EDA 进程）', holder: readLock(root), waitedMs: Date.now() - t0 }
    }

    const payload = {
      pid: process.pid,
      start: isoNow(new Date()),
      design: opt.design || '',
      label: opt.label || '',
      host: hostname(),
      /*
       * 没显式传就**从 process.argv 推导**，不留空。
       *
       * 留空的话 `formatLock` 的 `if (o.cmd)` 会把这一行整个跳过，于是锁里少一项
       * 可观测字段 —— 而「进程命令行」是 goal 的硬指标。
       * 读方无法区分「调用方没传」和「这一项不存在」，只能当没有。
       *
       * ⚠ 这是一个反例：任何「可观测字段」都不该是调用方可选的。
       * 可选的字段在真实系统里一定会被漏传，而漏传是静默的。
       */
      cmd: opt.cmd || deriveCmd(process.argv),
      heartbeat: isoNow(new Date()),
      expectMin: opt.expectMin ?? null,
      tookOverFrom,
    }
    if (tryCreate(path, formatLock(payload))) {
      /*
       * **抢到就广播可重入令牌**（这是必须的，不是可选的）。
       *
       * 事故：`eda-lock run -- node scripts/build-board.mjs` 里，build-board 会去调
       * `run-all.ps1`，而 run-all 的 `Acquire-Lock` 也要这把锁。若外层包装不告诉它
       * 「我已经在锁内」，它会一直等到 90 分钟超时 —— 而持锁者正是它的父进程。
       * 结果：整条流水线**死锁 90 分钟**，EDA 一次都没被驱动，也没人报错。
       *
       * 实测（2026-12-07T22:57:13+08:00，pid=38336，label=lead-r7-build）：
       * 心跳冻结 15 分钟以上，进程活着，什么都不做。
       *
       * 所以这里写 `process.env`：任何经由本进程 spawn 出去的子孙进程都会继承它，
       * `run-all.ps1` 的 `Acquire-Lock` 看到令牌指向活锁就直接复用。
       * 用 `process.pid`（而不是调用方传的）是因为令牌的语义就是「本进程持有」。
       */
      process.env[TOKEN_ENV] = String(process.pid)
      return { ok: true, lock: readLock(root), tookOverFrom, waitedMs: Date.now() - t0 }
    }

    const a = assess(root, { staleMs: opt.staleMs, hungMs: opt.hungMs })
    lastReason = a.reason

    if (a.state === 'stale' && a.lock) {
      // 安全接管：只有 rename 成功的那个进程能继续创建。
      const quarantine = `${path}.stale.${process.pid}`
      try {
        renameSync(path, quarantine)
        // 拿到了「陈旧锁」的处置权；立刻尝试建新的
        const prevPid = a.lock.pid
        try { unlinkSync(quarantine) } catch { /* 尽力清理 */ }
        tookOverFrom = prevPid
        if (tryCreate(path, formatLock({ ...payload, tookOverFrom: prevPid }))) {
          return { ok: true, lock: readLock(root), tookOverFrom: prevPid, waitedMs: Date.now() - t0 }
        }
        // 有人比我更快建好了 ⇒ 回到正常等待
        continue
      } catch (e) {
        // rename 失败 = 别人先接管了（或锁已消失）。两种都回到循环顶部重读。
        if (e && (e.code === 'ENOENT' || e.code === 'EPERM' || e.code === 'EACCES')) continue
        throw e
      }
    }

    if (Date.now() - t0 >= waitMs) {
      // 用秒显示：--wait-min 0.05 若被 Math.round 成「0 分钟」，是不诚实的读数。
      const waited = Date.now() - t0
      const shown = waited >= 60000 ? Math.round(waited / 60000) + ' 分钟' : Math.round(waited / 1000) + ' 秒'
      return {
        ok: false,
        reason: '等待 EDA 锁超时（等了 ' + shown + '）：' + lastReason,
        holder: readLock(root),
        waitedMs: waited,
      }
    }
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(0, waitMs - (Date.now() - t0)))))
  }
}

/**
 * 放锁。**必须校验所有权** —— 这是本模块存在的最重要理由。
 *
 * `run-all.ps1` 的旧 `Release-Lock` 是「Test-Path 就删」。于是会发生这件事：
 * A 崩溃 → B 判定陈旧并接管 → A 的 `finally` 醒来，把 **B 的锁**删掉 → 第三个进程
 * 立刻能抢到，于是 B 和 C 同时驱动 EDA。**放锁不校验所有权，锁就只是装饰。**
 *
 * @param {{root:string, pid?:number, force?:boolean}} opt
 *   `force:true` 是**手动清理**的逃生口：只有当锁已被判定为**陈旧**时才删，
 *   绝不会删一把活锁。它存在的理由很具体：一次性 `eda-lock acquire` 由外部驱动时，
 *   记录的是那个 CLI 进程的 pid，而它跑完就退出了 —— 于是锁必然「死 pid」。
 *   没有这个口子，那把锁就永远清不掉（每次 release 都被所有权校验拦住）。
 */
export function release(opt) {
  const root = opt.root
  const pid = opt.pid ?? process.pid
  const lock = readLock(root)
  if (!lock) return { released: false, reason: '锁已不存在（可能已超时被接管）', holder: null }

  if (opt.force) {
    const a = assess(root)
    if (a.state === 'live') {
      return { released: false, reason: `拒绝强制放锁：锁仍是活的（${a.reason}）。强制只用于清理陈旧锁。`, holder: lock }
    }
    try {
      unlinkSync(lockPath(root))
      /*
       * 令牌也必须撤掉：否则本进程之后 spawn 出去的子进程会以为「祖父还持有锁」，
       * 于是跳过抢锁直接驱动 EDA —— 而锁其实已经没了。
       * 只在本进程就是令牌持有者时才删，避免误删别人的令牌。
       */
      if (process.env[TOKEN_ENV] === String(pid)) delete process.env[TOKEN_ENV]
      return { released: true, reason: `已强制清理解不了的陈旧锁（pid=${lock.pid}）：${a.reason}`, holder: lock }
    } catch (e) {
      return { released: false, reason: `强制清理失败：${e && e.code}`, holder: lock }
    }
  }

  if (lock.pid !== pid) {
    return {
      released: false,
      reason: `拒绝放锁：锁属于 pid=${lock.pid}，而调用方是 pid=${pid}。` +
        '（放锁不校验所有权会让「崩溃→接管」变成两个进程同时驱动 EDA）' +
        ' 若这把锁确实是陈旧的，用 `eda-lock release --force`。',
      holder: lock,
    }
  }
  try {
    unlinkSync(lockPath(root))
    if (process.env[TOKEN_ENV] === String(pid)) delete process.env[TOKEN_ENV]
    return { released: true, reason: '已放锁', holder: null }
  } catch (e) {
    return { released: false, reason: `放锁失败：${e && e.code}`, holder: lock }
  }
}

/**
 * 打心跳。只有持有者能打（校验 pid），否则会把别人的锁续命。
 * @param {{root:string, pid?:number}} opt
 */
export function heartbeat(opt) {
  const root = opt.root
  const pid = opt.pid ?? process.pid
  const lock = readLock(root)
  if (!lock) return { updated: false, reason: '锁不存在' }
  if (lock.pid !== pid) return { updated: false, reason: `锁属于 pid=${lock.pid}，不是本进程` }
  const next = { ...lock, heartbeat: isoNow(new Date()) }
  try {
    writeFileSync(lock.path, formatLock(next), { encoding: 'utf8' })
    return { updated: true, reason: '心跳已更新' }
  } catch (e) {
    return { updated: false, reason: `写心跳失败：${e && e.code}` }
  }
}

/**
 * 人读的锁状态摘要。用于 `cli/pcb.mjs eda-lock status` 与各闸门的错误信息。
 * @param {string} root
 */
export function status(root) {  const a = assess(root)
  if (a.state === 'none') return { state: 'none', text: '没有 .pipeline.lock —— 当前没有人在驱动 EDA' }
  const l = a.lock
  const mins = l.startEpoch != null ? Math.round((Date.now() - l.startEpoch) / 60000) : null
  const bits = [
    `pid=${l.pid}`,
    mins != null ? `已持有 ${mins} 分钟` : null,
    l.label ? `label=${l.label}` : null,
    l.cmd ? `cmd=${l.cmd.length > 60 ? l.cmd.slice(0, 60) + '…' : l.cmd}` : null,
    l.design ? `design=${l.design}` : null,
    l.expectMin != null ? `预计 ${l.expectMin} 分钟` : null,
    l.tookOverFrom ? `接管自 pid=${l.tookOverFrom}` : null,
  ].filter(Boolean)
  return {
    state: a.state,
    text: `${a.state === 'live' ? '有人正在驱动 EDA' : '陈旧锁（可安全接管）'}：${bits.join(' · ')} —— ${a.reason}`,
  }
}
