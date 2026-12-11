## 9.10 · 找到了目标第 2 条头号阻断的机制性根因：槽矩形朝向整体反了

### 结论先说

`esp32-usbc` 那 4 个 `Clearance Error | Slot Region to Track` 永远消不掉，
根因不在 clearance，而在**槽矩形朝向判反了 180°**：

`scripts/pipeline3.js` L6564-6565：

```js
const horiz = Math.abs(((rot % 180) + 180) % 180) < 45;
const hx = horiz ? len / 2 : d / 2, hy = horiz ? d / 2 : len / 2;
```

`rot = 180` ⇒ `(180%180+180)%180 = 0` ⇒ `horiz = true`（长轴沿 X）。
而钻孔文件的 **G85 槽段**（制造业权威）在同一个槽上给的是 `Δx = 0, Δy = 0.7 mm`
—— 长轴沿 **Y**。

### 实测（分母 = out/ 里带 `slotHoleUsed` 遥测的 **12** 个产物 / **24** 条槽）

中心匹配容差 15 mil，扫描时刻 2026-12-08（Asia/Shanghai），受 `cleanup.ps1` 影响：

| 读数 | 条数 |
|---|---|
| 可对照 | 24 |
| **朝向一致** | **0（0.0 %）** |
| **朝向不一致** | **24（100.0 %）** |
| 无钻孔文件 | 0 个产物 |
| 中心匹配失败 | 0 条 |

**24 条全部不一致，零例外。** 而且方向是完全反的，不是随机错：

| pipeline 判定 | 钻孔实际 | 条数 |
|---|---|---|
| 水平 | 竖直 | 14 |
| 竖直 | 水平 | 10 |

样本跨 5 个设计（`AI_ESP32_C3_最小系统_13pc12u`、`AI_USB_C_入口板_8pvva6`、
`ESP32S3_Wireless_Mic`、`ESP32S3_Wireless_Mic_V5` 等），中心距 0.3–0.7 mil：

| 设计 | slotXY | pipeline | 钻孔 |
|---|---|---|---|
| AI_ESP32_C3_最小系统_13pc12u | [247,−290] | 59×32 | **31×59** |
| AI_USB_C_入口板_8pvva6 | [257,−290] | 59×31 | **31×59** |
| ESP32S3_Wireless_Mic_V5 | [133,−390] | 32×59 | **59×31** |

### 它怎么造成「修不动」

`clearance` 修违规时按这个矩形推算走廊、推走线。矩形旋转 90° 后推离的是**错误方向的边缘**，
真槽边上仍然违规。日志里两步互证：

```
clearanceRound:    {"round":0,"violations":4,"fixed":4}
clearanceReverted: {"from":4,"to":9,"deleted":6,"restored":4,
                    "why":"这一轮 clearance 越修越多，整轮撤回"}
```

修 4 条 → 变 9 条 → 整轮撤回 → 最终仍是 4 个叶子。

### 这解释了前三轮为什么都没成

| 尝试 | 结果 | 现在看是为什么 |
|---|---|---|
| 自动探测建槽禁区（第 10 轮） | `found` 恒 0（248/248） | 查 Fill 而非 Pad，与朝向无关，另一处缺陷 |
| 声明式 `_copperVoids`（第 11 轮） | 建成了但被穿过，叶子 4→7 | 禁区矩形是**我按钻孔权威几何算的**（竖直），而 clearance 仍按旋转 90° 的矩形推，两套几何互相打 |
| 调设计参数（本轮备选） | 未做 | 不需要了 —— 根因不在参数 |

第二条特别值得记：我给的禁区几何**是对的**，但底层 clearance 用的几何**是错的**，
两套不一致，于是禁区把走线挤到别处、反而多出 `Prohibited Region` 与 `SMD Pad` 违规。
**「我算对了」不等于「系统会按我算的做」。**

### 落地：`test/slot-orientation.mjs`

- 从 `Gerber.zip` → `Drill_PTH_Through.DRL` 的 G85 段取权威朝向
- 与遥测 `slotHoleUsed.holeBox` 按中心匹配（容差 15 mil）后比较
- 报表：可对照条数 / 一致 / 不一致 / 方向分布 / 样本
- 已声明状态（100% 不一致 + 根因 + 修点 + 收紧条件），出现「一致」样本会提示复核
- 反向证明 4 处注入：声明不符→红、槽解析空→退 2、遥测名错→退 2、python 缺失→退 2

**不修**：修点在 `scripts/pipeline3.js` L6564，由另一条会话持有（本轮持续 `M`）。

### 顺带修掉一个自己写的「静默吞错」

闸门第一版 `catch { return null }`，把「读失败」与「没有钻孔文件」混成一个 `null`。
于是 12 个产物全被算成「无钻孔文件」，闸门打印「一条可对照的槽都没有」——
而真因是 `execFileSync` 的 `timeout` 被我写成了字符串 `'120000'`（必抛），
**一个必抛的参数错，被我自己的 catch 吞成了「数据不存在」**。

现在返回三态：`ok` / `no-file` / `error`，并且 `error` 会让闸门报红
（新增判据⓪「没有产物读失败」）。这正是 AGENTS.md 禁止的
「`catch {}` 退回空集合」形状 —— 空集合会让下游报出一份「全都坏了」的结论，
而真正的原因是没有输入。

### 复算

```powershell
node test/slot-orientation.mjs               # 24 条可对照，24 条朝向相反
python out/_probe/prove-slot-orientation.py  # 4 处注入全按预期
node out/_probe/slot-orientation-census.mjs  # 全库普查原始读数
node out/_probe/check-slot-orientation.mjs   # 单产物逐条对照 + clearance 证据链
```
