#!/usr/bin/env node
/**
 * 用 **CI 的检查范围** 跑整套闸门：只已跟踪文件。
 *
 * ## 为什么需要这个文件
 *
 * 闸门默认检查「已跟踪 ∪ 未跟踪」，这是对的 —— 新写的文件恰恰是最可能出问题的
 * 一批，只看已跟踪等于对新文件瞎掉（这条论证写在 `dev-path-scan.mjs` 与
 * `syntax-gate.mjs` 各自的注释里，别在这里复述）。
 *
 * 但在一个**脏工作树**上，那个口径会红，而红的原因可能完全不在这台机器要交付的
 * 东西里：别人的在飞视频中间产物（渲染帧、一次性探针、抓下来的运行参数）本来
 * 就不会被推送。于是出现「本地红、CI 绿」，人分不清是「我改坏了」还是
 * 「工作树里有别人的 WIP」—— 这两种情况的处置完全相反。
 *
 * 所以把「CI 会看到什么」做成一条**能自己跑的命令**：
 *
 *   npm run test:ci
 *
 * 它等价于「在一份干净 clone 上跑 `npm test`」，因为干净 clone 里未跟踪文件为空，
 * `full` 与 `tracked` 两个集合相同。
 *
 * ## 它为什么不算把闸门关掉
 *
 * 1. 范围收窄发生在 `test/_git.mjs` 的 `untrackedFileLines()`，那里**会打印被跳过
 *    的未跟踪文件数量**。少看了多少，输出里写着。
 * 2. `npm test`（默认）仍然是完整口径，没有被动过。
 * 3. 不认识的 `PCB_AUTO_GATE_SCOPE` 值退 2，不猜。
 *
 * 换句话说：这不是「关掉检查」，是「声明检查范围并量化差额」。
 *
 * @module pcb-auto/test/run-ci-scope
 */

import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))

const env = { ...process.env, PCB_AUTO_GATE_SCOPE: 'tracked' }

// `npm` 在 Windows 上是 `npm.cmd`，只有经过 shell 才能执行。
// `shell: true` 在两侧都成立，代价是要把整条命令交给 shell —— 这里没有用户输入，
// 命令是常量，所以不引入注入面。
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const r = spawnSync(npm, ['test'], { cwd: ROOT, env, stdio: 'inherit', shell: true })

if (r.error) {
  process.stderr.write(`\n[env] 拉起 npm test 失败：${r.error.message}\n`)
  process.exit(2)
}

// npm 自己会用退出码表达「某个闸门红了」（1）。信号中断（null）与「没能运行」都归 2，
// 与仓库既定的 0/1/2 三态一致：0 通过 / 1 有结论且为否 / 2 没能测完。
const code = r.status === null ? 2 : r.status
if (r.signal) {
  process.stderr.write(`\n[env] npm test 被信号 ${r.signal} 终止 —— 归 2（没能测完），不是 1。\n`)
}
process.exit(code)
