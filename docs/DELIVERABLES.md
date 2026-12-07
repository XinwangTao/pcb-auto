# 交付物清单：这些文件各自回答什么问题

> 一个产物目录 `out/<run>/` 里的文件分两类。**它们的缺失对「能不能下单」的意义完全不同**，
> 混为一谈会让闸门要么放过坏板，要么把好板判死。

## A 类：下单必需（缺一个就不能下单）

这 6 个进 `fabcheck` 的 `REQUIRED`，也进 `_run.json` 的 `exportsTotal`：
缺一个 ⇒ `ok:false`。

| 文件 | 回答什么 |
|---|---|
| `Gerber.zip` | 板厂的图形输入（8 必需层 + 钻孔） |
| `BOM.xlsx` | 备料清单 |
| `PnP.csv` | 贴片坐标 |
| `Netlist.json` | 电气连接（贴片厂/飞针测试用） |
| `Board.pdf` | PCB 图纸（7 页：各层 + 钻孔） |
| `TestPoints.xlsx` | 测试点报告 |

## B 类：附加交付物（缺了板仍能下单）

这 2 个**不进** `fabcheck` 的 `REQUIRED`，也**不进** `exportsTotal`；
它们在 `_run.json` 里单独记 `addExports` / `addExportsOk` / `addExportsTotal`。

| 文件 | 回答什么 | 谁在用 |
|---|---|---|
| `Schematic.pdf` | **电路本身对不对** | 人工复核 —— 只有铜皮图看不出电路 |
| `Board.step` | 三维模型 | 结构/外壳设计、装配干涉检查 |

### 为什么必须分开（这不是洁癖，是踩过的坑）

`scripts/fix-artifacts.js` 的退出码会让 `run-all.ps1` 把 `$fmtBad` 置真，
而 `$fmtBad` 是终判 `$finalOk` 的六道合取之一。如果把 B 类的问题报成 `problem`：

> 一块**本来能下单**的板，会因为「3D 模型没拉到」被判失败。

所以 B 类的异常一律走 `[降级]` 这一档：**打印出来、写进 JSON、但不改退出码**。
不沉默（沉默不是检查），也不越权（不该由它决定板子死活）。

## 实测（2026-12-05T23:50:12+08:00，`out/SHT30_I2C_TempHumidity-20261205-235012`）

| 产物 | 大小 | 实测结论 |
|---|---|---|
| `Schematic.pdf` | 115,786 B | `%PDF-1.4` / 1 页 / 606 moveto + 892 lineto + 523 curveto + 211 fill + 558 stroke ⇒ 真矢量原理图，非空白页 |
| `Board.step` | 4,061,669 B | `ISO-10303-21` / **11 个 `MANIFOLD_SOLID_BREP`** / 1311 个 `ADVANCED_FACE` / 有 `END-ISO-10303-21` |

同一次运行 `_run.json` 的读数：
`exportsOk=6 / exportsTotal=6`（A 类齐全）、`addExportsTotal=2 / addExportsOk=2`（B 类齐全）。
`fabcheck` 退出 `0`（可打样），`verify-delivery.ps1` 判 `VERDICT=PASS`。
**两个新产物没有干扰任何既有判据。**

## 原理图导出：API 名字叫 PDF，返回的是 ZIP

实测（EDA `4.1.111`，两轮独立探测）：

```
eda.sch_ManufactureData.getExportDocumentFile(
  'Schematic', 'PDF', undefined, 'All Schematic', { outputMethod: 'Merged sheet' })
```

- 返回 **ZIP**（头 `PK\x03\x04`），内含 `SCH_Schematic1_<date>.pdf`
- 解出来是 `method=0`（stored，未压缩）
- 耗时 **41 s**，是整个导出段里最慢的一项
- 官方文档标注 `DEPRECATED since EDA v4.1`，但 4.1.111 实测**仍可用**

**不查文件头就会以为拿到了 PDF** —— 把那个 ZIP 直接改名成 `.pdf` 存盘，
任何 PDF 阅读器都打不开，而文件名看起来完全正常。

所以分工是：

```
pipeline3.js（EDA 渲染进程，无 zlib）  →  导出 Schematic.zip，落盘
scripts/fix-artifacts.js（Node，有 zlib） →  解包成 Schematic.pdf，删掉 .zip
```

解包用的是手写的**最小 ZIP 中央目录解析**（找 EOCD → 遍历 central directory →
读 local header → `zlib.inflateRawSync`），零依赖，符合本仓库风格。

## STEP：fail-soft 的两个档位

`get3DFile(name,'step',['Component Model','Via','Silkscreen','Track'])` 有两种失败形态：

| 形态 | 症状 | 处置 |
|---|---|---|
| 返回 `null` | PCB 不是前台文档（已知坑，不抛错） | 先 `openDocument` + `waitForDocumentReady` + `sleep` 再导 |
| 返回**空壳** | 1,633 B，有合法 `ISO-10303-21` 头但**零几何** | `pipeline3` 按 `<20000 B` 不落盘；`fix-artifacts` 再兜一道并**删除** |

空壳为什么会是空壳：本机运行模式 `HALF_OFFLINE`（`online` 不可切换），
器件 3D 模型拉不到。同机历史成功产物是 13.6 MB / 23.6 MB 的裸 STEP，
本次流水线内导出是 3.9 MB / 11 实体 —— **同一个 API，能不能拿到取决于环境状态**。

> 交付一个 1.6 KB 的空壳比不交付更坏：它看起来像个 3D 模型，下游会当真去用。
> 所以判据是「宁可没有，也不给假的」。

## 历史产物的兼容性

老产物目录（B 类产物诞生之前生成的）没有这两个文件。`fix-artifacts.js` 的口径是：

- 没有 `Schematic.zip` ⇒ **不报**（历史状态，不追溯）
- 有但解不出 ⇒ `[降级]`，不改退出码
- `Board.step` 存在但太小 ⇒ `[降级]` + 删除

这样 `out/` 里 160+ 个历史目录不会被这次改动判红 —— 否则这个功能一上线就被 `|| true` 掉。
