"""修错字 + 写反向证明。

## 错字

「有盒或无力 < 2」→「有盒或无盒 < 2」

## 反向证明（6 处注入）

① 造一组「有盒归零率 = 无盒」→ 判据②红 → exit 1
② 造一组「有盒归零率 < 无盒」→ 判据②红 → exit 1
③ 造「有盒归零率 > 无盒」→ 通过 → exit 0
④ 造「恒定类型 > 0」→ 必须被点名（不是红，但要在输出里出现）
⑤ 全语料没有可测分组 → exit 2
⑥ 真语料 → PASS exit 0
"""
import io

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()
s = s.replace('有盒或无力 < 2', '有盒或无盒 < 2')
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修错字')
