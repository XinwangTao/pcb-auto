/**
 * pcb-auto · 进程树工具
 *
 * ## 为什么需要单独一层
 *
 * `child.kill()` / `AbortSignal` 只结束**直接子进程**。而本仓库的 build 是
 * `node → pwsh run-all.ps1 → lceda-pro.exe / python / node` 三层：
 * 杀掉第一层之后，孙进程仍在跑，并且还握着 `.pipeline.lock` 与 EDA session。
 *
 * 实测形态（这次事故）：批量调用 pcb_build 时，多个 pwsh 在锁上排队，
 * 每个下面又挂着子进程；取消/超时只杀了 pwsh 本身，孙进程全部滞留，
 * 提交内存被吃满，之后连新的进程都起不来。
 *
 * 所以：Windows 用 `taskkill /T`（按进程树杀），POSIX 让子进程进独立进程组后
 * `kill(-pgid)`。两条路径都只做一件事 —— 把**整棵树**打掉。
 *
 * 为什么不用 `os.kill(pid, 0)` 之类探活：见 pcb-auto/AGENTS.md，
 * Windows CPython 里那是 `TerminateProcess(handle, 0)`，会把进程真的杀掉。
 * 本文件不提供探活函数，只提供「杀」。
 *
 * @module pcb-auto/core/proc-utils
 */

import { spawn, spawnSync } from 'node:child_process'

export const IS_WINDOWS = process.platform === 'win32'

/**
 * 杀掉 pid 及其全部后代。
 *
 * 返回值是**数据不是异常**：调用方（超时/取消路径）不应该因为杀进程失败
 * 而把一个已经发生的超时变成一次崩溃。
 *
 * @param {number} pid
 * @param {{timeoutMs?: number}} [opts]
 * @returns {{ok: boolean, via: string, detail?: string}}
 */
export function killTree(pid, opts = {}) {
  const n = Number(pid)
  if (!Number.isFinite(n) || n <= 0) return { ok: false, via: 'none', detail: 'bad-pid' }

  if (IS_WINDOWS) {
    const r = spawnSync('taskkill', ['/PID', String(n), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: opts.timeoutMs ?? 15000,
    })
    // taskkill 在「进程已经退出」时退 128；那不是失败，是要达成的状态已经成立。
    const code = typeof r.status === 'number' ? r.status : null
    if (code === 0 || code === 128) return { ok: true, via: 'taskkill', detail: `exit ${code}` }
    return {
      ok: false,
      via: 'taskkill',
      detail: `exit ${code === null ? (r.error && r.error.code) || 'null' : code}`,
    }
  }

  // POSIX：spawnTree 用 detached 建了独立进程组，负 pid 即整组。
  try {
    process.kill(-n, 'SIGKILL')
    return { ok: true, via: 'pgid' }
  } catch (e1) {
    try {
      process.kill(n, 'SIGKILL')
      return { ok: true, via: 'pid', detail: String(e1 && e1.code) }
    } catch (e2) {
      return { ok: false, via: 'none', detail: String(e2 && e2.message ? e2.message : e2) }
    }
  }
}

/**
 * spawn 一个子进程，并让它可被 killTree 整棵打掉。
 *
 * POSIX 上 `detached: true` 会新建进程组（这是 `kill(-pid)` 能一次杀全家的前提）；
 * Windows 上 `detached` 会让进程逃出当前控制台，所以**只在 POSIX 上**设。
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {import('node:child_process').SpawnOptions} [opts]
 */
export function spawnTree(cmd, args, opts = {}) {
  return spawn(cmd, args, {
    ...opts,
    windowsHide: opts.windowsHide ?? true,
    detached: opts.detached ?? !IS_WINDOWS,
  })
}

/**
 * 进程是否还活着 —— **仅测试用**，且刻意不用 `process.kill(pid, 0)`。
 *
 * 用 `tasklist` / `ps` 判断「这个 pid 还在不在进程表里」。返回 true/false；
 * 判断不了时返回 null（不要把它当 false —— 「测不了」和「已经死了」不是一回事）。
 *
 * @param {number} pid
 * @returns {boolean|null}
 */
export function isAlive(pid) {
  const n = Number(pid)
  if (!Number.isFinite(n) || n <= 0) return null
  if (IS_WINDOWS) {
    const r = spawnSync('tasklist', ['/FI', `PID eq ${n}`, '/NH', '/FO', 'CSV'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15000,
    })
    if (r.status !== 0 || typeof r.stdout !== 'string') return null
    // 没有匹配时输出 "INFO: No tasks..."（本地化），不会出现 "<name>","<pid>"
    return r.stdout.includes(`"${n}"`)
  }
  const r = spawnSync('ps', ['-p', String(n), '-o', 'pid='], { encoding: 'utf8', timeout: 15000 })
  if (r.status !== 0) return r.status === 1 ? false : null
  return String(r.stdout || '').trim() !== ''
}
