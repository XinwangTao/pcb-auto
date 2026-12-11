
## 9.36 · 目标「已知待修」三项的关闭核查：一项确认未关闭

### 为什么写这一节

目标是 40 轮前定的，里面列了三条「已知待修」。最后一轮必须逐条给结论 ——
**不许含糊，也不许因为「轮次用完了」就宣布全部关闭。**

### ① `Slot Region to Track`（目标称「头号阻断」）：**实测确认未关闭**

§9.33 只能报「新语料 0 条，但**证据弱**」（新语料只有 1 个产物）。
本轮重跑 `designs/mic-esp32s3-v4.json`，得到第二个新语料产物：

```
ESP32S3_Wireless_Mic_V4-20261208-094323   _run.json.ok=false   drcLeafCount=6
byType: {
  "Clearance Error | Track to Track": 1,
  "Clearance Error | SMD Pad to Track": 1,
  "Clearance Error | Track to Via": 2,
  "Clearance Error | Slot Region to Track": 2      ← 目标点名的那条，仍在
}
```

**`Slot Region to Track` 仍有 2 条。** 与目标原文「leaf 2/4」吻合。

⇒ **§9.33 的「证据弱」警告是对的。** 它阻止了我在上一轮把「未复现」当成「已修复」。
如果当时直接写「已修复」，这一轮就会被打脸 —— 而且会写进文档和提交信息。

**这是一条重要的方法论**：分母不足时的正确结论是「**未复现**」，
不是「已修复」，也不是「已失败」。

### ② `doc-refs` 27 处锚点失效：**已关闭**

```
node test/doc-refs.mjs    PASS（exit 0）  分母 222 处引用（63 处核对了内容锚点）
node test/doc-links.mjs   PASS（exit 0）  分母 306 个本地链接
```

### ③ 外壳安装孔「螺柱 4 个 / 钻孔 0 个」：**判据已绿，但原问法是错的**

```
node test/mounting-holes.test.mjs        PASS（exit 0）  分母 117 项
node test/enclosure-verify-selftest.mjs  PASS（exit 0）  70 条 ★ 反例 / 103 条断言
```

但实测：`out/` 里 **28 个带外壳目录的产物，0 个有 `.drl` 钻孔文件**。

一度以为这是「判据绿了但症状还在」。查清后发现**是问法错了**：

| 外壳目录里的文件 | 覆盖 |
|---|---|
| `enclosure.step` | **28 / 28** |
| `enclosure.3mf` | **28 / 28** |
| `enclosure.png` | **28 / 28** |
| `enclosure.forma` | 28 / 28 |
| `proof.json` | 28 / 28 |
| `.stl` | 0 / 28 |

**外壳是 3D 打印件，不是 PCB。**
PCB 的孔由 Gerber 的 `Drill_*.DRL` 描述；
3D 打印件的孔由 STEP/3MF 的**实体几何**描述 —— **本来就没有 `.drl`**。

⇒ 「外壳产品缺 `.drl` 钻孔文件」这个问法本身不成立。
取「螺柱 N 个 / 钻孔 M 个」这个读数时，钻孔数必须从**板子的** NPTH/PTH
或**外壳的 STEP 实体**里数，不能拿「产物根目录有没有 `.drl`」当分母。

**这是「分母选错」的一个实例，不是缺陷。**

### 本轮实测到的两个新缺陷（都由既有闸门抓到）

#### ① `fmt-null-gate` 抓到：失败分支也只留下 `artifactsFormat=null`

§9.35 修了**成功分支**读到 `$null`。本轮 `Mic_V4`（`ok=false`）暴露了第二层：

```
_gates.independent.json:
  "gates": {"pipelineSelfOk":false,"verifyArtifacts":false,
            "drcIndependent":null,"fabcheck":null,
            "artifactsFormat":null,"deliverableDocs":null}
```

而失败分支**明明跑了** fix-artifacts（L1347-1360，读了退出码、设了 `$script:LastFmtBad`）。
根因：`$bestFmtBad` 只在**成功路径**（L1582/L1706）被赋值，
失败分支 `continue` 之后它保持 L1061 的 `$null`。

