"""把「未核对」从 chk 断言改成 console.log 展示。

## 问题

我写的是：

    chk(`${c.des} 开口切向跨度覆盖连接器（未核对）`, true, '...')

`cond` 恒为 `true` ⇒ **这条断言永不失败**。
而我自己反复写过的规则是：**「一个不可能失败的条件不是防线，是幻觉」**，
应当删掉或改成纯展示。

它被 `test/negative-coverage.mjs` 抓到了（32 条断言里 1 条没有反例）——
那道闸门正是为了这个存在的。

## 两种改法

A. 补一个反例 —— 但造不出来：条件恒真，注入什么都红不了。
B. **改成 console.log 展示** —— 它本来就不是断言，只是告诉读者「这项没核对」。

选 B。这保留了「不适用 ≠ 失败，但必须说出来」的诚实，
又不假装它是一条防线。
"""
import io

P = 'scripts/_enclosure-verify.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """      } else {
        // 不适用 ≠ 失败。但必须说出来，否则「没核对」会被读成「核对过」。
        chk(`${c.des} 开口切向跨度覆盖连接器（未核对）`, true,
          `封装「${String(row.footprint || c.footprint || '')}」不是 USB-C，`
          + `没有实测实体宽度 ⇒ 这一项不判（不是通过，是没核对）`);
      }"""

NEW = """      } else {
        // 不适用 ≠ 失败。但必须说出来，否则「没核对」会被读成「核对过」。
        //
        // 这里**不用 chk**：`chk(..., true, ...)` 是一条永不失败的断言，
        // 而「一个不可能失败的条件不是防线，是幻觉」。它被抓过 ——
        // test/negative-coverage.mjs 报「32 条断言里 1 条没有反例」，
        // 因为恒真条件造不出反例。它本来就不是断言，只是告知读者。
        if (!quiet) {
          console.log(`  ${C.dim}– ${c.des} 开口切向跨度覆盖连接器：未核对`
            + `（封装「${String(row.footprint || c.footprint || '')}」不是 USB-C，`
            + `没有实测实体宽度 ⇒ 不是通过，是没核对）${C.reset}`);
        }
      }"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# C 常量是否存在？
if "const C = {" not in s:
    print('  ⚠ 脚本里没有颜色常量 C —— 需要补')
io.open(P, 'w', encoding='utf-8').write(s)
print('  已把「未核对」改成 console.log 展示')
