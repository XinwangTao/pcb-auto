"""删掉 ab-comparability 里冗余的 `!r.recovered` 条件，并如实说明。

## 实测（2026-12-07，分母 = out/ 里带 routeState 的 246 个产物）

    recovered=false leaves=0      168
    recovered=false leaves=>0      67
    recovered=false leaves=null     4
    recovered=true  leaves=0        7     ← 全部 leaves=0，没有一个 null

所以「recovered=true 且 leaves===null」的样本数 = **0**。
`!r.recovered` 这个条件**在观测到的语料上永远不会改变结果** ——
它是死代码，反向证明的注入②也因此抓不到（改它不影响任何输出）。

按本轮反复确立的规矩：**不许保留无法失败的条件**。
留着它的问题不是「多一行」，而是它让人以为「recovered 混淆已被处理」，
而实际上真正起作用的判据是 `leaves === null`。

## 保留什么

`leaves === null` 才是真正的判别器：DRC 从未测量。
加上 `routeState !== 'completed'` 限定场景。两条即可。

同时把「recovered=true 的样本 leaves 都是 0」这个**观测事实**写进注释 ——
如果将来出现 recovered=true 且 leaves=null 的样本，那句话会变成假，
人会知道该把条件加回来。
"""
import io

P = 'test/ab-comparability.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """// 危险 = 路由没跑完 且 恢复失败 且 DRC 从未测量 且 fabcheck 说可下单。
// 精确到这个条件才报，否则会把「超时后恢复成功」的合法产物也算进来。
const suspect = rows.filter((r) => r.routeState !== 'completed'
  && !r.recovered
  && r.leaves === null);"""

NEW = """// 危险 = 路由没跑完 且 DRC 从未测量 且 fabcheck 说可下单。
//
// ⚠ 这里**曾经**还有一条 `&& !r.recovered`，已删除：实测（分母 246）
//   「recovered=true 且 leaves===null」的样本 = **0 个**
//   （7 个 recovered=true 的样本 leaves 全是 0）。
//   所以那条条件在任何输入下都不改变结果 —— 死代码，删。
//   反向证明注入②（去掉 !r.recovered 期望变红）抓不到，正是这个证据。
//
//   真正的判别器是 `leaves === null`（DRC 从未测量），不是 recovered。
//   若将来出现 recovered=true 且 leaves=null 的样本，说明这句话不再成立，
//   届时应把这个条件加回来。
const suspect = rows.filter((r) => r.routeState !== 'completed'
  && r.leaves === null);"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# rows 里的 recovered 字段保留（统计用），但注明不再参与判定
s = s.replace(
    "    // routeRecovered=true 表示超时后**重新跑通了**，最终布线完整 —— 那不算缺陷。\n"
    "    // 第一版漏了这个字段，把 2 个合法产物算成危险（又一次混淆变量误判）。\n"
    "    recovered: g.routeRecovered === true,",
    "    // routeRecovered 只用于统计展示，**不参与危险判定**。\n"
    "    // 为什么要展示它：第一版没看这个字段，把 2 个「超时后恢复成功」的合法产物\n"
    "    // 算成了危险（又一次混淆变量误判）。但实测它并不能作为判据（见 suspect 处注释）。\n"
    "    recovered: g.routeRecovered === true,")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已删除冗余的 !r.recovered 并记录理由')
