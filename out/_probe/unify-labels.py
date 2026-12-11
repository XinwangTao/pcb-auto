"""统一反例 label：以断言名开头，后面跟描述。

## 为什么

覆盖率闸门收紧后还剩 9 条「没有反例」，逐条看都是 **label 与断言名不一致**，
不是真缺口：

| 断言名 | 现在的 label | 问题 |
|---|---|---|
| `螺柱数量正确（截面环数）` | `环数期望必须跟着孔数走` | 完全不同 |
| `base 体积量级正确（±25%，只抓结构性错误）` | `base 体积量级正确` | 少括号后缀 |
| `产物 ${f} 存在` | `缺 enclosure.step` | 没写断言名 |
| `产物 ${f} 非空` | `产物文件过小` | 没写断言名 |
| `${c.des} 开口覆盖板厚` | `开口没覆盖板厚` | 少 `${c.des}` 前缀 |
| `${c.des} 开口切穿侧壁` | `开口切深不够` | 同上 |
| `${c.des} 选墙依据标注为 rotation` | `选墙依据写成 guess` | 同上 |
| `天线 ${m.des} 朝向可判定` | `模组封装不在几何表` | 没写断言名 |
| `天线 ${m.des} 朝外（朝 ${m.antennaSide}）` | `天线埋在板内` | 没写断言名 |

## 原则

反例 label 应当**直接说出它在测哪条判据**。这样：
- 人看到红，立刻知道是哪条判据的反例没造对
- 覆盖率闸门能精确匹配，不需要模糊规则
- 判据改名时，反例 label 也自然要跟着改（这本身是个有用的提醒）

`USB1` 是实际位号，而断言里的 `${c.des}` 会展开成 `USB1`（从 loopValues 抽不到，
但可以从 cutout 的 des 推断）。这里用「USB1 开口覆盖板厚」的形式，
并在闸门侧把 `${c.des}` 也展开成样本里的实际位号。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

SUBS = [
    # 环数
    ("check('★ 环数期望必须跟着孔数走（3 孔板 → 8 环）'",
     "check('★ 螺柱数量正确（截面环数）：3 孔板 → 8 环'"),
    # 体积（补括号后缀）
    ("['base 体积量级正确', (p) => { p.base.volume *= 2; }, /base 体积量级正确/]",
     "['base 体积量级正确（±25%，只抓结构性错误）', (p) => { p.base.volume *= 2; }, /base 体积量级正确/]"),
    # 产物存在/非空
    ("check('★ 缺 enclosure.step → exit 1'",
     "check('★ 产物 enclosure.step 存在：缺文件 → exit 1'"),
    ("check('★ 缺 step → 指出不存在'",
     "check('★ 产物 enclosure.step 存在：指出不存在'"),
    ("check('★ 产物文件过小 → exit 1'",
     "check('★ 产物 enclosure.step 非空：文件过小 → exit 1'"),
    ("check('★ 过小 → 指出字节数不足'",
     "check('★ 产物 enclosure.step 非空：指出字节数不足'"),
    # 开口三条
    ("check('★ 开口没覆盖板厚 → 必须 exit 1'",
     "check('★ USB1 开口覆盖板厚：没覆盖 → must exit 1'"),
    ("check('★ 开口切深不够（没切穿侧壁）→ 必须 exit 1'",
     "check('★ USB1 开口切穿侧壁：切深不够 → must exit 1'"),
    ("check('★ 选墙依据写成 guess（非 rotation）→ exit 1'",
     "check('★ USB1 选墙依据标注为 rotation：写成 guess → exit 1'"),
    ("check('★ 依据不对 → 指出应为 rotation'",
     "check('★ USB1 选墙依据标注为 rotation：指出应为 rotation'"),
    # 天线两条
    ("check('★ 模组封装不在几何表 → exit 1（不许沉默）'",
     "check('★ 天线 U1 朝向可判定：模组封装不在几何表 → exit 1（不许沉默）'"),
    ("check('★ 说来由'",
     "check('★ 天线 U1 朝向可判定：说来由'"),
    ("check('★ 天线埋在板内 13.6mm → exit 1'",
     "check('★ 天线 U1 朝外（朝 -Y）：埋在板内 13.6mm → exit 1'"),
    ("check('★ 埋天线 → 指出埋深'",
     "check('★ 天线 U1 朝外（朝 -Y）：指出埋深'"),
]

n = 0
for old, new in SUBS:
    c = s.count(old)
    if c == 1:
        s = s.replace(old, new)
        n += 1
    else:
        print(f'  ⚠ 跳过（出现 {c} 次）: {old[:56]}')

io.open(P, 'w', encoding='utf-8').write(s)
print(f'  已改 {n} / {len(SUBS)} 处 label')
