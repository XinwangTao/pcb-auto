
## 9.28 · 186 条短路被记成「DRC 叶子」：78.7% 的产物含短路

### 缺陷：两种严重度被归成同一条阻断

`_log.json` 的 `clearDiag` 记录每条 DRC 违规的 `cur`（当前间距）与 `need`（要求间距）。
两者的后果差一个数量级：

| `cur` 取值 | 含义 | 后果 |
|---|---|---|
| **`cur = 0`** | 铜层重叠 ⇒ **短路** | **板子通电即死，打出来绝对不能用** |
| `0 < cur < need` | 间距不足 | 工艺余量不够，通常还能用 |

但 fabcheck 把两者都归结为同一条阻断：

```
drc.leaves.open: 流水线自述的 DRC 还有 N 条叶子未消
```

**混在一起，优先级就无从判断。**

### 实测（2026-12-08T07:3x，分母 = 61 个含 `clearDiag` 的产物 / 372 条去重违规点）

| 项 | 数 |
|---|---|
| **短路（`cur=0`）** | **186 = 50.0 %** |
| 间距不足 | 186 = 50.0 % |
| **含至少一条短路的产物** | **48 / 61 = 78.7 %** |

`cur` 是连续测量值：最小 **0**，中位 **0.0775**，最大 **11.71**。
所以那 186 个 0 不是「取不到几何」——闸门判据④ 逐条核对过，
**186 条短路记录的 `at` / `o1` / `o2` 字段全部完整**。

`cur=0` 按类型分布（分母 186）：

```
Track → SMD Pad         74 = 39.8 %
Track → Track           53 = 28.5 %
Track → Slot Region     25 = 13.4 %
Prohibited Region→Track 14 =  7.5 %
Board Outline → SMD Pad 10 =  5.4 %
SMD Pad → TH Pad         3 =  1.6 %
Track → Via              2 =  1.1 %
Board Outline → Track    2 =  1.1 %
Track → TH Pad           1 =  0.5 %
SMD Pad → Hole           1 =  0.5 %
```

### 人工验证：`Mic_V3` 070557 的 4 条短路是真的

用 EDA 探针直接读原始几何（`scripts/_probe-target-pad.js`、`_probe-tracks.js`）：

- 障碍：USB-C 的 `GND` POLYGON 焊盘 `b8ec768da4ec08b1e36`
  - 中心 `(136.6, -2434)`，`layer=1`，`rotation=90`
  - 真实顶点（滤掉 `'L'` 后两两分组）：`box = [111.001, -2445.827, 162.181, -2422.204]`
  - 尺寸 **51.18 × 23.62 mil**
- 走线 `b4dc6dfcb75e629a`（5V，宽 10 mil）：
  - `(122.285, -2451.995) → (110.474, -2440.184)`
  - 端点距焊盘边 **0.527 mil**，线半宽 **5 mil**
  - ⇒ 走线边缘到达 `x = 110.474 + 5 = 115.474`
  - ⇒ 焊盘从 `x = 111.001` 开始 ⇒ **侵入 4.47 mil**
  - ⇒ **5V 与 GND 真的重叠**

需要的间距是 `5.98 + 5 = 10.98 mil`，实际只有 0.527 mil。

旁证：附近是整组的 USB-C 引脚（`CC1` / `CC2` / `USB_DP` / `USB_DN` / `GND`），
确认这是 Type-C 连接器的引脚阵列，不是某个孤立焊盘。

### 为什么 6 条叶子里 4 条是短路却没被单独报出来

布线器自己也知道走不通，遥测里写着：

```
clearanceThinHopeless: {line:76de0e84f7d76907, net:5V, curW:10, minW:6.5,
  cur:1.17, need:5.98, gain:1.75,
  why:"缩窄最多补 thinGain，仍够不到 need ⇒ 直接走绕行"}
clearanceCorridorNone: {need:10.23, segLen:13.92, box:[111,-2446,162,-2422],
  reject:["x:leg2_6.17","x:leg2_6.17","y:leg2_6.17","y:leg1_0"]}
clearanceSkipTooShort: {len:13.92, push:8.82, need:6, cur:1, legA:16.01, legB:6.17,
  why:"len < push*4 且两条端桩也达不到 NEED（几何不允许）"}
```

**「几何不允许」是对的** —— 但那句话读起来像「无能为力」，
实际上它的物理含义是**这一版板子有短路**。

### 第 88 道闸门 `test/short-circuit-severity.mjs`

| # | 判据 |
|---|---|
| ① | 能读到 `clearDiag` 的 `cur`/`need`（不是空集合） |
| ② | 报出短路 / 间距不足的分母与比例 |
| ③ | 逐产物：短路数 + 间距数 == 去重后违规点数 |
| ④ | **`cur=0` 的记录字段完整**（`at`/`o1`/`o2` 都在）—— 否则「0」可能是「取不到几何」 |
| ⑤ | 指定 `--dir` 时给出该产物的短路明细 |

判据④ 是这条闸门的关键防线：**「零距离」和「没量到」都可能打印成 0**，
两者处置完全相反。用字段完整性把前者钉住。

反向证明 6 处注入全部按预期，包括「`cur=0` 但缺字段 ⇒ 判据④ 红」。

### 这一轮改了什么、没改什么

**改了**：把两种严重度**分开量化**，并给出全库第一个可判定的严重度口径。
**没改**：没有修任何一条短路。`Mic_V3` 仍然不可下单。

这不是「修不动就改指标」。理由是：
1. 短路 186 条分布在 48 个产物、10 种类型上 —— **这不是一个 bug，是一类问题**
2. 在分开量化之前，连「该先修哪个」都无法回答
3. `Track → SMD Pad` 74 条是最大一类，且已在 `Mic_V3` 上证明是真侵入 ——
   这给出了下一条可执行的修复路径（布线器允许走线侵入焊盘，说明净空检查没生效）

**一个诚实但不好看的数字**：这 48 个产物里，**没有一个是可下单的**。
把「78.7% 含短路」写出来，比继续报「DRC 叶子 N 条」更有用 ——
前者直接回答「这版能不能用」，后者只是计数。

### 复算

```powershell
node test/short-circuit-severity.mjs                              # PASS
node test/short-circuit-severity.mjs --dir ESP32S3_Wireless_Mic_V3-20261208-070557
python out/_probe/prove-scs.py                                    6 处注入全抓
node out/_probe/classify-short-vs-clearance.mjs                   短路/间距分类
node out/_probe/verify-cur-zero.mjs                               cur=0 是语义还是取不到几何
node out/_probe/analyze-zero-types.mjs                            Track→Track 的 53 条是否重复记账
```

EDA 探针（本轮新增）：
- `scripts/_probe-target-pad.js` —— 按 id 读焊盘真实几何（类型/层/网/顶点）
- `scripts/_probe-tracks.js` —— 按 id 读走线端点/宽度/层，并用 Liang–Barsky 判是否与 bbox 相交

**方法仍是同一个**：不猜，向底层要原始数据。
