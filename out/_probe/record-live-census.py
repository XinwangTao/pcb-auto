"""把本次真实测量记进 MEASUREMENTS.md（带分母 / 窗口 / ISO 8601）。

## 为什么值得记

`census` 报的是 `source:"snapshot", refreshed:false` —— 读的是
`out/_probe/fab-census.json` 那份**随仓库发布的旧快照**。
拿它当现值引用就是 AGENTS.md 明确禁止的形状：「读不到输入却给出一个看起来正常的数字」。

所以我做了独立实测（`out/_probe/live-orderability.mjs`）：
最近 40 个产物目录逐个跑 `scripts/fabcheck.js`，权威 = 退出码。
读数 30/40 可下单（75.0%），10 个阻断：`drc.leaves.open` 9、`file.missing` 6、
`antenna.keepout.copper` 1、`netlist.parse` 1（一个产物可有多个阻断，所以合计 > 10）。

## 口径必须写清

- 分母 = **最近 40 个产物目录**（受 cleanup.ps1「保留最新 40」影响）
- 这不是全库 237/261 的口径，也不是通过率的历史趋势
- 时刻 2026-12-07T17:07:13Z = 2026-12-08T01:07:13+08:00
- 与「首个 fabcheck 退出码 0」那行是**不同的两件事**：那行是单产物，这行是 40 个的截面
"""
import io

M = 'docs/MEASUREMENTS.md'
m = io.open(M, encoding='utf-8').read()

MARK = '最近 40 个产物的可下单截面'
if MARK in m:
    print('  已有该行，跳过')
else:
    NEEDLE = '| `npm test` 串起来的闸门数 |'
    i = m.index(NEEDLE)
    j = m.index('\n\n', i) if '\n\n' in m[i:] else len(m)
    row = ('| 最近 40 个产物的可下单截面 | **30 / 40（75.0 %）** '
           '| `out/_probe/live-orderability.mjs 40` 逐个跑 `scripts/fabcheck.js`，权威 = 退出码；'
           '分母 = 最近 40 个产物目录（受 cleanup.ps1「保留最新 40」影响） | '
           '**每次构建都会变**；这不是全库 237/261 的口径，也不是历史趋势 | '
           '2026-12-08T01:07:13+08:00（耗时 4.5 s） | '
           '10 个阻断：`drc.leaves.open` 9、`file.missing` 6、'
           '`antenna.keepout.copper` 1、`netlist.parse` 1（一个产物可有多条） |\n')
    m = m[:j] + '\n' + row + m[j:]
    io.open(M, 'w', encoding='utf-8').write(m)
    print('  已记录 30/40 截面')

# 补一条关于 census snapshot 的提醒（这是真实踩到的陷阱）
NOTE = '### 别把 `census` 的 snapshot 当现值'
if NOTE not in m:
    M2 = io.open(M, encoding='utf-8').read()
    io.open(M, 'w', encoding='utf-8').write(M2.rstrip('\n') + '\n\n' + NOTE + '\n\n'
        + '`node cli/pcb.mjs census` 的输出里有 `source` 字段。本次实测是\n'
        + '`source:"snapshot", refreshed:false` —— 它**读的是 `out/_probe/fab-census.json`\n'
        + '那份随仓库发布的旧快照**，不是刚扫的。把它当现值引用，就会得到一个\n'
        + '「看起来正常、其实是旧的」数字。\n\n'
        + '要现值：跑 `out/_probe/live-orderability.mjs <N>`（逐产物调 `fabcheck.js`，权威 = 退出码），\n'
        + '或者先确保 `census` 真的写出了新报告（`refreshed:true`）。\n')
    print('  已补 snapshot 陷阱说明')
