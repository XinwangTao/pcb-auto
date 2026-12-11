## 9.11 · 目标第 2 条达成：`esp32-usbc` 首次 `pcb_fabcheck` 退出码 0

> 14 轮。这一节记录它是怎么被解开的，以及前 13 轮为什么都没成。

### 结果（三处独立复核一致）

产物 `out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227`，构建 2026-12-08T00:52–00:56+08:00（235.9 s）：

| 复核方式 | 读数 |
|---|---|
| `node scripts/fabcheck.js <dir>` | **exit 0**，`"verdict": "PASS"`，**0 阻断** / 2 警告 / 7 说明 |
| `node cli/pcb.mjs fabcheck <dir>` | `"orderable":true, "exitCode":0, "blockerCount":0` |
| `node cli/pcb.mjs verify` | `"verdict":"PASS", pass:21, fail:0, errorCount:0, nosample:0` |

配套读数：`drcPassed=true`、`drcLeafCount=0`、`routeState=completed`、耗时 206 s（流水线段）。

### 根因：DRC 说的「Slot Region」不是槽，是**不镀铜的定位柱**

前 13 轮一直把 DRC 的 `Clearance Error | Slot Region to Track` 当成「槽孔」问题，
去建槽禁布区（第 10/11 轮）、去修槽朝向（第 13 轮）—— 全都没解决。

这一轮换了个问法：**那个障碍物到底是什么？**

| 读数 | 值 |
|---|---|
| DRC 障碍物 bbox | 24.5 × 24.5 mil（正方形） |
| 中心 | (531.17, −270.47) / (302.83, −270.47) |
| `Drill_NPTH_Through.DRL` T01 | **0.6 mm = 23.62 mil** |
| 柱心与障碍物中心距离 | **0.0 mil** |
| 尺寸差 | 24.5 − 23.62 ≈ 0.9 mil（每侧约 0.45 mil 余量） |

⇒ **那是 TYPE-C 的 0.6 mm NPTH 定位柱**（不镀铜圆孔），DRC 把它归类成 `Slot Region`。

再用 `dist(叶子, 柱心) − 柱半径 ≈ cur` 验证那 4 个叶子：
**4 条里 3 条吻合**（偏差 0.03 / 0.04 / 1.37 mil），第 4 条偏差 3.75 mil 但方向一致。

**这不是单板现象。** 全库普查（`test/drc-slot-is-npth.mjs`，分母 = 45 个产物 / 105 条
`slotGeoCmp` 障碍物，扫描 2026-12-08）：

| 分类 | 条数 | 占比 |
|---|---|---|
| **实为 NPTH 定位柱** | **44** | **41.9 %** |
| 附近无 NPTH（可能是真槽） | 61 | 58.1 % |
| 接近但尺寸/中心不符 | 0 | 0.0 % |

### 为什么此前查不到：诊断报了一个「看起来正常」的 0

`pipeline3.js` L4729-4756 的 NPTH 普查**只遍历 `pcb_PrimitivePad`**。而 EDA 探针
（`scripts/_probe-npth-type.js`，实测）显示：

- 75 个 pad 里 `getState_Metallization() === false` 的有 **0 个**
- 目标位置附近 pad / via / region / fill / pour / polyline 的 bbox 中心**全部不命中**

⇒ 定位柱**不是焊盘**，普查报 `npthCount: 0`。
而这个 0 被读成「板上没有 NPTH」——**一个读不到输入的普查，沉默地给出了一个
看起来正常的数字**，把答案藏了 13 轮。这正是 AGENTS.md 明确警告的那类错。

### 修法：声明式禁布区（几何来自钻孔文件，不是猜的）

柱心 (531.17,−270.46) / (302.83,−270.46)，直径 23.62 mil。
禁布盒边长 = 直径 + 2 × clearance need(11.811) = **47.24 mil**：

```
#0 [508, −294, 555, −247]
#1 [279, −294, 326, −247]
```

安全校验（`out/_probe/npth-void-geometry.mjs`）：GTS 0/71、GBS 0/14、
GTL 0/105、GBL 0/44 —— **盒内 0 焊盘**，不封死任何焊盘出线。

实测 `copperVoids: declared=2 built=2 skipped=0`，`padsIn: 0`，**叶子 4 → 0**。

电气上自洽：不镀铜的孔不需要任何走线连过去。
（`pipeline3.js` L4723-4727 的原注释就预判过这条路，只是当时没找到孔在哪。）

### 与 §9.9 那次失败的区别（同样用 `_copperVoids`，结果相反）

| | §9.9（失败） | 本次（成功） |
|---|---|---|
| 罩的是什么 | 4 条 GND **长槽** 31.5×59.1 | 2 个**不镀铜圆孔** Ø23.62 |
| 电气是否需连通 | **需要**（GND 壳体脚） | **不需要** |
| 盒子怎么算的 | 槽本体 + 0 余量 | 孔 + 恰好 need 的余量 |
| 盒内焊盘 | 未检查 | **已检查，0 个** |
| 结果 | 叶子 4 → **7**（被穿过 + 挤压新违规） | 叶子 4 → **0** |

结论：`_copperVoids` 对「电气上不该有走线的区域」有效；对「需要连通但走线太近的区域」
会把走线挤到别处。**不是机制坏，是用错了地方。**

### 顺带确认的完整交付（不只是 fabcheck 绿）

| 项 | 读数 |
|---|---|
| 安装孔（NPTH Ø3.2） | **3** 个（非 4，见下） |
| 外壳螺柱 | `postCount: 3`，`postSource: "holes"` —— **由孔派生，同轴性由构造保证** |
| 外壳水密 | `watertight: true`、`boundary_edges: 0`、`non_manifold: 0` |
| USB-C 开口 | `side: "+Y"`，由 `rotation` 推出墙面，9.5 × 4.1 mm |
| 外壳外形 | 49.25 × 39.725 mm，板 44.45 × 34.925 mm |

### 一个如实记录的遗留问题：只有 3 个安装孔，不是 4 个

缺的是右下角 `(40.95, −31.425) mm = (1612, −1237) mil` —— 它**落在天线禁布区
`[994, −1375, 1702, −1151]` 内**，所以 `mounting-holes.mjs` 的 `checkKeepout` 丢弃了它。

这是**板子变成 1750 mil 真实宽度后新出现的**（此前板被 `expand-1.25x` 撑到 2188 mil，
右下角不落在禁布区里，所以有 4 个孔）。

后果：外壳 3 个螺柱而不是 4 个 —— **一致性没问题**（`postSource: "holes"`），
但三柱外壳的盖子支撑不如四柱。这是设计取舍（天线净空 vs 第 4 个螺丝位），
不是流水线缺陷。**如实记在这里，不假装四角都有。**

### 复算

```powershell
node scripts/fabcheck.js out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227   # exit 0
node cli/pcb.mjs fabcheck out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227
node cli/pcb.mjs verify
node test/drc-slot-is-npth.mjs                    # 44/105 条「Slot Region」实为 NPTH 柱
node out/_probe/is-it-locating-post.mjs           # 障碍物中心 ↔ NPTH 孔心 0.0 mil
node out/_probe/verify-npth-attribution.mjs       # 3/4 叶子吻合「距柱太近」
node out/_probe/npth-void-geometry.mjs            # 盒内 0 焊盘
node out/_probe/why-3-mounting-holes.mjs          # 第 4 孔落进天线禁布区
```
