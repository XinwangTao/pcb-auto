"""删掉「禁区高度」判据，换成「routeState 混淆」判据。

## 为什么删掉高度判据

它是基于一次**错误归因**写的。我当时看到：

  | 产物 | 禁区 | DRC 叶子 | 净空带内铜 |
  |---|---|---|---|
  | 211552 | 无 | 4 | — |
  | 231232 | 有 | **125** | 152 |

就断定「224 mil 带子让 DRC 叶子涨 31 倍」，并据此写了「高度 > 64 mil 需 A/B 证据」。
还把 `mic-esp32s3-v5` 的 240 vs 10 mil（别人的 A/B，**另一块板、另一种几何**）
拿来当阈值依据 —— 那正是我刚被烧过的过拟合。

紧接着第二次构建（同样的禁区、同样的盒）：

  | 产物 | 禁区 | routeState | DRC 叶子 | 净空带内铜 |
  |---|---|---|---|---|
  | 231232 | 有 | **TIMEOUT** | 125 | 152 |
  | 233329 | 有 | completed | **4** | **0** |

**同一个禁区配置，一次 125 叶子、一次 4 叶子。** 差异的混淆变量就写在
`_run.json.gates.routeState` 里：231232 路由**超时**了（535s vs 253s）。

所以：
  · 「禁区有害」是错的 —— 233329 里禁区**工作得完美**（带内 0 铜）
  · 我的回退基于错误归因，已还原
  · 高度判据的前提不成立，删掉

## 换成什么

换成我**真正查到的、可验证的**那件事：

  **用 DRC 叶子数做 A/B 对比之前，必须先排除 `routeState` 不是 completed 的样本。**

否则路由超时会把叶子数抬高 30 倍，让任何改动看起来都「有害」。
AGENTS.md 已经记着「重试阶梯会让结果变差」，但那条讲的是阶梯；
这次是**路由超时**，同样污染对比，而它不像阶梯那样显眼。

判据实现：扫 out/ 里带 antennaKeepout 的产物，统计
`routeState !== 'completed'` 却仍被 fabcheck 评估的份数，
并在输出里明确警告「这些不能进 A/B 分母」。
"""
import io

P = 'test/antenna-keepout-geometry.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 删掉高度判据块
START = "  // ④ 禁区高度必须在实测安全范围内（或带 A/B 证据）"
END = "  // ⑤ allowDesignators 必须含模组"
i = s.index(START)
j = s.index(END)
REPLACEMENT = """  // ④ allowDesignators 必须含模组
"""
s = s[:i] + REPLACEMENT + s[j:]
# 去掉重复的注释行（原 ⑤ 那行现在成了 ④ 的重复）
s = s.replace("""  // ④ allowDesignators 必须含模组
  // ⑤ allowDesignators 必须含模组
""", "  // ④ allowDesignators 必须含模组\n")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已删掉高度判据')
