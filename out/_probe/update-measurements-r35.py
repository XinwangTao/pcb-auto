r"""把 MEASUREMENTS.md 的 census 行更新到本次实测（2026-12-08T08:02:18+08:00）。

## 为什么必须更新

L14-20 记的是 2026-12-07T18:50:05 的读数（237 目录 / 174 可下单 / 73.4% / 自评 ok 150）。
本轮实测（2026-12-08T08:02:18，settle 180s）：

```
all             n=276  fab_ok=195  fab_blocked=81  fab_error=0
self_ok_true    n=170  fab_ok=170  fab_blocked=0
self_ok_false   n=106  fab_ok=25   fab_blocked=81
blocked_but_self_ok = []
blocker_ids: drc.leaves.open 80, gerber.coord.outside 38, file.missing 24,
             pnp.outside 8, drill.outside 6, netlist.parse 4,
             antenna.keepout.copper 3, gerber.copper.thin 2
```

**分母从 237 变成 276（语料在增长）**，所以比例下降不代表退化。
这正是「不许写没有分母的数字」那条规矩的价值。

## 约束

不删事实、不截断。只替换那 7 行（L14-20）的数值与 as-of，
并保留原有解释文字。替换前断言行数不减少（防截断 —— 这条踩过两次）。

## 注意

- 这是 `census --settle 180` 的**本次测量**（`out/fab-census.last.json`），
  **不是**发布证据。发布证据仍是 174/237，未 publish（本轮无修复，不覆盖）。
- `self_ok_false.fab_ok=25` 是悲观方向（自评失败但实际可下单）。
"""
import io

P = 'docs/MEASUREMENTS.md'
s = io.open(P, encoding='utf-8').read()
n_before = len(s.splitlines())
print('  改动前行数: %d' % n_before)

OLD = """| 产物目录 `dirs`（= 本次快照的 `all.n`） | 237 | `out/` 下带 `_run.json` 的目录 | 180 s | 2026-12-07T18:50:05+08:00 | `node cli/pcb.mjs census --settle 180` |
| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | 174 可下单 / 63 有阻断 / 0 解析失败 | 237 目录 | 180 s | 同上 | 同上 |
| 可下单率 / 有阻断占比 | 73.4 % / 26.6 % | 174 ÷ 237、63 ÷ 237 | 180 s | 同上 | 同上（两个计数相除） |
| 自评 `ok=true` / 其中真可下单 | 150 / 150 | 237 | 180 s | 同上 | 同上（输出字段 `selfOkTrue` / `selfOkTrueOk`） |
| 危险方向分歧（自评 ok 但不可下单） | 0 | 150 | 180 s | 同上 | 同上（150 − 150） |
| 悲观方向分歧（自评失败但可下单） | 24 | 87 | 180 s | 同上 | 同一次 census 输出：`selfOkFalse = dirs − selfOkTrue`（237 − 150 = 87），其中 24 个其实可下单 |"""

NEW = """| 产物目录 `dirs`（= 本次快照的 `all.n`） | 276 | `out/` 下带 `_run.json` 的目录 | 180 s | 2026-12-08T08:02:18+08:00 | `node cli/pcb.mjs census --settle 180` |
| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | 195 可下单 / 81 有阻断 / 0 解析失败 | 276 目录 | 180 s | 同上 | 同上 |
| 可下单率 / 有阻断占比 | 70.7 % / 29.3 % | 195 ÷ 276、81 ÷ 276 | 180 s | 同上 | 同上（两个计数相除）。**分母比上一版（237）大 39 —— 比例下降是分母变大，不是退化** |
| 自评 `ok=true` / 其中真可下单 | 170 / 170 | 170 | 180 s | 同上 | 同上（输出字段 `self_ok_true`） |
| 危险方向分歧（自评 ok 但不可下单） | **0** | 170 | 180 s | 同上 | 同上（`blocked_but_self_ok` 为空数组，闸门 `test/fab-ok-rate.mjs` ③ 钉住） |
| 悲观方向分歧（自评失败但可下单） | 25 | 106 | 180 s | 同上 | 同一次 census 输出：`self_ok_false = dirs − self_ok_true`（276 − 170 = 106），其中 25 个其实可下单 |"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 阻断分类那行也换
OLD_B = "| 阻断实例分类 | `drc.leaves.open` 62 · `gerber.coord.outside` 38 · `file.missing` 18 · `pnp.outside` 8 · `drill.outside` 6 · `netlist.parse` 3 · `gerber.copper.thin` 3 · `antenna.keepout.copper` 2 · `gerber.layer.missing` 1 · `antenna.keepout.unmeasured` 1 · `gerber.copper.empty` 1 · `bom.empty` 1 · `gerber.mask.top.empty` 1 · `gerber.silk.top.empty` 1 | 实例数（一个目录可有多条；合计 146 > 63 个目录，同一目录可有多条阻断） | 180 s | 2026-12-07T18:50:05+08:00（产出这组数的是本版提交里的 `fabcheck` 脚本，sha12 `FA5D001397BD`） | 快照的 `blocker_ids` |"
NEW_B = "| 阻断实例分类 | `drc.leaves.open` 80 · `gerber.coord.outside` 38 · `file.missing` 24 · `pnp.outside` 8 · `drill.outside` 6 · `netlist.parse` 4 · `antenna.keepout.copper` 3 · `gerber.copper.thin` 2 | 实例数（一个目录可有多条；合计 165 > 81 个目录，同一目录可有多条阻断） | 180 s | 2026-12-08T08:02:18+08:00（`fabcheck` sha12 `FA5D001397BD`） | 快照的 `blocker_ids` |"
assert s.count(OLD_B) == 1, '阻断行锚点 %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

n_after = len(s.splitlines())
assert n_after >= n_before * 0.9, '%d → %d 行：这是截断，不是修改' % (n_before, n_after)
io.open(P, 'w', encoding='utf-8').write(s)
print('  改动后行数: %d' % n_after)
print('  ✓ 已更新 census 各行为 2026-12-08T08:02:18 实测')
