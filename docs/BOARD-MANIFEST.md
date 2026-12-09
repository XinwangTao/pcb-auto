# 板类声明 · `board-manifest.json`

> **一句话**：产物目录里可以放一个 `board-manifest.json`，用来说清「这块板**本来就不需要**
> BOM / PnP / Netlist / 图纸 / 测试点 / 钻孔 / 钢网」。它只能**抑制与声明一一对应的阻断**，
> 抑制一律在 `notes` 里留痕，**绝不算通过**；声明与事实不符时按未声明处理并记
> `manifest.declaration.stale`。形状的真源是 [schema](../schemas/board-manifest.schema.json)。

## 为什么需要它（不是「让数字好看」）

2026-12-09 实测：一块 **0 器件**的装饰性 PCB 艺术板（10 个合法 Gerber、GKO 闭合、
68.00 × 77.88 mm、GTL 16498 线 / GTO 8432 图元）跑 `fabcheck` 拿到 **7 条阻断 / exit 1**：

| 阻断 | 这条到底是缺陷还是板类属性 |
|---|---|
| `file.missing` ×5（BOM.xlsx / PnP.csv / Netlist.json / Board.pdf / TestPoints） | **板类属性**：装饰板没有器件、没有网表、不需要贴片图 |
| `drill.empty`（1 个 NPTH 文件、0 个孔） | **板类属性**：装饰板的挂环是铣切，不是钻孔 |
| `netlist.parse`「Netlist.json 解析失败: `"undefined"` is not valid JSON」 | **真 bug**（已修）：缺文件时把 `undefined` 喂给了 `JSON.parse` |

前 6 条在结论上与「导出漏了」长得**一模一样**。这条契约要让它可见的不是「缺了什么」，
而是「按板类不需要，理由是什么」——这样人才能分辨该去补产物，还是该换板类。

`netlist.parse` 那条是真 bug，已直接修复：缺文件只报 `file.missing` 一次，
不再把它说成「有但坏了」（那种说法会把人引去查导出流程，而不是查这块板缺什么）。

## 契约

```json
{
  "schemaVersion": 1,
  "boardClass": "decorative",
  "declaredAbsent": ["bom", "pnp", "netlist", "board_pdf", "testpoints", "drill", "steel_paste"],
  "emptyLayers": [],
  "rationale": "0 器件装饰性铜/阻焊/丝印艺术板：无网络、无贴片、无测试点；挂环为铣切非钻孔"
}
```

| 字段 | 必填 | 缺省 | 说明 |
|---|---|---|---|
| `schemaVersion` | 是 | — | 只接受**数字** `1`。其它值（含 `"1"`、`2`、缺省）⇒ 阻断 `manifest.invalid` |
| `boardClass` | 否 | `active` | `active` / `decorative` / `structural` 三选一；非法值 ⇒ `manifest.invalid` |
| `declaredAbsent` | 否 | `[]` | 见下表；契约外取值、重复项、非数组 ⇒ `manifest.invalid` |
| `emptyLayers` | 否 | `[]` | 只有 `structural` 允许非空；取值是 Gerber 层扩展名 |
| `rationale` | 有声明时必填 | — | 非空人话理由；缺失/空白 ⇒ 阻断 `manifest.rationale.missing` |

**未知字段一律拒绝**（`additionalProperties: false`）：拼错的 `declareAbsent` 若被静默忽略，
作者会以为声明生效了而实际什么都没声明——那是这条契约最不能有的失败形态。
任何一处不合法 ⇒ **整份声明作废**（不是「忽略坏字段、保留好字段」），由
`manifest.invalid` 兜底；此时所有本可抑制的阻断全部回来。

## 三种板类

| `boardClass` | 是什么 | 判据 | 声明边界 |
|---|---|---|---|
| `active` | 要贴片 / 有电气功能的正常板（缺省） | 与引入本契约**之前完全一致**：6 个交付文件齐 + 钻孔解析 + BOM/PnP/Netlist 互等 + 板框闭合 | `declaredAbsent` / `emptyLayers` **都必须为空**，否则 `manifest.class.contradiction` |
| `decorative` | 0 器件的装饰性板（艺术/标识/奖牌） | 同上，但允许按声明抑制装配/网表类阻断 | **目录里不许有非空 BOM/PnP/Netlist**，有 ⇒ `manifest.class.contradiction`；`emptyLayers` 不许非空 |
| `structural` | 只看外形与安装孔的结构件 | **只要求 GKO 可闭合 + 尺寸可测**；铜/阻焊/丝印的空层阻断**只有**在对应层列进 `emptyLayers` 时才降为 note | 其它一切（超框、钻孔、层缺失、板框未闭合）照旧阻断 |

`structural` 不是免检牌：`emptyLayers` 只降「空层」这一族判据。
把全部电气层都声明为空、但 GKO 缺失 ⇒ 仍然 exit 1（**「只要求外形」≠「可以没有外形」**）。

## `declaredAbsent` 能抑制什么

| 声明项 | 只能抑制 | 事实核对（不一致 ⇒ `manifest.declaration.stale`，阻断保留） |
|---|---|---|
| `bom` | `file.missing` / `file.empty`（BOM.xlsx）+ `bom.*` | 目录里不许有非空 `BOM.xlsx` |
| `pnp` | `file.missing` / `file.empty`（PnP.csv）+ `pnp.*` | 不许有非空 `PnP.csv` |
| `netlist` | `file.missing` / `file.empty`（Netlist.json）+ `netlist.parse` | 不许有非空 `Netlist.json` |
| `board_pdf` | `file.missing` / `file.empty`（Board.pdf）+ `pdf.*` | 不许有非空 `Board.pdf` |
| `testpoints` | `file.missing` / `file.empty`（TestPoints.csv / .xlsx） | 不许有非空 `TestPoints.*` |
| `drill` | `drill.empty` | **钻孔文件仍须存在并被解析**；声明只解释「0 孔合法」；真有孔 ⇒ stale |
| `steel_paste` | `gerber.layer.empty`（GTP / GBP 的空层说明） | GTP / GBP 必须真的 0 图元；有图元 ⇒ stale |

