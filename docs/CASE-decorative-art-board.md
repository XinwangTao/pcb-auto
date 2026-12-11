# 案例：装饰艺术板（舞狮鲸娘）用 `fabcheck` 判定

> **一句话**：0 器件艺术板能被 `pcb-auto` 的 `fabcheck` **按板类**判定（装配/网表类 6 条阻断可被
> `decorative` 声明豁免），但它的**铜间距与板边余量从来不在 `fabcheck` 的判据里** ——
> `fabcheck` 说「可下单」只表示产物齐、外形对，不表示这块板几何可打样；几何由 pcb-art 的
> `s6_dfm` 自己判，两套判据互不替代（as-of 2026-12-11）。

## ① 这块板

| 项 | 读数 | 来源 |
|---|---|---|
| 外形 | GKO 闭合，1 个轮廓 / 32 段 D01，**72.2 × 92.325 mm**（GKO 报 72.20 × 92.33，bbox 72.203 × 92.328） | `passes.gerber.outline`、`s6_dfm.json` 的 `facts.board` |
| 层（图元） | 正面画面 GTL 16411 / GTS 18869 / GTO 12229；**背面整片铺铜 GBL 12220**；GBS·GTP·GBO **0** | `facts.layers`、`s3_art.py` 的 `gbl = geo.erode(board, 0.30 * px)` |
| 器件 | 0（无 BOM / PnP / Netlist） | 产物目录 |
| 钻孔 | 1 个 NPTH 文件、**0 孔**（挂环是铣切） | `drill.empty` |
| 板类 | `decorative`，manifest `sha256_12 = 441797961084` | `facts.boardManifest` |
| 板形 | **矩形，不是角色剪影**：GKO 1 环 / 32 顶点 / 6666.09 mm² ≈ 外框 6665.87 mm² —— `s1` 把深蓝底判成 NAVY（= 铜），`art` = 整幅 crop ⇒ `dilate(art, 0.5 mm)` 必然是矩形；`board IoU 0.99996` 是**定义上的必然**，不是剪影准确度 | pcb-art `README.md` 舞狮鲸娘 §板形 |

产物在 `_reports/artpcb/work/pcbart3-out`（**只读**，未写入），**自带** `board-manifest.json`。
「无声明」副本 = 把该目录复制到仓库外的临时目录后删掉 manifest（本轮实测；不入库，也不代表产物缺失）。

## ② 两次对比（同一条命令，唯一差别是有没有 `board-manifest.json`）

```
cd pcb-auto
node scripts/fabcheck.js D:\...\_reports\artpcb\work\pcbart3-out    # A：带 decorative 声明
node scripts/fabcheck.js D:\...\<pcbart3-out 的副本，已删 manifest>  # B：同一份产物，无声明
```

| | A `decorative` | B 无 manifest |
|---|---|---|
| verdict / exit | **PASS / 0** | **FAIL / 1** |
| 阻断 | 0 | 6：`file.missing`×5（BOM.xlsx、PnP.csv、Netlist.json、Board.pdf、TestPoints）+ `drill.empty` |
| 警告 | 1：`run.missing`（缺 `_run.json`） | 1：同上 |
| 说明 | 12（含 7 条 `declared.absent.*`） | 6 |
| 通过 | 5：`gerber.outline` / `gerber.copper` / `drill.unique` / `gerber.mask.top` / `gerber.silk.top` | 5：同上 |
| 板类 | `decorative`，source=`board-manifest.json` | `active`，source=`default` |

`summary.line`：A `可打样（decorative：按声明缺失 bom,pnp,netlist,board_pdf,testpoints,drill,steel_paste）：0 阻断 / 1 项警告 / 12 项说明`；
B `不能下单（active：无 board-manifest.json，按默认板类）：6 项阻断 / 1 项警告`。

**反证**：B 就是 A 删掉 manifest —— 6 条阻断原样回来。抑制确实来自声明，不是被写进产物。

**注**：参数按**仓库根**解析；`_reports\...` 在 `pcb-auto` 之外，必须传绝对路径
（相对路径报 `MISSING_INPUT`）。

## ③ `decorative` 豁免什么、不豁免什么

