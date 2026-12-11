"""修 namedSource 正则：加中文「设计」（sch-* 闸门的输出用中文）。

## 实测

`sch-gap-gate` 的完整输出里有：
    [ok] 量到的设计数足够（61 / 61）
    [ok] 「必须达标」的分母非 0（61 个设计）

它有 envFail 守卫（`if (!files.length) envFail(...)`、`measured > 0`、`den > 0`），
**不是静默变绿**。只是我的正则只认英文 `designs`，不认中文「设计」。

## 为什么这不算放宽判据

判据不变：自带样本类闸门在零产物时，输出必须点名样本来源。
这里只是把「来源的写法」补全 —— 中文文档/输出里说「设计」「快照」「构造」
都是同一个意思。漏了中文会导致误报，而误报会让这条闸门被忽略，那才是真的损失。
"""
import io

P = 'test/zero-sample-behaviour.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    const namedSource = /designs|快照|snapshot|构造|fixture|合成|场景/.test(out);"""
NEW = """    // 来源的写法有中英两种：设计/快照/构造 vs designs/snapshot/fixture。
    // 漏掉中文会让 sch-* 这类闸门被误报 —— 而误报多了，这条闸门就会被忽略。
    const namedSource = /designs|设计|快照|snapshot|构造|fixture|合成|场景|样本/.test(out);"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已补中文「设计」「样本」')
