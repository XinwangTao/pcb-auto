"""修 --fix 的两个问题：
① ESM 里没有 require → 顶层 import spawnSync
② 同一个 `spec "anchor"` 在文档里出现多次 → 应当**全部替换**（同一引用重复出现），
   而不是跳过。当前跳过导致 8259 那处永远修不了。

为什么「多次出现可以全替换」：
  字符串完全一致（同样的行号 + 同样的锚点文本）意味着这两处**指向同一个代码位置**。
  既然位移量一致，两处都该改成同一个新行号。
  若两次出现其实想指不同位置，那是文档本身的问题 —— 但那种情况文本不会完全相同。
"""
import io

P = 'test/doc-refs.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 顶层 import spawnSync
OLD1 = "import { existsSync, readFileSync, writeFileSync } from 'node:fs'"
NEW1 = ("import { existsSync, readFileSync, writeFileSync } from 'node:fs'\n"
        "import { spawnSync } from 'node:child_process'")
assert s.count(OLD1) == 1, '导入锚点不唯一'
s = s.replace(OLD1, NEW1)

# ② 去掉函数体内的 require
OLD2 = "      const { spawnSync } = require('node:child_process')\n"
assert s.count(OLD2) == 1, 'require 锚点不唯一'
s = s.replace(OLD2, '')

# ③ 多次出现 → 全部替换
OLD3 = """      const count = text.split(from).length - 1
      if (count !== 1) {
        skipped.push({ doc, ref: it.ref, anchor: it.anchor, why: `文档里「${from}」出现 ${count} 次，不是 1 次` })
        continue
      }
      text = text.replace(from, to)
      fixed.push({ doc, ...it })"""
NEW3 = """      const count = text.split(from).length - 1
      if (count === 0) {
        skipped.push({ doc, ref: it.ref, anchor: it.anchor, why: `文档里找不到「${from}」` })
        continue
      }
      // 出现多次 ⇒ 同一引用在文档里重复（同样的行号 + 同样的锚点 ⇒ 指向同一处代码）。
      // 位移量一致，所以**全部**改成同一个新行号才对。
      // 跳过它们会让这类引用永远修不掉（实测 8259「let coverage = null;」在 L34 与 L170 各一次）。
      text = text.split(from).join(to)
      fixed.push({ doc, ...it, occurrences: count })"""
assert s.count(OLD3) == 1, '替换锚点不唯一'
s = s.replace(OLD3, NEW3)

# ④ 打印时带上重复次数
OLD4 = "        console.log(`  ✓ ${f.doc}  ${f.oldSpec} → ${f.newSpec}  「${f.anchor}」（位移 ${f.delta > 0 ? '+' : ''}${f.delta}）`)"
NEW4 = ("        console.log(`  ✓ ${f.doc}  ${f.oldSpec} → ${f.newSpec}  「${f.anchor}」`\n"
        "          + `（位移 ${f.delta > 0 ? '+' : ''}${f.delta}`\n"
        "          + `${f.occurrences > 1 ? `，${f.occurrences} 处同文本一并修正` : ''}）`)")
assert s.count(OLD4) == 1, '打印锚点不唯一'
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 --fix 的两个问题')