**能豁免**（实测逐项生效，每条在 `notes` 留 `declared.absent.<name>`，**不进 `passes`**）：
`bom` `pnp` `netlist` `board_pdf` `testpoints` `drill`（0 孔）`steel_paste`（GTP/GBP 真的 0 图元）。

**不能豁免，也没被 `fabcheck` 检查过**：

- `scripts/fabcheck.js` 里没有铜间距 / 板边判据：`grep -c edge scripts/fabcheck.js` = **0**、
  `grep -ci 'gap\.copper' scripts/fabcheck.js` = **0**（2026-12-11 复核）；
  工具自己在 `notes.scope.electrical` 写着「本闸门**不查**电气间距 / 短路 / 网表连通性」。
  所以 A 的 PASS **不是把这两条洗白，是从来没看见它们**。
- 几何归 **pcb-art 的 `s6_dfm`** 判，读数在 `_reports/artpcb/work/pcbart3-work/s6_dfm.json`：
  `S6=PASS 15/17`（`counts.failed=0`；2 条 `DECLARED-ABSENT` = `gko.cutout_is_ring`、`lanyard`，
  **留在分母里**，永不计入 `passed`）。
  - `edge.copper / maskopen / silk = 0.5006 / 1.300 / 0.550 mm`（规则 0.25），`measured=true`。
  - `gap.copper` PASS：`closing at 0.064 mm: 26 -> 26 component(s), 0 bridged`。
  - 这只是「按公开规则写的近似检查通过」，**不是可制造** —— 没有任何一块板被制造过。
- `emptyLayers` 对 `decorative` **必须为空数组**（`schemas/board-manifest.schema.json` 的 `allOf`：
  decorative ⇒ `emptyLayers` maxItems 0）。实测 decorative + `emptyLayers:["GBS"]` ⇒ FAIL / 1，
  `manifest.class.contradiction`。**声明不能扩到板类边界之外。**

## ④ 板级结论：`fabcheck` 的 PASS 不等于敢声称

```
node cli/pcb.mjs board-verdict D:\...\pcbart3-out   # CONDITIONAL，reasons=[]
```

`CONDITIONAL`：无硬伤，但 2 项灰区（缺 `_run.json`、自证范围），L2/L3/L4/L6 四个必需层未实现、L5 未执行。
**L4 正是「电气间隙 / 沿面爬电几何核验」** —— 上面那三个 0.5006 / 1.300 / 0.550 的读数**只有 pcb-art 的 s6 认**，
`pcb-auto` 侧始终读不到（本案未改代码去接）。诚实结论分两句，不能合成一句：
**产物齐了、板类对了、pcb-art 的 s6 真绿；`pcb-auto` 侧的几何仍没验。**

## ⑤ 对 pcb-art 侧的回流要求（前 2 条已落地）

1. `edge.*` 的 `1e9` 哨兵不许判 **PASS** —— ✅ **已落地（修量具，2026-12-11）**。
   修法：`s6_dfm.py` 拆出 `edge_record()`（第 108–135 行）——拿到 `geo.edt()` 的哨兵
   （`geo.edt_is_sentinel()`）直接判 **FAIL / `measured:false`**，其余一律 `d_px / px_per_mm`
   换成毫米再比规则；`edge_clearance()`（第 138–166 行）先 `np.pad(gko, 1)`，把掩膜物理上本来就有的
   那条边补出来（板框贴满栅格时 `edt()` 没有 False 像素可量）。
   效果：`edge.*` 从「`1000000000.000 mm` PASS」变成有真值的 PASS 或真红。
   钉住：`tests/test_s6_edge_sentinel.py` 7 条；反证「只去掉 pad ⇒ 3/7 红、只去掉哨兵判据 ⇒ 1/7 红」。
2. 内缩：铜 / 丝印离板边 ≥ 0.25 mm —— ✅ **已落地（修几何，2026-12-11）**。两处改动：
   - `s2_binary.py`：`pad_px = int(np.ceil(margin_px)) + 2`（第 591 行）先按 `board_margin_mm`
     撑大画布，再 `board = geo.dilate(art, margin_px)`（第 614 行）—— 板框不再被栅格框裁掉。
   - `s3_art.py`：`_clamp()`（第 221–241 行）把 GTL/GTS/GTO/GBL 停在 `erode(board, edge_px)` 内。
   效果（本板）：`edge 0.5006 / 1.300 / 0.550 mm`、`S6=PASS 15/17`、`_clamp` 零裁剪（0 mm²）。
   代价：外框 `71.200 × 91.325` → **`72.200 × 92.325 mm`**（+1.0 × +1.0 mm，面积 +2.51%）——
   **外框变了就是另一张板**，报价与装配件要跟着改。规则 `edge_clear_mm = 0.25` 从修前到修后一个数都没动。
   **别读歪**：本板板形本来就是裁剪矩形（见 ①），这个绿是「板比画面大 0.5 mm」买来的余量，
   **不是剪影修好了**；换一张要真剪影的图，余量得重新算。
