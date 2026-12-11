"""

### 更正（2026-12-08T03:05+08:00）：上一节把原因归错了

**上一节说「`expand-1.25x` 导致了 `antennaKeepout` 越界报错」。这是错的。**

判据：
- `overhangMil = bMinY − bb.minY` —— **纯 Y 轴公式**
- 那次 expand 是 `x-only`：`1750×1375 → 2188×1375`，**H 完全没变**

Y 轴公式 + H 不变 ⇒ **expand 不可能影响 overhang 的计算。两者无关。**

**仍然成立的部分**：产物板尺寸 2188 ≠ 声明 1750，绝对坐标基准确实变了
（这一点由第 73 道闸门守住，不撤）。

**真正的错因**（下一节 §9.18 详述）：`overhang` 判据**硬编码了底边公式**，
而这个设计的净空盒贴在**上边**。

这正是本 session 第七次「正确动作 + 错误归因」。教训：
**先验证归因的物理链路（哪个数依赖哪个轴），再写进文档。**
`x-only` 三个字就在 `run-all.ps1` 的日志里，看一眼就能否证。
"""

import io

P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()

MARK = '### 更正（2026-12-08T03:05+08:00）'
if MARK in t:
    print('  已有更正，跳过')
else:
    # 插在 §9.17 末尾（§9.17 是当前最后一节）
    t = t.rstrip('\n') + '\n' + __doc__.strip('\n').strip('"').strip() + '\n'
    io.open(P, 'w', encoding='utf-8').write(t)
    print('  已在 §9.17 末尾追加更正段')