每条抑制都会生成一条 `notes` 记录，id 形如 `declared.absent.<name>`，msg 明写
**「这是声明的缺失，不是漏检」**。抑制**不进 `passes`** —— 「不存在」不许进通过集。

## 反作弊：六条硬规则（全部有闸门钉住）

1. **没有 manifest ⇒ 行为与引入前等价**：`boardClass=active`、`declaredAbsent=[]`，
   blocker id 序列 / verdict / 维数都不变。声明是纯增量，不提高任何判据的宽松度。
2. **声明只能抑制，绝不算通过。** 抑制进 `notes`，永不进 `passes`。
3. **有声明必须有理由。** 没有 `rationale` 的声明按未声明处理（阻断 `manifest.rationale.missing`），
   连抑制也不执行 —— 说不清来由的声明不许降低阻断。
4. **声明必须与事实一致（双向）。** 声明缺 BOM 但目录里真有非空 BOM ⇒ 那是假话：
   记 `manifest.declaration.stale` 并按未声明处理。
5. **不能靠换板类洗白。** `decorative` 板里只要有非空 BOM/PnP/Netlist 就
   `manifest.class.contradiction`；`active` 板声明缺失同样矛盾。
6. **读不出契约就不猜。** schemaVersion / boardClass / 字段类型 / 未知字段任何一处不合法 ⇒
   `manifest.invalid`，整份声明作废（fail closed）。

## 输出里会多出什么（纯增量）

`node scripts/fabcheck.js <dir> --json` 的结果新增/变化：

| 字段 | 内容 |
|---|---|
| `facts.boardManifest` | `{ boardClass, declaredAbsent, source: "board-manifest.json" \| "default", sha256_12 }`。`sha256_12` 是**声明文件**的哈希；`source=default` 时为 `null` |
| `summary.line` | 点明板类（PASS 也点）。例：`可打样（decorative：按声明缺失 bom,pnp,netlist,board_pdf,testpoints,drill,steel_paste）：0 阻断 / …` |
| `notes` | `declared.absent.<name>`（抑制留痕）/ `declared.empty.<layer>`（structural 空层降级）/ `manifest.declaration.stale`（声明与事实不符） |
| `blockers` | 新增三种：`manifest.invalid`、`manifest.class.contradiction`、`manifest.rationale.missing` |

**退出码语义不变**：`0` 可打样 / `1` 有阻断（结论，不是错误）/ `2` 调用错误或没能测。

## 给一块装饰板写 manifest（可复制）

先看现状（**这一步不能省**：要确认阻断确实都是「按板类不需要」这一类，而不是真缺陷）：

```bash
node scripts/fabcheck.js D:\dsh\ws\pcb-art\out --json
```

然后在产物目录下写 `board-manifest.json`（`D:\dsh\ws\pcb-art\out` 里那份就是下面这份）：

```json
{
  "schemaVersion": 1,
  "boardClass": "decorative",
  "declaredAbsent": ["bom", "pnp", "netlist", "board_pdf", "testpoints", "drill", "steel_paste"],
  "rationale": "0 器件装饰性铜/阻焊/丝印艺术板：无网络、无贴片、无测试点；挂环为铣切非钻孔，GTP/GBP 无器件故为空层"
}
```

再跑一次，期望 **exit 0** 且 `summary.line` 里出现 `decorative`：

```bash
node scripts/fabcheck.js D:\dsh\ws\pcb-art\out --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(o.verdict, o.summary.line)})"
```

**反证（必须做）**：把 manifest 挪走再跑，`exit 1` 与那 5 条 `file.missing` + `drill.empty`
必须原样回来。回来的东西才是被抑制的；回不来的说明那份 manifest 根本没生效。
这条反证由 [test/board-class-gate.mjs](../test/board-class-gate.mjs) 对每个抑制场景逐项钉住。

## 这份契约**不**做什么

- **不提高任何判据的宽松度**：声明不能救空板、不能救未布线、不能救超框、不能救板框未闭合。
- **不把「没测」写成「通过」**：`declared.absent.*` 全在 `notes`；`passes` 一条不加。
- **不替代** [板级放行结论](BOARD-VERDICT.md)：那层回答「我们到底敢声称什么」，
  这层只回答「这块板是什么类、它按声明缺了什么」。
- **不检查电气**：短路 / 间距 / 连通性仍归 EDA DRC 与 `scripts/verify-drc.js`。
- **不追溯**：声明是对**当前产物目录**的断言；换一批产物要重新核对。

## 复跑与证据

```bash
node test/board-class-gate.mjs     # 本契约的语义闸门（含每个抑制场景的反证）
node test/fabcheck-selftest.mjs    # fabcheck 自身不变红
node test/fabcheck-drc-scope-gate.mjs
```

读数（as-of 2026-12-09T14:2x+08:00，本机）：装饰板产物目录带声明时 `exit 0 / 0 阻断`；
同一份产物拿掉声明 `exit 1 / 6 阻断`（`file.missing` ×5 + `drill.empty`）。
`examples/d1` 的 blocker 序列（`gerber.copper.thin`）与改动前一致 —— 无 manifest 的路径没变。
