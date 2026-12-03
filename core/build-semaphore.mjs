/**
 * pcb-auto · 进程内并发闸门
 *
 * ## 它修的是什么
 *
 * `build()` 以前每调一次就立刻 `spawn` 一个 `pwsh run-all.ps1`。而 run-all 的
 * 全局锁（`.pipeline.lock`）是**排队**语义：抢不到每 10s 重试，最长等 90 分钟。
 * 于是批量发 N 个 build 时，真的会有 N 个 pwsh 同时活着在锁上排队 ——
 * 每个还先加载一遍 PowerShell 运行时。实测这就是「提交内存打满 → 起不来」。
 *
 * 正确的做法不是让它们排队，而是**根本不要同时把它们拉起来**：
 * 在 spawn 之前就在本进程里排队。限制的是「已拉起的子进程数」，不是「吞吐」。
 *
 * ## 为什么默认是 3 而不是 1
 *
 * 1 会让「本来能并行的」变成串行，而真正的瓶颈是 EDA session 只有一个，
 * run-all 自己的文件锁会把并行的部分再串起来。所以 3 是一个保守的上限：
 * 既不让进程数失控，也不把已经排队的调用变成无意义的等待。
 * 可用 `PCB_AUTO_MAX_BUILDS`（或兼容旧名 `PCB_MAX_BUILDS`）覆盖。
 *
 * census 单独一把闸门、默认 1：普查本身是顺序扫目录，并发跑多份只会
 * 互相抢磁盘与 node 进程，收益为零。
 *
 * @module pcb-auto/core/build-semaphore
 */

/**
 * 读一个正整数环境变量。
 * @param {string[]} names 依次尝试的变量名
 * @param {number} dflt
 */
function readLimit(names, dflt) {
  for (const name of names) {
    const raw = process.env[name]
    if (raw === undefined || String(raw).trim() === '') continue
    const v = Number(raw)
    if (Number.isFinite(v) && v >= 1) return Math.floor(v)
    // 显式给了一个坏值：不要静默退回默认值 —— 那会让「我设了 8」和
    // 「我设错了」看起来一样。写到 stderr，仍用默认值继续（不能因此罢工）。
    process.stderr.write(`[pcb-auto] 忽略无效的 ${name}=${JSON.stringify(raw)}，使用默认 ${dflt}\n`)
  }
  return dflt
}

function abortError() {
  const err = new Error('aborted while waiting for a concurrency slot')
  err.name = 'AbortError'
  return err
}

/** 一个带排队、峰值统计、可取消的计数信号量。 */
export class Semaphore {
  /**
   * @param {number} limit 同时持有的最大数量
   * @param {string} [name] 仅用于统计输出
   */
  constructor(limit, name = 'sem') {
    this.limit = Math.max(1, Math.floor(Number(limit) || 1))
    this.name = name
    this.active = 0
    this.peak = 0
    this.waiting = []
  }

  /**
   * 拿一个名额。返回 release 函数（幂等）。
   * @param {{signal?: AbortSignal}} [opts]
   * @returns {Promise<() => void>}
   */
  acquire(opts = {}) {
    const signal = opts.signal
    if (signal && signal.aborted) return Promise.reject(abortError())

    if (this.active < this.limit) {
      this.active += 1
      this.peak = Math.max(this.peak, this.active)
      return Promise.resolve(this._makeRelease())
    }

    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal: null, onAbort: null }
      if (signal) {
        waiter.signal = signal
        waiter.onAbort = () => {
          const i = this.waiting.indexOf(waiter)
          if (i >= 0) this.waiting.splice(i, 1)
          reject(abortError())
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiting.push(waiter)
    })
  }

  /** 不排队，拿不到就返回 null。 */
  tryAcquire() {
    if (this.active >= this.limit) return null
    this.active += 1
    this.peak = Math.max(this.peak, this.active)
    return this._makeRelease()
  }

  _makeRelease() {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.waiting.shift()
      if (next) {
        if (next.signal && next.onAbort) {
          next.signal.removeEventListener('abort', next.onAbort)
        }
        // 名额直接转交给队首：active 不变，峰值也不会因为交接而虚高。
        next.resolve(this._makeRelease())
        return
      }
      this.active = Math.max(0, this.active - 1)
    }
  }

  stats() {
    return { name: this.name, limit: this.limit, active: this.active, queued: this.waiting.length, peak: this.peak }
  }
}

/** build 的全局闸门（一个进程里只有这一个实例）。 */
export const buildLimiter = new Semaphore(
  readLimit(['PCB_AUTO_MAX_BUILDS', 'PCB_MAX_BUILDS'], 3),
  'build',
)

/** census 的全局闸门：默认 1，避免多份普查同时抢磁盘。 */
export const censusLimiter = new Semaphore(
  readLimit(['PCB_AUTO_MAX_CENSUS', 'PCB_MAX_CENSUS'], 1),
  'census',
)

/** 给验收/测试读的并发峰值快照。 */
export function limiterStats() {
  return { build: buildLimiter.stats(), census: censusLimiter.stats() }
}
