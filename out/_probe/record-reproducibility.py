"""记录「esp32-usbc 连续两次构建均可下单」这个更强的读数。

## 为什么比单次更有价值

上一版只有 1 个可下单产物（n=1）—— 单次读数不能排除偶然。
本轮又跑了一次同设计构建：**两次都 exit 0、0 阻断、0 DRC 叶子**，
耗时 206s / 186s，构建总耗时 235.9s / 214.2s。

n=2 仍然不是「率」，但至少证明**可复现**，不是一次侥幸。
"""
import io

M = 'docs/MEASUREMENTS.md'
m = io.open(M, encoding='utf-8').read()

MARK = 'esp32-usbc 连续构建可下单'
if MARK in m:
    print('  已有该行，跳过')
else:
    NEEDLE = '| `npm test` 串起来的闸门数 |'
    i = m.index(NEEDLE)
    j = m.index('\n\n', i) if '\n\n' in m[i:] else len(m)
    row = ('| esp32-usbc 连续构建可下单 | **2 / 2 次构建**（均 exit 0、0 阻断、0 DRC 叶子） '
           '| 分母 = 同一设计（`designs/esp32-usbc.json`）在修复后的**连续两次** `build-board`；'
           '每次都用 `scripts/fabcheck.js` 退出码判定 | '
           '**n=2 不是「率」**，只证明可复现，不证明长期稳定；设计改动会让它归零重算 | '
           '2026-12-08T01:07:13+08:00（235.9 s）与 01:14:58+08:00（214.2 s） | '
           '产物 `…005227` 与 `…011126`；`orderable:true`、`blockerCount:0`、`drcLeafCount:0`；'
           '两次流水线段 206 s / 186 s |\n')
    m = m[:j] + '\n' + row + m[j:]
    io.open(M, 'w', encoding='utf-8').write(m)
    print('  已记录 n=2 可复现读数')