3. `gap.copper`：上一轮那张产物是 **FAIL**（`87 -> 85`，2 bridged）；阶段③产物上重测为 **PASS**
   （`26 -> 26`，0 bridged）。这是**换了几何后重测**的结果，不是单独为桥接做的修图；组件数
   87 → 26 说明版面本身已不是同一张，别把这两组数字当同一条曲线的两端。
4. 想让 `pcb-auto` 带几何证据：在产物旁保留 `s6_dfm.json`；但 L4 未实现，目前读不了
   （本案未改代码接它）。

## ⑥ 对 pcb-auto 侧的回流：缺陷已修，并被闸门钉住

上一轮记在这里的缺陷**已修**，不再是「发现的缺陷」：

`boardVerdict` 曾用 `Array.isArray(j.blockers)` 取阻断，而 `core/ops.mjs:941` 产出的 `blockers`
是**字符串**（数组叫 `blockerIds`）⇒ 6 条真阻断整段丢掉，`reasons` 里只剩一句假指控
「退出码 1 但未给出阻断原因（本身就是一个缺陷）」——而 fabcheck 明明给了 6 条。

- **修法**：新增纯函数 `fabcheckBlockerLines()`（`core/ops.mjs:978`），三种形状都收 ——
  信封字符串按行切、`scripts/fabcheck.js` 的原始对象数组逐条拼 `id: msg`、两者都没有时
  **不拿 `blockerIds` 冒充原因**（宁可留空，让那句假指控如实出现，而不是用一个 id 列表假装说清了）。
  `boardVerdict` 在 `core/ops.mjs:1682` 改调它。
- **钉住**：`test/fabcheck-blocker-reason-gate.mjs`，**24 条断言**全过；闸门注释写明它只在
  「信封形状变化」或「读取端又只认数组」时变红，它不评价某块板该不该阻断（那是 fabcheck 的判据）。
- **实测效果**（B 目录，2026-12-11）：`board-verdict` 的 `reasons` 现在是 7 行 —— 6 条真阻断
  （`[fabcheck] file.missing: 缺必需文件 BOM.xlsx` … `[fabcheck] drill.empty: 有 1 个钻孔文件但里面一个孔都没有`）
  + 1 条「未确认可下单（失败闭合：VERIFIED / CONDITIONAL 都要求 fabcheck 退 0）」。
  `verdict` 仍是 `BLOCKED`（**下界不变**），变的是证据不再撒谎。

**口径不变：`boardClass` 不能洗白几何问题。** `decorative` 只能抑制「0 器件板本就不存在的那几项」，
它不改 `gap.copper` / `edge.*` 这类几何事实，更不能把「没量到」变成「通过」。

## ⑦ 复跑

```
node scripts/fabcheck.js <abs>\pcbart3-out                    # PASS / 0（decorative 声明）
node scripts/fabcheck.js <abs>\<删掉 manifest 的副本>          # FAIL / 1 / 6 阻断
node cli/pcb.mjs board-verdict <abs>\pcbart3-out              # CONDITIONAL（L4 未实现）
node cli/pcb.mjs board-verdict <abs>\<删掉 manifest 的副本>    # BLOCKED，6 条真阻断进 reasons
node test/board-class-gate.mjs                                # PASS 83 条断言
node test/fabcheck-blocker-reason-gate.mjs                    # PASS 24 条断言
node test/doc-refs.mjs                                        # PASS（发布文档引用全部指实）
```

manifest 样例 [`examples/whale-lion/board-manifest.json`](examples/whale-lion/board-manifest.json)；
契约 [BOARD-MANIFEST.md](BOARD-MANIFEST.md)、[BOARD-VERDICT.md](BOARD-VERDICT.md)。
