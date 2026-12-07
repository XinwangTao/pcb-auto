#!/usr/bin/env node
// _manifest-probe-gate.mjs —— 给 `test/gates-manifest-gate.mjs` 用的**可控探针闸门**。
//
// 它只做两件事：按环境变量决定「要不要在运行期间改写一个输入文件」，然后按环境变量
// 决定自己的退出码。这样 `gates-manifest-gate.mjs` 能把「输入变没变」×「闸门自述
// 退出码」两个维度**穷举**，而不是靠撞大运等一次真实的并发覆盖。
//
// 它自己也注册进 GATES 吗？**不。** 它是测试夹具，不是闸门 ——
// 一道只会按环境变量返回任意退出码的「闸门」如果进了清单，就等于给清单塞了一个
// 可以让人随意操纵的计数项。夹具与闸门必须分开。
//
// 环境变量：
//   PROBE_EXIT=0|1|2     本夹具自己的退出码（缺省 0）
//   PROBE_MUTATE=<相对路径>  在「运行期间」改写这个文件（追加一行）
//                          故意放在最后：模拟真实的「闸门跑到一半，别人把它输入换了」

import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const exitCode = Number(process.env.PROBE_EXIT ?? '0')
const mutate = process.env.PROBE_MUTATE || ''

// 先说明自己要干什么（让人能从 run-gates 的捕获输出里确认夹具真的跑了）
console.log(`PROBE-GATE start exit=${exitCode} mutate=${mutate || '(none)'}`)

// 留一个**执行痕迹**。run-gates 在 PASS 时不回显闸门 stdout，
// 所以「输出里有没有这行」不能用来判断它有没有跑过。标记文件可以。
writeFileSync(join(ROOT, 'out', '_manifest-probe-ran.txt'), `exit=${exitCode} mutate=${mutate} at=${new Date().toISOString()}\n`, 'utf8')

if (mutate) {
  const abs = join(ROOT, mutate)
  try {
    if (existsSync(abs)) appendFileSync(abs, `\n// probe touched at ${new Date().toISOString()}\n`, 'utf8')
    else writeFileSync(abs, `probe created at ${new Date().toISOString()}\n`, 'utf8')
    console.log(`PROBE-GATE mutated ${mutate}`)
  } catch (e) {
    // 夹具改写失败要说出来并退 2（环境问题）：
    // 静默失败会让上层把「没改成」读成「没变化」，于是反向证明假绿。
    console.error(`PROBE-GATE 改写失败：${e && e.message}`)
    process.exit(2)
  }
}

process.exit(Number.isFinite(exitCode) ? exitCode : 0)