**`null` 的三态语义是「没测到」，而这里确实测了。**
「测了但不过」和「没测」是两件事，不能共用 `null`。
修法：失败分支 `continue` 之前把结果转给 `$bestFmtBad`。

#### ② `absolute-coord-board-size` 抓到：`Mic_V4` 的绝对坐标失效

```
ESP32S3_Wireless_Mic_V3   1300×3700 → 1625×3700   ⚠ 不一致（已登记）
ESP32S3_Wireless_Mic_V4   1300×3700 → 1625×3700   ✗ 不一致（未登记）  ← 新出现
```

`Mic_V4` 的 `healPlans.tried = ["1300 x 3700", "1625 x 3700"]`、`strategy = expand-1.25x`，
**rx = 1.25** —— 与已登记的 `Mic_V3` 同一机理：重试阶梯改板尺寸，
却没有代码变换 `_placement` / `_antennaKeepout` 的绝对坐标。

已按声明式基线登记（带 `why` + `trackedIn`），**不是判红**：
根因在 `pipeline3.js` 的重试规划，风险高，不在单轮范围。

**登记不等于修复** —— 基线注释里明确写了这一点。

### 叶子类型的声明式基线（第 92 道闸门升级）

§9.33 的 `leaf-type-regression` 有个致命弱点：**注册时不带 `--type`，所以只报告、不判定**。
一个只打印数字、不设判据的闸门，等于没有闸门。

本轮升级为 `docs/LEAF-TYPES-BASELINE.json` 驱动的声明式基线：

| 分类 | 语义 | 违反时 |
|---|---|---|
| `mustBeZero`（2 个） | 当前代码下必须为 0 | **红** |
| `knownOpen`（4 个） | 已知未修，必须带 `why` + `trackedIn` | 只报告 |

`knownOpen` 的 4 个（全部实测仍在新语料复现）：

| 类型 | 新语料条数 |
|---|---|
| `Clearance Error \| Slot Region to Track` | **2**（目标第一条） |
| `Clearance Error \| Track to Via` | **2** |
| `Clearance Error \| Track to Track` | **1** |
| `Clearance Error \| SMD Pad to Track` | **7** |

四条防退化的守卫：

| # | 守卫 |
|---|---|
| ⑤a | `mustBeZero` **不许为空**（否则是空集 + 通过） |
| ⑤b | `knownOpen` 每项**必须带 `why` 与 `trackedIn`**（不许当万能挡箭牌） |
| ⑤c | `mustBeZero` 的类型在新语料出现 ⇒ 红 |
| ⑤d | **新语料里出现的所有类型必须已被分类**（不许「没列进去就当没看见」） |

反向证明 6 处注入全部按预期。

### 复算

```powershell
node test/leaf-type-regression.mjs             PASS；mustBeZero 2 个全 0；已知未修 4 个仍在复现
node test/fmt-null-gate.mjs                    PASS
node test/absolute-coord-board-size.mjs        PASS（2 个不一致但已登记）
python out/_probe/prove-ltrb.py                6 处注入全抓
python out/_probe/r40-known-items.mjs          三项关闭核查
node out/_probe/r40-enclosure-drill.mjs        28 个外壳产物 0 个 .drl —— 问法错误
node out/_probe/r40-fail-branch.mjs            失败分支为何不赋值 $bestFmtBad
```

### 边界

- **目标是「持续优化」，不是「40 轮内全部修好」。** 本轮结束时仍有 4 个已知未修的叶子类型，
  以及至少 12 个阻断设计（11 个未用当前代码重跑 + `Mic_V3`/`Mic_V4` 真阻断）。
- ① 的「未关闭」是**实测**（两个新语料产物，分母 2）。但它仍不是全库结论 ——
  分母 2 只能证明「至少有一个设计仍会复现」，不能证明「所有设计都会」。
- ② 的「已关闭」是闸门绿，不是「所有锚点都人工核过」：222 处引用里 63 处核对了内容锚点。
- ③ 的结论是「问法错了」，不是「外壳的孔没问题」——
  外壳 STEP 实体里的孔位与板子的安装孔是否同轴，本轮**没有**验证。
  （`enclosure-verify-selftest` 的 103 条断言里有同轴判据，但那是合成样本。）
