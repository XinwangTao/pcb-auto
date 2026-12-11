r"""撤销 r35 对 MEASUREMENTS.md 的改动。

## 为什么撤销

`test/numbers-consistency.mjs` 的权威源是**发布证据** `out/_probe/fab-census.json`
（当前 237 目录 / 174 可下单 / 73.4%，as-of 2026-12-07T18:50:05+08:00）。
我把 MEASUREMENTS 改成 195/276 之后，闸门立刻报「与快照不符 11 项」并红。

**闸门是对的，我错了。**理由：

- 发布证据是**发布时的追溯基准**，换掉它需要显式 `census publish`（含完整性校验）
- 本轮**零修复**，只是语料自然增长（237 → 276 个目录）
- 把「语料变多」记成一次「发布」，等于污染追溯链
- MEASUREMENTS 是权威页，它的职责是**与发布证据一致**，
  不是「记录我刚跑的一次测量」

⇒ 本轮实测 195/276 的位置是 `out/fab-census.last.json`（本次测量），
由闸门 `test/fab-ok-rate.mjs` 读取并报出。它不进发布证据，也不进 MEASUREMENTS。

## 顺带一个教训

我本来想「MEASUREMENTS 的数字旧了就该更新」——
但旧不等于错。**发布证据的 as-of 就是它的语义的一部分**。
先问「这份数字代表什么」，再决定要不要改它。
"""
import io
import subprocess

P = 'docs/MEASUREMENTS.md'

# 直接用 git 恢复该文件（本轮唯一改动就是我这一个脚本）
r = subprocess.run(['git', 'checkout', '--', P], capture_output=True, text=True)
print('  git checkout 退出码: %d' % r.returncode)
if r.stderr.strip():
    print('  stderr: ' + r.stderr.strip()[:200])

s = io.open(P, encoding='utf-8').read()
lines = s.splitlines()
print('  恢复后行数: %d' % len(lines))

# 断言恢复为旧读数
assert '| 产物目录 `dirs`（= 本次快照的 `all.n`） | 237 |' in s, '没有恢复成 237'
assert '174 可下单 / 63 有阻断' in s, '没有恢复成 174/63'
assert '195 可下单' not in s, '仍含 195（撤销失败）'
print('  ✓ 已恢复为发布证据口径：237 目录 / 174 可下单 / 73.4%')
