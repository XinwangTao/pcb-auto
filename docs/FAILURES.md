# 已知缺陷与自查记录

<!-- ANCHOR-BASE: scripts/pipeline3.js sha256_12=162E76AB0FB8。
     本文所有 pipeline3.js 行号都相对于这一份源码。行号漂移量不是常数
     （实测 stitchErr +497、patchNoGeo +582），所以发现哈希变了必须逐个按内容重锚，
     不能加偏移。test/doc-refs.mjs 只验「被指到的行非空」，不验「指对了」。
     2026-12-07 再次按内容重锚至 sha256_12=162E76AB0FB8（9350 行）——并行会话仍在改写该文件，
     行号随时间漂移；重锚判据始终是内容（锚点文本），不是行号偏移。
     2026-12-07 再次按内容重锚至 sha256_12=065AC792394C（9252 行）——并行会话仍在改写该文件，
     行号随时间漂移；重锚判据始终是内容（锚点文本），不是行号偏移。
     2026-12-07 按内容重锚至 sha256_12=5B05F6445D66（9195 行）。此前 0F22A1282CE9/8939 与
     CA75305F1915/8930 都是同一轮并行构建留下的中间态；重锚判据是内容而不是行号。
     2026-12-07T20:40 再次按内容重锚至 sha256_12=5B05F6445D66（9195 行）：
     原因是对 core/ops.mjs 新增 build-board 之后，本文件 27 处内容锚点的行号全部漂移；
     已按锚点原文逐个重新定位（不是加偏移）。同时给 ARCHITECTURE.md 的操作表补上内容锚点，
     那张表此前 12 处引用全部无锚点且全部失效（census 指 470 真实 927、verify 614/1122、
     doctor 888/1183），而闸门一直绿 —— 正是本节自己记的那条教训。
     复核示例（行号指向的行仍应含锚点原文）：
       node -e "const s=require('fs').readFileSync('scripts/pipeline3.js','utf8').split(/\r?\n/);console.log(s[7538].trim())"
     -->

这份文档记录本项目自己审计出来的缺陷，也记录审计过程中**被证伪**的说法。一个声称「可信」的流水线，如果只公布通过率，读的人分不清它是真测过，还是只挑了好样本。把错的也写出来，别人才有得核对。

每条都标了核实状态：**真**（结论与代码、语料一致）、**部分真**（成立的那一半与不成立的那一半分开写）、**假**（当初的怀疑不成立）。每条给出代码位置（`文件:行号`）、在 `out\` 语料里观测到的数字，以及一句自己能重跑的核对命令。

**以下结论均为 2026-11-26 对仓库内代码与 `out\` 语料的核对结果，语料会变，所以每条都给了自己能重跑的定位信息。**

## 结论速览

| 编号 | 结论 | 一句话 | 位置 |
|---|---|---|---|
| 1 | 部分真 | `skippedNoAnchor` 字段真实存在且语料全 0，但其中一条自增分支静态不可达 | `scripts/pipeline3.js:5458,5553,5564,5644` |
| 2 | 真 | 补线阶段 5 处丢弃点，只有一处连日志都没有；真正大量丢的是 80mil 上限那条 | `scripts/pipeline3.js:7885` |
| 3 | 真 | 缝合失败只记一句异常字符串，37 次全是同一句，不带网/坐标/id | `scripts/pipeline3.js:6042 "log('stitchErr', String(e && e.message).slice(0, 120))"`、`scripts/pipeline3.js:5438,5457,5621,5644,7597` |
| 4 | 真 | `fixed` 数的是「变更 API 接受了」，不是「违规真的减少了」 | `scripts/pipeline3.js:5669,5687,6662,6689,6732,7081,7478,7480` |
| 5 | 部分真 | 逐级收窄是真的；但它不是「白名单」，白名单这个词在代码里不存在 | `scripts/pipeline3.js:5669,5687,6662,6689,6732,7081,7478,7480` |
| 6 | 假 | 负 Y / 某个负坐标不是坐标系符号错；那条坐标是测试夹具字面 | `scripts/pipeline3.js:3738,3964,4003,4010,4211,4610` |
| 7 | 真 | `coverage` 算完只进日志，此后无人读取，「过孔盘覆盖不足」假设没接过任何动作 | `scripts/pipeline3.js:8413 "let coverage = null;"` |
| 8 | 真 | `rulesApplied` 只有一处赋值、不进 `_run.json`、不参与判定；136 次里 30 次为 false | `scripts/pipeline3.js:5669,5687,6662,6689,6732,7081,7478,7480`（`rulesApplied` 全文仅出现在这段注释里，无任何读取/赋值） |
| 9 | 假 | Slot Region 有 5 条独立处理路径；没有认领者的是另外两类违规 | `scripts/pipeline3.js` 的 `slotKeepout` / `slotPadGeometry` / `ensureGeoIdx` / `slotHoleUsed` / `noSideIsViaOrTrack` |
| 10 | 真 | `_run.json` 写的是布局前的声明板框，扩板后从不回写 | `scripts/pipeline3.js:4119 "createPolygon(['R', 0, 0, bw0, bh0"`；`scripts/fabcheck.js:445-448` |
| 11 | 部分真 | 重试阶梯里确实有预缩机制；但语料里 0 次收缩转移，收缩只发生在第一轮之前 | `run-all.ps1:874-884 "$estArea = [Math]::Max(480000, $compCount * 55000 + $connCount * 9000)"` |
| 12 | 真 | 流水线不查图元绝对坐标出框，真正的判定在离线校验器里 | `scripts/pipeline3.js:4273 "const PAD_OFFBOARD_TOL = 50;"`（只查焊盘 bbox 与 `PAD_OFFBOARD_TOL`，不查图元绝对坐标）；`scripts/fabcheck.js:415,463-468` |
| 13 | 真 | README 生成脚本用动态值算目录数，却把「两目录」写死在散文里 | `out/_probe/sync-readme-numbers.py:153-156`；`交付-README.md:44-45` |
| 14 | 真 | `fabcheck` 四类结果都以 `id` 为第一键同台输出，正则数 `"id"` 会把阻断数放大 | `scripts/fabcheck.js:312-319,764-771,781-784` |
| 15 | 真 | `_run.json.ok` 与「可下单」不是同一批：48 相等是巧合，集合不同 | `out/_probe/fab-census.json`；`scripts/fabcheck.js:764-771` |
| 16 | 真 | 布线变体 7 份配置里有 5 份从来没被执行过（129/143 个目录只出现 `variants[0]`） | `scripts/pipeline3.js:5185 "const variants = ["` |
| 17 | 真 | 布线阶梯按「作业自报 state」判去留，7 份各烧满 120s 换来零走线，导出 0/6 全部 `budget` | `scripts/pipeline3.js:4854-4857,5035,5038,5041` |
| 18 | 真 | `outlineFit` 只比焊盘 bbox 尺寸不比位置：实测 122 mil 焊盘挂在板外，却报成「超 48 mil」 | `scripts/pipeline3.js:4263 "log('outlineFit', { fits, padN"`、`scripts/pipeline3.js:4291 "显式摆放时不许扩板框"`（末段是 `placementMode==='explicit'` 的 `outlineFit.explicitFixed`，即「显式摆放不改板框」那条判据） |
| 19 | 真 | 天线净空带 240 mil 高、压住模组自己焊盘，`NO_WIRES` 封死出线（DRC 里 7 条 Prohibited Region） | `scripts/pipeline3.js:4489 "NO_WIRES(5)/NO_FILLS(6)/NO_POURS(7)"` |
| 20 | 真 | 同网表 1000 mil 布不通、1300 mil 布得通：7 份配置 0 条 vs 602 条，限制因素是板宽 | `designs/mic-esp32s3-v2.json`；`designs/mic-esp32s3-v3.json` |
| 21 | 真 | `run-all.ps1` 用 `2>&1 \| Out-String` 把 stderr 并进 JSON，一次 6/6 产物齐全的构建被判成 `NON_JSON 未知输出` 并整轮重跑 | `run-all.ps1` 的四处 invoke 捕获点 |
| 22 | 真 | 强轮上限 6 比 4 差：多两轮约 280s、DRC 收益 0，还把断连从 6 推到 105 | `scripts/pipeline3.js:5245 "const MAX_ROUTE_ITERS = 4;"`、`scripts/pipeline3.js:4838,4863`（`MAX_ROUTE_ITERS`）、`scripts/pipeline3.js:5506 "log('routeIter', { iter, stillUnconnected"`（`routeIter` 落盘） |
| 28 | 真 | 整轮净空回滚删掉 GND 缝合孔后没补回来，`clearanceRevertOk` 仍报 true：实测 4 个地孔换来 4 条新断连 | `scripts/pipeline3.js:7157 "log('clearanceRevertViaRestoreFail'"`（`scripts/pipeline3.js:7159 "log('clearanceRevertViaUnverified'"` 即「未核实却仍报 true」的落点之一；另一处是 `log('clearanceRevertViaRestoreFail')`） |
| 23 | 真 | `patchDrc` 两轮两败（33→56、62→84，均整轮撤回），`patchTotal` 恒 0 | `scripts/pipeline3.js` 的 `patchVerify` / `patchReverted` |
| 24 | 真 | `doc-refs` 只判被引用那一行非空，不判内容还对不对 —— 插 70 行后它继续亮绿灯 | `test/doc-refs.mjs` |
| 25 | 真 | 遥测改名只在成功路径上，失败那一轮的 `_run.json` / `_log.json` 被下一轮直接覆盖 | `run-all.ps1` 的 `_run-<idx>-<tag>` 改名块 |
| 26 | 真 | 器件坐标被 `_placement` 钉死时，扩板重试是可证明的 no-op：面积 +56%，DRC 直方图逐位相同 | `designs/mic-esp32s3-v3.json` 的 `_placement`；`scripts/pipeline3.js` 的 `outlineFit.explicitFixed` |
| 27 | 真 | `ensureGeoIdx` 漏了 pour / poured：`resolveByOwner` 里那个 `owner === 'pour'` 分支永远不可达 | `scripts/pipeline3.js` 的 `ensureGeoIdx` / `resolveByOwner` |
| 29 | 真 | `clearanceReverted` 的字段名不含分母：`deleted`/`restored` 只数**走线**，`viaRestored` 只数**过孔** —— 实测 `{deleted:4, restored:2, viaRestored:2}` 与同份日志里`viaDeleted` ×4 并排出现，两个 4 指向完全不同的对象，读成「删 4 个孔只补回 2 个」（我本人就这么误判了一轮），而 `deleted` 数的 4 条是走线、跟孔无关 | `scripts/pipeline3.js:7154 "log('clearanceReverted', rb)"`（三处诊断落点是 `scripts/pipeline3.js:7116,7123,7134 "log('viaRestoreDiag'"`，即"过孔补回"的可核查证据） |
| 30 | 真 | `preVia` 的「被包围 GND 焊盘」判据 `(hasUp&&hasDown)||(hasLeft&&hasRight)` 只问有没有邻居、不问焊盘多大：0.5mm 间距引脚（盘心 19.7 mil）天然左右都有邻居，于是在实测 10×24 mil 的焊盘上打了 19.7 mil 外径的孔，造出 4 条 `SMD Pad to Via cur=0` 硬短路 | `scripts/pipeline3.js` 的 preVia（按事件名 `epViaSkip` / `EP_VIA_NEED` 定位）；闸门 `test/epvia-size-gate.mjs` |
| 31 | 真 | `decoupling_near_ic` 用 `ics.length < 2` 把「单 IC 网」整桶排除，而那一个排除同时放过了确实不在乎距离的（EN/BOOT 的 RC 延时）和**必须在乎距离的**（`IMU_CPOUT` / `IMU_REGOUT`）：实测 C7（2.2nF，MPU-6050 电荷泵）离 U5 **332 mil = 8.43 mm**，从未被任何判据看过 | `scripts/audit-placement.mjs` 的 `decoupling_near_ic`（按判据 id 定位）；新增判据 `bypass_cap_distance`；闸门 `test/placement-rules.mjs` |
| 32 | 部分真 | `slotKeepout` 只查 Fill、`slotPadGeometry` 只查 SLOT 焊盘孔，而 DRC 报的那个 `Slot Region` 实际是 MEMS 麦克风封装内部的声孔；实测有走线压在它上（`cur=0` / `need=11.811`），而导出的钻孔文件在该位置**没有任何孔**。成立的那一半是铜与孔；「麦克风寂声」那一半依赖无法核实的端口朝向 | `scripts/pipeline3.js` 的 `slotKeepout` / `slotPadGeometry`；`out/_probe/MIC-ACOUSTIC-PORT-COVERED.md` |

**正文覆盖度（自查）。** 32 条里有 **30 条**在下面有独立小节；**第 28、29 条只有速览表这一行，没有正文小节** —— 它们标的「真」目前只有表格里那几句结论与 `文件:行号` 支撑，没有像其他条那样的语料数字与可重跑命令。这两条的机制已被 `test/via-restore-accounting.mjs`（39 条断言 / 14 场景）与`test/stitch-crossnet-accounting.mjs`（26 条断言 / 7 场景）间接钉住，但**「被闸门覆盖」不等于「本文件里有取证」**，这里不把两者混为一谈。
**统计口径。** 32 条：**26 真 / 4 部分真 / 2 假 / 0 未证实**。第 21-25 条测于 2026-11-26（ISO 8601 见各条正文），分母都是**当次单次运行**，不是整个 `out\` 语料 —— 因此它们不受清理窗口影响；凡引用语料级数字的地方（第 9、16、17 条）时点与分母写在正文或 `out\_probe\fab-census.json` 的 `measured_at`。

语料规模：`out\` 下 **56 个含 `_run.json` 的目录**，其中 **53 个可下单**、3 个有阻断、0 个解析失败。来源是快照 `out\_probe\fab-census.json`，**测于该文件的 `measured_at` 字段**（引用时直接读它，不要读 mtime —— 理由见下一段。这里故意不写「第 N 行」：那种引用会在任何一次插入后指错地方）。

**为什么不能拿 mtime 当时点。** mtime 是文件系统的属性，不是测量的属性：任何人 `git clone` 之后，仓库里每个文件的 mtime 都等于**克隆时刻**。所以「测于 `<文件>` 的 mtime」这句话对**每一个读者**都是错的，而他没有任何办法从仓库里看出真实时点。时点放进了 JSON 的 `measured_at` 字段，字段跟着 blob 走，克隆、拷贝、checkout 都不会改它。

这些数字有时点。`out\` 会被清理脚本按「保留最新 40 个目录 + 每个设计名最新 1 份」滚动裁剪（`scripts/cleanup.ps1:19`），所以任何「N 个目录里 M 个…」都会随时间和清理动作变化；引用时必须带时点与分母，否则下次复算对不上。

## 一、已证实的缺陷（真）

### 2. 补线阶段的丢弃路径：只有一处连日志都没有

**现象。** 兜底补线循环（`for (const v of connErrs)`，`4586` 起、`4766` 收）里一共 **7 处 `continue`**。每一处都意味着「这条断连本轮不再往下走」。注意：其中一部分是**已经动过板**才收尾的（`3814` 跨层分支真的打了过孔），另一部分是真的什么都没做。（`scripts/pipeline3.js:8304 "for (const v of connErrs)"`）

**代码位置。** 典型的那一处 `scripts/pipeline3.js:7269-7271`：

```js
const edPos = ed.position;
const pos = edPos ? { x: Number(edPos.x) * 10, y: Number(edPos.y) * 10 } : v.pos;
if (!net || !pos) { log('patchNoNet', { err: String(ed.globalIndex || ''), obj1: String(ed.obj1 || '') }); continue; }
```

**全部 7 处丢弃点。** 语料：`out\*\_log*.json` 共 **136** 个文件（分母）。

| 行 | 条件 | 日志名 | 语料次数 |
|---|---|---|---|
| `pipeline3.js:8316 "log('patchNoNet'"` | 拿不到网名或位置 | `patchNoNet` | **0** |
| `pipeline3.js:8348 "log('patchNoGeo'"` | 两个图元查不到几何 | `patchNoGeo` | **0** |
| `pipeline3.js:8255,8353 "closestPair"`、`pipeline3.js:8046` | `closestPair` 返回空或距离非有限 | **没有日志** | **无法计数** |
| `pipeline3.js:8399 "log('patchedCrossLayer'"`、`pipeline3.js:8392 "log('patchCrossLayerNoObj'"` | 跨层分支收尾（打孔成功记 `patchedCrossLayer`、失败记 `patchCrossLayerNoObj`） | 两条都有 | **0 / 0** |
| `pipeline3.js:8424 "log('patchIslandPair'"` | 两对象已贴合仍不连通（跨层时先试过打孔） | `patchIslandPair` | **1** |
| `pipeline3.js:8431 "log('patchTooFar'"` | `cp.d > 80`（80mil 上限） | `patchTooFar` | **653** |
| `pipeline3.js:8470 "log('patchNoObj'"` | `create` 之后一个 id 都没拿到（已回滚） | `patchNoObj` | **0** |

**真正的问题在哪一行。** 不是最容易被注意到的 L4311，而是 **L4349**：

```js
const cp = closestPair(o1, o2);
if (!cp || !Number.isFinite(cp.d)) continue;   // ← 没有 log，没有计数，没有痕迹
```

其余 **6** 处都会留一条具名日志，所以能被数出来 —— 六项加起来正好 **654** 次（`0 + 0 + 0 + 0 + 1 + 653 + 0`）。L3764 不留任何东西 —— 它触发了多少次，**现有语料里查不出来**，而且以后也不会查得出来。这跟 `census` 在没产物时报出「56 个目录」是同一类错误：度量失败时保持沉默，读者看到的是一个看起来正常的数字。

**影响。** 「补线阶段会静默丢弃断连」成立，但主因不是丢弃本身：653 次丢弃里 653 次都是「两图元相距超过 80mil」，这是几何上真的接不上，丢弃是**正确**行为，而且它被记了数。把这条写成「补线失败的主因」会指错地方；真正该补的是 L3764 缺一条日志。

**怎么自己核对。**

```bash
# 7 处 continue 的位置（其中一行是唯一没有日志的）
grep -n 'continue;' scripts/pipeline3.js | sed -n '/37[0-9][0-9]:/p;/38[0-9][0-9]:/p'
grep -n 'Number.isFinite(cp.d)) continue'  scripts/pipeline3.js   # L3764，唯一没有日志的

# 分母 + 六个日志名的次数。六项相加必须等于 654，否则这张表就过时了。
ls out/*/_log*.json | wc -l                                       # 136
for k in patchNoNet patchNoGeo patchCrossLayerNoObj patchedCrossLayer \
         patchIslandPair patchTooFar patchNoObj; do
  printf '%-22s %s\n' "$k" "$(grep -o "\"$k\"" out/*/_log*.json | wc -l)"
done
# 期望：0 / 0 / 0 / 0 / 1 / 653 / 0  → 合计 654
```

### 3. 缝合失败：异常被收成一条字符串，错误因此不可定位

**现象。** 缝合阶段画线失败时，catch 只记 `e.message` 的前 120 个字符。没有网名、没有端点坐标、没有图元 id。

**代码位置。** `scripts/pipeline3.js:5083-5086,5100,5118,5224,5251,5302`。try 块里唯一的 API 调用是 L2200 的 `eda.pcb_PrimitiveLine.create(...)`；L2207 已经有 `mId` 保护——代码是**读返回值**判断失败的，不是靠异常；L2224 的 catch 只有 `log('stitchErr', String(e && e.message).slice(0, 120))`。

**语料里观测到什么。** `stitchErr` **37 次**，**全部字面等于** `Cannot read properties of undefined (reading 'primitiveId')`，分布在 7 个目录；每一条都紧跟在 `stitchAnchors` 之后、任何一条 `stitch` 成功之前。

**影响。** 这句 `read 'primitiveId'` 指向宿主侧 `create` 的返回对象为 `undefined`（`api/methods.csv:372` 把 `pcb_PrimitiveLine.create` 记为 public）。**这是位置判断，不是证明**：日志里不带 `from`/`to`/`net`，无法把这条错误对到具体线段，也无法判断是「返回 undefined」还是「返回了但没这个方法」。要让这条可诊断，catch 必须带上调用参数。

**怎么自己核对。**

```bash
grep -n "stitchErr\|getState_PrimitiveId" scripts/pipeline3.js
grep -o '"stitchErr"' out/*/_log*.json | wc -l                                   # 37
grep -o "Cannot read properties of undefined (reading 'primitiveId')" out/*/_log*.json | wc -l
```

### 4. `fixed` 数的是「API 接受了」，不是「间距变好了」

**现象。** `clearanceRound` 同一行里印两个数：`violations`（板上还剩几处）和 `fixed`（本轮调用成功几次）。后者与前者不同源，看起来却像「修了 N 处、剩 M 处」。落盘处在 `scripts/pipeline3.js:8024 "log('clearanceRound', { round, violations"`（`log('clearanceRound', ...)` 各站点）。

**代码位置。** `scripts/pipeline3.js:6990` 落盘 `{ round, violations: clears.length, fixed }`；L4030-4032 的注释原文：

> 判据只看**板上结果**，不问动作成不成功：fixed 数的是"变更 API 接受了"，
> 与"这处间距真的变好了"脱钩（本文件里 modify/delete 失败都是返回值不是异常，
> 所以 fixed 从来只能证明"调用没报错"）。违规数连续两轮不降 = 这个方向修不动了。

退出判据在 L3450-3456：违规数连续两轮不降，就记 `clearanceNoProgress` 并 `break`。

**语料里观测到什么。** 审计记录 5 例。当前能直接核对的一例是 `out/AI_稳压板_7pf5gw-20261126-070858/_log-1-smart-fit.json`：r0 `v=3 / fixed=2` → r1 `v=3 / fixed=2` → r2 `v=3 / fixed=1`，收于 `clearanceNoProgress{"round":2,"violations":3,"stuckAt":3,"fixes":5,"rounds":3}`。三轮里违规数一直是 3，`fixed` 累计涨到 5。

**注意。** 全仓 grep 不到 `modified but not reduced` 这个字面字符串——它是对计数器的解读，不是代码里的字符串，不要当成代码引用。

**影响。** 只要 modify 返回 true 就 `fixed++`，于是「修了 5 处」与「一处没修好」可以同时为真。这是本项目最干净的一条「计数器统计 API 接受」样本。

**怎么自己核对。**

```bash
grep -n "clearanceRound\|noProgressRounds\|clearanceNoProgress" scripts/pipeline3.js
grep -o '{"s":"clearanceNoProgress"[^}]*}' out/*/_log*.json
```

### 7. `coverage` 算完只进日志，没有任何动作或闸门读它

**现象。** 判断「过孔盘有没有盖住线端」的那几个数，算出来、写进日志，然后就没有下文了。

**代码位置。** `scripts/pipeline3.js:8413 "let coverage = null;"`：L4734 `let coverage = null` → L4736-4743 算 `r = dia/2`、`dEnd`（末端到孔心的最小距离）、`covered` → L4745-4748 把 `coverage` 放进 `log('patchIslandPair', ...)` → L4749 `continue`。全文 `coverage` 只此一处赋值、一处构造、一处进日志（L4734 / L4742 / L4745），都在同一个块内，没有第四处读取。

> 【重锚记录】上面这些 `L####` 与 `pipeline3.js:a-b` 是 2026-11-26 22:3x 按**内容**逐条重锚的。重锚实测发现：`pipeline3.js:7369-7383` 这一条当时是对的，但同一段里的裸 `L4408 / L4410-4417 / L4419-4422 / L4423` 已经陈旧约 315 行（它们是更早一版写的）。两种形式并存会让人以为同一段是同一次量的。

**语料里观测到什么。** `patchIslandPair` 仅 **1** 条，且带 `coverage` 字段。

**影响。** 「过孔盘覆盖不足」这个假设至今**没有被任何动作或闸门使用过**。它现在的作用只是让日志里多一个字段；把它读成「已经处理了覆盖问题」是错的。这一条与第 2 条同源：观测到的量不进入判定，判定就不会因为它改变。

**怎么自己核对。**

```bash
grep -n "coverage" scripts/pipeline3.js        # 代码只有 3823 / 3831 / 3836，另有一处注释 1406
grep -o '"patchIslandPair"' out/*/_log*.json | wc -l   # 1
```

### 8. `rulesApplied` 只是一个尺寸命中判断，不进 `_run.json`、不参与判定

**现象。** 日志里有一条 `routeRulesProof`，带 `rulesApplied: true/false`，读起来像「走线规则生效了没有」。它其实只是「成品过孔里有没有一对尺寸等于我们指定的 h/d」。

**代码位置。** `scripts/pipeline3.js:4085` `const specHit = pairs.some(...)`；L1344 `rulesApplied: specHit`。全文件只有这一处赋值，没有分支、没有后续改写。

**语料里观测到什么。** `routeRulesProof` **136 条**：`true` **106** / `false` **30**（22% 的跑法里 rules 没生效）。该字段不进 `_run.json`（`gates` 里没有它），也不参与任何判定。

**影响。** 「把配置传进去 ≠ 生效」成立：22% 的跑法里，指定的过孔尺寸没有出现在成品上。但「它导致了间距问题」是**推论**，语料没有给出关联证据——`rulesApplied=false` 的跑法与最终 DRC 结果之间没有被统计过。

**怎么自己核对。**

```bash
grep -n "rulesApplied\|specHit" scripts/pipeline3.js
grep -o '"rulesApplied":true'  out/*/_log*.json | wc -l   # 106
grep -o '"rulesApplied":false' out/*/_log*.json | wc -l   # 30
```

### 10. `_run.json` 写的是布局前的声明板框，扩板后从不回写

**现象。** 板框在布局后被撑大，产物目录里的 `_run.json` 仍写着设计声明的原值。任何拿它当「本次实际板框」的下游都会比错对象。

**代码位置。** `scripts/pipeline3.js:4113 "const bw0 = D.boardWidthMil"` —— `const bw0 = D.boardWidthMil || 1000, bh0 = D.boardHeightMil || 800;`——是 `const`，全文件 15 处引用里没有一处赋值，所以它**不可能**被回写。L2180-2260 的 `outlineFit` 在装不下时会扩板并算出 `outlineInfo`（`{ow, oh, stage:'expanded'}`，见 L2460-2555），但 `bw0`/`bh0` 一直是布局前的原值；L5010 与 L5070 写出的都还是 `bw0`/`bh0`。

更有意思的是 L4462-4463 这两行注释自己打架：

> 把本次**实际生效**的板框等信息落盘到产物目录，作为独立校验的唯一可信来源。
> 自愈会放大板框，设计文件里的原值已不代表本次实际使用值。

第一行说要写「实际生效的板框」，第二行承认「原值已不代表实际使用值」——而代码写的是 `bw0`，即第二行。注释的意图没有落到代码上。

**外部印证。** `scripts/fabcheck.js:444-445`：

> 实测（106 个目录）：`outlineFit.fits=false` 的目录里 Gerber 总比 `_run.json` 大 —— 那是声明没有回写，属记录缺陷。

fabcheck 因此只报 `W('gerber.outline.size')`，不报 blocker：PCB 厂按 Gerber 生产，不按 `_run.json`。

**语料里观测到什么。** 以 `AI_OLED_底板_5p5g6m-20261126-071309` 为例：`_log.json` 里 `outlineBBox` 是 `{x0:320.05, y0:-1110.6, w:2041, h:1531}`，同一份日志里 `outlineExpandPlan.baseTheory` 仍是 `[1000,750]`，`_run.json` 也写 `1000×750`。

**影响。** 板框真值在 Gerber 里，不在 `_run.json` 里。把 `_run.json` 当权威，会让「声明与实际不一致」这件事永远显示不出来，也会让按它做尺寸对齐的检查一直在比错对象。

**怎么自己核对。**

```bash
grep -n "bw0\|bh0" scripts/pipeline3.js | head -20
grep -o '"outlineBBox":{[^}]*}' out/AI_OLED_底板_5p5g6m-20261126-071309/_log.json
node -e "const j=require('./out/AI_OLED_底板_5p5g6m-20261126-071309/_run.json');console.log(j.boardWidthMil,j.boardHeightMil)"
```

### 12. 流水线自身不查图元绝对坐标是否出框

**现象。** 器件被摆到板框外时，流水线不会发现。它只做两件事：比器件跨度、装不下就扩板。
**代码位置。** `scripts/pipeline3.js:3345-3346`：注释明确「不用绝对坐标比较」，判据是 `spanW <= bw0-40 && spanH <= bh0-40`（器件跨度 vs 板框尺寸，在 L812）。L817-880 只处理「装不下 → 删旧板框、等比扩板」（`outlineExpandPlan` 在 L867）。全文 grep `outside` 只命中语义无关的走廊变量名。

**真正的出框判定在离线校验器里。** `scripts/fabcheck.js:463-468`：

```js
const out = g.coords.filter((c) => c.x < board.minX - EPS_MM || c.x > board.maxX + EPS_MM || c.y < board.minY - EPS_MM || c.y > board.maxY + EPS_MM);
if (out.length) {
  if (COPPER_LAYERS.includes(ext)) B('gerber.coord.outside', ...);
  else W('gerber.coord.outside.silk', ...);
}
```

（上面 `B`/`W` 的参数省略了证据对象，完整见 L463-468。）

**语料里观测到什么。** 这类缺陷只能靠离线校验器发现。本语料里没有把它伪装成通过：`out/_probe/fab-census.json` 的 `blocked_but_self_ok` 是 `[]`——危险方向 0 次（没有「自述通过但实际阻断」的目录）。

一个能同时看到两侧的例子：`out/AI_OLED_底板_5p5g6m-20261126-071309` 的 `_run.json` 里 `gates.outlineOk` 是 **true**（它只比器件跨度），而 `fabcheck` 对同一目录报 8 条阻断，其中 `gerber.coord.outside` 四条：GTL 23 个、GBL 12 个、GTS 18 个、GBS 12 个、GTP 22 个图元落在板框外，外加 `drill.outside` 15 个孔、`pnp.outside` 5 个器件中心出框。板框闸门说「合适」，板子实际做不出来。

**影响。** 诊断顺序要对：先看 `fabcheck`，再看流水线日志。反过来说，`outlineOk:true` 只证明「器件跨度没超板框尺寸」，不证明「没有东西在板框外」——这两句话差得很远。

**怎么自己核对。**

```bash
grep -n "outside" scripts/pipeline3.js
grep -n "gerber.coord.outside" scripts/fabcheck.js
node -e "const c=require('./out/_probe/fab-census.json');console.log(c.blocked_but_self_ok)"
```

### 13. README 生成脚本：动态值算完，散文里写死「两目录」

**现象。** 生成脚本用动态值算出「几个目录、几条阻断」，紧接着在下一句散文里把「两目录」写成常数。落盘后同一段自相矛盾。

**代码位置。** `out/_probe/sync-readme-numbers.py:153-154` 用动态值：`A["fab_blocked"]`、`sum(blk.values())`、`len(blk)`；L155-156 紧接着写死：

```python
L.append("  **不是流水线没跑完**（两目录 `_run.json` 齐全、`ok=false`），"
         "是几何自洽这一步没过。")
```

落盘结果即 `交付-README.md:44-45`：「那 **3** 个目录的 20 条阻断…／**不是流水线没跑完**（**两目录**…）」——同一段里 3 与 2 并存。

**语料里观测到什么。** 实测阻断目录是 **3** 个（`fab-census.json` 的 `self_ok_false.fab_blocked = 3`）。**另**：该脚本只存在于 `out/_probe/`，`scripts/` 下不存在同名文件。

**影响。** 生成器每跑一次，就把同一个矛盾复制一次；而这段散文是给人读的结论区，读者会先信它。

**怎么自己核对。**

```bash
grep -n "两目录" out/_probe/sync-readme-numbers.py 交付-README.md
ls scripts/sync-readme-numbers.py          # 不存在
node -e "const c=require('./out/_probe/fab-census.json');console.log(c.all)"
```

### 14. `fabcheck` 的四类结果同台输出，正则统计会把阻断数放大

**现象。** `blockers`、`warnings`、`notes`、`passes` 四个数组都进同一份 JSON，且四个构造函数都以 `id` 作为第一个键。用正则数 `"id"`，数到的是四类结果的总和。

**代码位置。** `scripts/fabcheck.js:312-319`：

```js
const B = (id, msg, ev) => blockers.push({ id, level: 'blocker', msg, evidence: ev });
const W = (id, msg, ev) => warns.push({ id, level: 'warn', msg, evidence: ev });
const N = (id, msg, ev) => notes.push({ id, level: 'note', msg, evidence: ev });
const P = (id, msg, ev) => passes.push({ id, level: 'pass', msg, evidence: ev });
```

输出在 L764-786：`blockers / warnings / notes / passes` 四个数组平铺在同一个对象里。

**语料里观测到什么。** 区分大小写的调用点数：`B(` 38、`W(` 14、`N(` 6、`P(` 14。审计记录里 `B(` 写的是 39——多出的那 1 个来自 `grep` 默认不区分大小写，把 L168 正则里的 `b(` 也算进去了；这类计数必须逐行核对，不能凭印象。

**根因是结构性的：每个结果条目恰好有一个 `id`。** 所以正则数 `"id"` 数到的是**四个数组的总和**，与阻断数无关。

一个干净目录的直接读数（`scripts/fabcheck.js out/AI_RP2040_系统-20261125-033939`，测于 2026-11-26T13:0x）：`blockers` 长度 **0**、`warnings` **4**、`notes` **5**、`passes` **11** —— 合计 **20** 条，`"id"` 正好 **20** 次。四个数组逐一对账：`warnings` 4 条 / 4 次、`notes` 5 条 / 5 次、`passes` 11 条 / 11 次。

**所以「~19 倍」这个说法本身是错的**（本节先前把它标成「推算，没有实跑复算」，这次补上了）。20 是**条目总和**，不是倍数；分母是 0 时倍数根本不存在。能算倍数的只有带阻断的目录：`examples/d1` 是 1 条阻断 / 22 次 `"id"` = **22 倍**。

对 4 个干净目录实测（2026-11-26T13:0x）：`"id"` 分别 20 / 19 / 18 / 19，阻断数全 0。**量级对，倍数是错的说法**——它在零阻断的板子上会报出十几条「阻断」，而那正是最容易把可下单的板子判死的地方。

**影响。** 用正则统计阻断数会得到数量级错误，而且错的方向是「看起来更糟」，容易把可下单的板子判死。

**正确读法**（两个入口的输出形状不一样，别混）：

- `scripts/fabcheck.js <dir>` 打 JSON：`blockers / warnings / notes / passes` 都是**数组**，`verdict` 是 `PASS|FAIL`，`exit` 是 0/1。取 `Array.isArray(j.blockers)`。
- `cli/pcb.mjs fabcheck <dir>` 打的是**摘要对象**：`{orderable, exitCode, blockerCount, blockerIds, blockers, warnings, raw}`，其中 `blockers` 是**拼接好的字符串**、`blockerIds` 才是数组。对着 CLI 取 `j.blockers.length` 得到的是字符串长度，不是条数。

**怎么自己核对。**

```bash
grep -n "const B = \|const W = \|const N = \|const P = " scripts/fabcheck.js
grep -o "B('" scripts/fabcheck.js | wc -l
node scripts/fabcheck.js out/AI_RP2040_系统-20261125-033939 \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log('blockers',j.blockers.length,'warns',j.warnings.length,'notes',j.notes.length,'passes',j.passes.length)})"
```

### 15. `_run.json.ok` 与「可下单」不是同一批

**现象。** `ok=true` 的目录数（48）与可下单的目录数（53）不相等，而 `ok=true` 集合里的 48 个恰好全部可下单——两个 48 相等是巧合。

**代码位置。** `scripts/fabcheck.js:764-771`：`const verdict = blockers.length ? 'FAIL' : 'PASS'`；`exit: blockers.length ? 1 : 0`。判据同源：有阻断就退出 1。

**语料里观测到什么。** `fab-census.json` 的 `self_ok_true = {n:48, fab_ok:48, fab_blocked:0}`、`self_ok_false = {n:8, fab_ok:5, fab_blocked:3}`，`rows` 里 `fab_exit` 分布 `{0:53, 1:3}`。即：`ok=true` 的 48 个**全部**可下单（危险方向 0）；但可下单总数是 **53**，多出的 5 个来自 `ok=false` 目录。

**影响。** 拿 `_run.json.ok` 当「能下单」会在 5/56 上给出悲观结论（明明可打样却判失败），并在结构上给出危险结论（`ok=true` 但阻断的方向没有任何机制阻止，只是这次恰好 0 次）。两个问题不同：`ok` 回答「流水线自己跑完了没有」，`fabcheck` 退出码回答「能不能下单」。

**怎么自己核对。** 从普查里挑一个 `fab_exit=0` 的目录，再拿 `ok=true` 的目录对比：

```bash
node -e "const c=require('./out/_probe/fab-census.json');for(const r of c.rows)if(r.fab_exit===0){console.log(r.dir);break}"
node scripts/fabcheck.js out/AI_RP2040_系统-20261125-033939 > /dev/null; echo $?   # 0
node scripts/fabcheck.js out/d1 > /dev/null; echo $?                                # 1（copper.thin）
```

固定目录当「通过样本」本身会过期（`out/d1` 现在就是 1），所以每次都从普查里挑。

### 16. 布线变体阶梯：7 份引擎配置里有 5 份从来没被执行过

**现象。** 代码里写了一串「退路」引擎配置（去掉铺铜、只留层、什么都不带），
设计意图是「这份配置布不通就换下一份」。但它们几乎从来不会被执行 ——
因为**决定是否继续的是作业自报的状态，不是板子通没通**。
而起不到作用时作业自报的状态是 `completed`。

**代码位置。** `scripts/pipeline3.js` 的 `variants` 数组（7 项）与
`for (const v of variants)` 循环里的 `if (r.state === 'completed') break;`。
同一文件里另一处注释已经把正确的判据写死了：

> 布线器作业的 state 说的是「作业怎么结束的」，闸门问的是「板子通没通」。

但那一行仍在用作业状态代替连通性。变体阶梯只在作业 **TIMEOUT / ERR** 时才能往下走 ——
换句话说：**唯一能触发退路的路径，是布线器超时。**
而「这份配置布不通」这件事，布线器恰恰报成「我跑完了」。

**语料里观测到什么**（测于 2026-11-26T15:49+08:00，settle 0，扫 `out\` 全部含 `route` 事件的目录）：

| 变体 | 真正执行过的目录数 |
|---|---|
| `margin+ground+pours+keep`（variants[0]） | **132 / 132** |
| `margin+ground+keep`（variants[1]） | 3 / 132（同一个目录的 3 个 attempt 文件） |
| `ground+pours+keep` 及其后 4 份 | **0 / 132** |

即 7 份配置里有 **5 份在 132 个目录里一次都没执行过**。

**一次完整的空转**（`out\ESP32S3_Wireless_Mic_V2-20261126-152721`，26 器件 / 111 连接 / 1000×3700 mil）：

```
route      {"iter":0,"variant":"margin+ground+pours+keep","state":"completed","ms":7270}
routeIter  {"iter":0,"stillUnconnected":121}
route      {"iter":1,...同上...}   routeIter {"iter":1,"stillUnconnected":121}
route      {"iter":2,...同上...}   routeIter {"iter":2,"stillUnconnected":121}
routeEscalate {"reason":"FAST 3 轮后仍有断连，升级 COMPLETION 兜底"}
route      {"iter":3,"variant":"margin+ground+pours+keep","state":"completed","ms":8464}
routeIter  {"iter":3,"stillUnconnected":121}
```

4 次全部 `completed`、6~9 秒、断连数**一动不动**。
同一次运行的 `drcLeaves.byNet` 显示 28 个网络每个恰好 2 处断点 —— 每个网络的两端焊盘都没被碰过，
即**一条走线都没画**。而 4 轮 × 7 变体 × 8 秒的预算就这样烧掉了。

**影响。** 两个：

1. 「配置太严导致布不通时还有退路」这个安全性论证**没有在语料里成立过一次**。
   退路存在，但只有超时才走得到。
2. 一条走线都没画时，`stillUnconnected` 在场次间完全不变，而外侧的 4 轮重试
   只是把同一件事重复 4 次。重试阶梯「越重试越差」那条结论在这里表现为**空转**，
   不是变差 —— 因为什么都没发生。

**怎么自己核对。**

```bash
# 每个变体被多少目录真正执行过
for v in margin+ground+pours+keep margin+ground+keep ground+pours+keep margin+keep-only keep-only ground+pours plain; do
  printf '%-28s %s
' "$v" "$(grep -l ""variant":"$v"" out/*/_log*.json 2>/dev/null | wc -l)"
done
# 单次空转的三个数：耗时 / 断连 / 走线增量
node -e "const j=require('./out/ESP32S3_Wireless_Mic_V2-20261126-152721/_log.json');
for(const e of j.entries) if(/^route|^routeIter|^routeEscalate/.test(e.s)) console.log(e.s,JSON.stringify(e.v))"
```

### 17. 判据从「自报 state」换成「真实新增走线」：方向对，代价错 —— 7 份各烧满 120 s 换来零走线

**已做的修法**（`pipeline3.js`，2026-11-26 15:44 落地）：判据换成
「**本变体真实新增的走线数**」—— 新增 0 条就换下一份配置，新增 >0 条保持原有 break
（无脑多轮会让间距违规翻 6 倍，那条结论没被推翻）；读不出来归 −1 走保守分支，
绝不把「未知」当成「产出 0」。另加一条：一整轮 7 份配置合计 0 条走线就直接结束轮次循环。

这一改动**在写下这段时还没有被任何一次运行验证过** —— 下一次跑通/跑不通的日志才算证据。

**2026-11-26T15:44 的第一次验证：判据方向对，代价错。** 运行
`out/ESP32S3_Wireless_Mic_V2-20261126-154422`（26 器件 / 111 连接 / 1000×3700 mil，
预算 `totalMs=1740000`，settle 无，663 条事件），7 次 route 读数是：

| # | 变体 | state | ms | linesAdded |
|---|---|---|---|---|
| 1 | margin+ground+pours+keep | TIMEOUT | 120681 | 0 |
| 2 | margin+ground+keep | TIMEOUT | 120687 | 0 |
| 3 | ground+pours+keep | TIMEOUT | 120828 | 0 |
| 4 | margin+keep-only | TIMEOUT | 120799 | 0 |
| 5 | keep-only | TIMEOUT | 120765 | 0 |
| 6 | ground+pours | TIMEOUT | 120985 | 0 |
| 7 | plain | TIMEOUT | 120946 | 0 |

读数里有两件事：

- **阶梯真的醒了。** 上一版 `if (r.state === 'completed') break;` 下，
  全语料 143 个目录里 129 个只出现过 `variants[0]` 一个名字；这一轮 7 份全跑了。
- **零产出。** 7 份全部 `linesAdded: 0`，`routeAllVariantsNoOp {iter:0, variants:7,
  stillUnconnected:121}`。845 s 换来 0 条走线。
- **极差 304 ms。** 七个耗时全在 120.7~121.0 s 之间，精确撞在同一个上限上。
  同极差只有一个解释：限制因素是**时间**，不是引擎配置。换配置不会让它更快，
  只会把同样的 120 s 再烧一遍。

代价按下表分摊（phase 增量的分母是 1726.1 s）：

| 阶段 | 增量 | 占比 |
|---|---|---|
| `autoRouting`（7 份阶梯） | 937.1 s | 54.3% |
| `patchDrc` | 216.8 s | 12.6% |
| `stitchGaps` | 204.4 s | 11.8% |
| `drc` | 135.1 s | 7.8% |
| `fixClearance` | 97.7 s | 5.7% |
| `autoLayout` | 44.3 s | 2.6% |

于是 `drc` 只剩 135 s、`connBeforePour {leftMs: 118829}`，
**导出 0/6，六个文件的 `skipped` 全是 `budget`** —— 这一轮连一个可打样产物都没产出。

**根因：两件不同的事被写进了同一个分支。** `state` 回答「作业怎么结束的」，
`linesAdded` 回答「板子有没有多一条线」，而处置取决于**组合**：

| state | linesAdded | 含义 | 处置 |
|---|---|---|---|
| `completed` | 0 | 这份配置在这块板上布不出来（算完了是空的） | 换下一份配置 |
| `completed` | >0 | 有产出 | 保持 break，不加轮次 |
| `TIMEOUT` | 0 | **没算完**，什么也没学到 | 换配置没用；要么给时间，要么收手 |

**已做的修法（`pipeline3.js`，2026-11-26T16:20 落地，sha `DC96A26B5228` → `F75F8090C06D`）。**
按「超时且零新增走线」计数，连续 2 次就 `break` 出阶梯并留证据：

```js
if (r.state === 'ERR' || (r.state === 'TIMEOUT' && linesAdded !== null && linesAdded === 0)) {
  timeoutNoOpStreak++;
} else { timeoutNoOpStreak = 0; }
if (timeoutNoOpStreak >= 2) {
  log('routeLadderAbort', { iter, after: routeAttempts.length, streak: timeoutNoOpStreak,
    tried: routeAttempts.map((a) => a.variant), notTried,
    why: '连续 2 次超时且零新增走线 —— 限制因素是时间不是配置，换配置不会更快',
    savedMsApprox: Math.max(0, notTried) * 120000 });
  break;
}
```

阈值取 2 不取 1：一次超时可能是机器抖动；两次撞同一个上限、且一条线都画不出来，
那是这块板的信息。日志写 `notTried` 而不是只写「试过了」——
否则读日志的人会把「收手」误读成「7 份都试遍了」。

**这条修法本身在写下这段时也还没有被运行验证过。** 记录在这里，
等下一次运行的 `routeLadderAbort` 事件来判。

**更上游的问题没有解决。** 上面的补丁只让**代价**变小，没有让板子通。
7 份配置在 120 s 内一条走线都画不出来，这件事仍未解释：
同一套网络在 v1（自动布局，2600×1900 mil = 69538 mil²/连接）上能到
`stillUnconnected: 10`。所以「布不出来」不是这张网表的天性，
而是本版板形/摆放的某个具体约束。

### 18. 焊盘落在板框外，而「跨度」判据把它报成「只差 48 mil」

`outlineFit` 的 `fits` 比的是焊盘 bbox 的**尺寸**，不是位置：

```js
const fits = padN > 0 && spanW <= bw0 - 40 && spanH <= bh0 - 40;
```

实测 2026-11-26T15:44（`out/ESP32S3_Wireless_Mic_V2-20261126-154422`，
padN=159，板框 1000×3700 mil）：

```
outlineFit               {padN:159, bbox:[73,-3827,855,-119], span:[782,3708], board:[1000,3700]}
outlineFit.explicitFixed {board:[1000,3700], span:[782,3708], over:[0,48]}
antennaKeepout.overhangDetail {des:'U1', boardMinY:-3705, partMinY:-4117.5, partMaxY:-3087.3}
```

三件事同时成立：

- 板框底边实测 **-3705**；
- 全部焊盘最低点 **-3827**；
- ⇒ **122 mil（3.1 mm）的焊盘整排挂在板框之外**；
- 而判据报的是「跨度超 48 mil」—— 一个听起来像「只差一点」的数。

尺寸略大和位置错位被混成了同一句话。位置才是致命的那个：挂到板外的焊盘
没有任何可连的端点，布线器对它们一条线都画不出来。

**根因是封装原点。** ESP32-S3-WROOM-1 的原点在**焊盘区中心**，不是本体中心：
同一轮 EDA 报本体 bbox `[-4117.5, -3087.3]`（中心 -3602.4），而摆放坐标是 -3467，
偏 **135.4 mil** ≈ `(1030-748)/2 = 141`。布局表按「原点在本体中心」算，
于是整体往上错了 141 mil。

**修法**（`scripts/pipeline3.js:3360-3377`）：判位置，不判尺寸。新增
`padOffBoard` 事件，逐边打 `left/right/bottom/top` 的越界量，超过
`PAD_OFFBOARD_TOL = 50` mil 就让整轮失败。容差取 50：远大于板框线宽与取整
带来的几个 mil，又远小于实测的 122。

**这条判据截至写下这段（2026-11-26T16:40 +08:00）还没有跑过。**

### 19. 天线净空带盖住模组自己的焊盘，出线被整段封死

`antennaKeepout` 原来只查一件事：**别的**器件有没有闯进净空区（`intruders`）。（代码 `scripts/pipeline3.js:4511 "log('antennaKeepout', antennaKeepout)"`）
它不查这条带子有没有压住被豁免模组**自己的焊盘**。

原设计给的带子是 `{"x0":0,"x1":1000,"y0":-3700,"y1":-3460}` ——
240 mil 高、横贯全板。而 U1 的焊盘区在 **-3835…-3087**，相当一批焊盘正落在带子里。
带子建的规则是 `ruleType:[5,6,7]` = `NO_WIRES / NO_FILLS / NO_POURS`，
于是这些焊盘的**出线方向被整段封死**。

实测 2026-11-26T16:20（`out/ESP32S3_Wireless_Mic_V3-20261126-162010`，1300×3700）：
这一轮**布通了**（`tracksAdded` 合计 602、导出 6/6），但 DRC 叶子分布里有一组
专属于这条带子：

```
Clearance Error | Prohibited Region to Track   7
```

7 条全部落在 `y = -3459 / -3513 / -3568`，也就是带子下沿 -3460 附近 ——
走线从模组焊盘往上出，撞在这条本不该存在的边界上。

**修法**（`scripts/pipeline3.js:3533-3549,3568-3572`）：
1. 带子收窄到 13 mil（`-3700…-3687`），正好卡在模组焊盘外沿之外；
2. 新增 `padsInBox` 计数：净空带里只要还有焊盘就报错，并列出 5 个坐标样本。
   判据不看器件归属，只用一条更强的性质 —— **禁布区里有焊盘 = 这个网络的唯一出口被封死**。
   只在 `allowDesignators` 非空时启用（那就是天线净空带），窄范围，不越界。

**这条判据同样是新加的，截至 2026-11-26T16:40 +08:00 还没有跑过。**

### 20. 「7 份配置零走线」不是布线器的问题，是板宽

这是第 17 条结尾那个未解问题的答案。

同一份网表（26 器件 / 111 连接 / 27 网络），只是板宽不同：

| 运行 | 板框 | 布线结果 | 用时 |
|---|---|---|---|
| `ESP32S3_Wireless_Mic_V2-20261126-154422` | 1000×3700 mil | 7 份配置 `tracksAdded` 全 0，`stillUnconnected` 停在 121 | 1740 s 全烧在阶梯上 |
| `ESP32S3_Wireless_Mic_V3-20261126-162010` | 1300×3700 mil | iter0 一次画 **431** 条，`stillUnconnected` 122 → **27** | 561.7 s（预算的 32%） |

1300 那一版的逐轮读数：

```
routeIter {iter:0, stillUnconnected:122, tracksAdded:431}
routeIter {iter:1, stillUnconnected: 81, tracksAdded: 12}
routeIter {iter:2, stillUnconnected: 81, tracksAdded:  4}
routeIter {iter:3, stillUnconnected: 27, tracksAdded:155}   ← COMPLETION 保底轮
```

只有 +300 mil 的差别，产出从 **0 条**变成 **602 条**。

**为什么。** ESP32-S3-WROOM-1 的封装宽 **748 mil**。板宽 1000 mil 时两侧各剩
`(1000-748)/2 = 126` mil 的逃逸通道，按 `MARGIN_RULES`
（`clearance:8 / padClearance:8 / edge:15 / width:10 / via{d:24,h:12}`）
只放得下约 4 条走线，而 41 个引脚里有 35 个要从这片窄带往外走。
1300 mil 把通道加宽到 276 mil。

**这一条不改代码。** 它改的是「板宽是设计意图」这个前提：`outlineFit` 在显式
摆放模式下拒绝放大板框是对的（第 10 条的反面），但它同时意味着**板宽选错时
没有任何东西会提醒你**。所以 `padOffBoard` 与逐轮 `tracksAdded` 是唯一能在
早期看出「这块板根本布不出来」的两个读数 —— 前者判几何，后者判产出。

**引用的分母。** 0 条与 602 条的分母都是「本轮 `pcb_PrimitiveLine` 数量差值」，
不是「连上的网络数」；27 与 121 的分母都是 DRC 报出的断连叶子数。两组数不同源。

### 8 的补记（2026-11-26T15:44 落地）

上面第 8 条写的 `rulesApplied` 用**一个字段表达了两个意思**，已改成三态：

- 它数的是全部过孔，而其中通常是 `ground.epVias` 打出来的 EP 地孔
  （实测 `epViaAt` 的 `near` 值 19.4~25.6 —— EP 地孔尺寸由 `ground.epVias` 控制，
  本来就不受 `rules.via` 约束）。
- 所以 `false` 只证明「没有过孔符合 spec」，**不能**证明「rules 被引擎忽略了」。
  尤其布线器一条走线都没画时，根本不存在信号过孔，此时对 `rules.via` 无从判断。

现在输出 `verdict: applied | ignored | unmeasurable` 加一句 `why`，旧字段改名
`specViasPresent`（只表示「有 spec 过孔」这一件事）。第 8 条正文里的 106/30 是一份
**2026-11-26 早于本次改动**的测量，仍然成立，但它回答的是旧字段的问题。

## 二、部分成立（部分真）

### 1. `skippedNoAnchor` 全为 0：字段是真的，「健康」是半结构性的

**成立的那一半。** 字段真实存在并被写进日志：声明在 `scripts/pipeline3.js:5926 "let skipNoAnchor = 0, skipTooFar = 0;"`，在「断点离同层锚点超过 12mil」时自增（`scripts/pipeline3.js:6021 "if (myIsland < 0 || myD > 12) { skipNoAnchor++; continue; }"`），随 `stitchRound` 一起落盘（`scripts/pipeline3.js:6112 "log('stitchRound', { round"`）。审计表里 **66 轮** `stitchRound` 的 `skippedNoAnchor` 全为 0。按同一判据在 2026-11-26 11:1x 对当前 56 个含 `_run.json` 的目录重跑一次（`--settle 180` 无关，这里是读盘统计），是 **78 轮、非零 0 次**——轮数变是因为语料被滚动过，结论同一个：一次都没触发过。

> **行号于 2026-11-26T19:48 重锚过（+497）。** 本节原先写的是 `1651,1686,1697,1731`，`patchE`/`patchF` 往 `pipeline3.js` 里插了 497 行之后全部失效。重锚不是加个常数就完事：六个锚点逐个按**内容**核对过 —— `2148` 确是 `let skipNoAnchor = 0, skipTooFar = 0`、`2183` 确是 `myD > 12` 自增、`2194` 确是 `!other` 分支、`2228` 确是 `stitchRound` 落盘、`2171`/`2173` 确是 `pool.length < 2`/`islands.length < 2`。
> **教训：** `test/doc-refs.mjs` 当时对本文其余十几处同样失效的引用**全部亮绿灯**，因为它只检查「被指到的那一行不是空的」。行号漂移后指向的往往是别人的代码，非空、合法、但完全无关。所以「引用能解析」不等于「引用指对了」—— 这条闸门的能力边界必须写明，不能拿它当引用正确性的证据。

**不成立的那一半。** 把这个 0 读成「找不到锚点这条路径被健康覆盖」不成立。L2194 的 `else skipNoAnchor++` 分支**在静态上恒不可达**：

```js
if (!other || otherD > MAX_GAP) { if (other) skipTooFar++; else skipNoAnchor++; continue; }
```

`other` 来自非空 `islands`；而 L2171 `if (pool.length < 2) continue`、L2173 `if (islands.length < 2) continue` 已经保证 `islands` 至少 2 个岛。遍历除 `myIsland` 以外的岛时，`other` 必然被赋值，所以 `!other` 永远为假，`else` 永远走不到。能自增 `skipNoAnchor` 的只剩 L2183。

所以「为 0」有一半是结构性的：它只说明「断点从没落在离最近锚点 12mil 之外」，并不说明「这条路径被走过并正常归零」。

计数管道本身是活的，`skippedTooFar` 在同一批轮次里不为 0（审计表记的是同一设计三轮 **24 / 84 / 22**）。当前 `out\` 里能直接看到的是另一组，例如 `out/AI_纯分立_17py4dl-20261126-064538/_log-1-smart-fit.json` 的三轮是 `0 / 42 / 42`，`out/Crystal_RTC_Clock-20261126-085027/_log-4-expand-1.25x-retry2.json` 是 `4 / 6 / 7 / 7`。数值会随语料滚动而变，要点不是具体数字，而是「同一轮里 `skippedTooFar` 非零、`skippedNoAnchor` 恒零」这个形状。

**影响。** 报「`skippedNoAnchor` 全 0，锚点命中率 100%」是过度解读；准确说法是「唯一可达的那条自增分支从未触发，另一条分支从未可达」。

**怎么自己核对。**

```bash
sed -n '1650,1700p' scripts/pipeline3.js
grep -o '"skippedNoAnchor":[1-9]' out/*/_log*.json | wc -l   # 0（非零一次都没有）
grep -o '"skippedTooFar":[1-9]' out/*/_log*.json | wc -l      # 非零
```

### 5. 「白名单」：收窄是真的，名单不存在

**成立的那一半。** 补线对象的筛选确实是逐级收窄的五道门：

- `scripts/pipeline3.js:7150`：只认 `errorType === 'Connection Error'`；
- L4637：还要有 `net` 与 `pos`；
- L4668：还要 `o1`/`o2` 两个对象几何都取得到，否则 `patchNoGeo`；
- L4684：`cp.d <= 1.0` 落入「孤岛/跨层」分支（跨层先打过孔，否则记 `patchIslandPair`）；
- L4751：`cp.d > 80` 放弃，记 `patchTooFar`（已吞 653 条）。

**不成立的那一半。** 「白名单 / allowlist / whitelist」这些词在 `pipeline3.js` 里**一次都搜不到**。它不是一个可列举的名单，而是「叶子形状 + id 可解 + 间距区间」的复合条件——每一道门都是对**对象**的判断，不是对**类型名**的查表。

**影响。** 写成「白名单」会让维护者以为改个数组就能放开某类断点，实际上要改的是几何可解性与间距阈值。措辞会把人引到错误的位置。

**怎么自己核对。**

```bash
grep -n "whitelist\|allowlist\|白名单" scripts/pipeline3.js   # 0 命中
sed -n '3590,3600p;3720,3730p;3750,3760p;3770,3780p;3835,3845p' scripts/pipeline3.js
```

### 11. 重试阶梯：机制上有预缩，语料里 0 次收缩

**成立的那一半。** 「重试阶梯能把板改小」有代码支撑。`run-all.ps1:878-880 "if ($baseArea -gt [Math]::Max($estArea * 2.2, $FIVExFIVE_MIL2)) {"` 是**预缩**分支：`if ($baseArea -gt [Math]::Max($estArea * 2.2, $FIVExFIVE_MIL2)) { $baseW = [int]($estSide * 1.15); ... }`。L565-571 才是放大。阶梯本身在 L683-726（`$healPlans` 的四个 @{w;h;tag}）：smart-fit 之后三档 `expand-1.25x / retry / retry2` 尺寸相同，只差 tag。

按 `designs/*.json` 复算，唯一触发预缩的是 `d7-rp2040-flash.json`（声明 2400×1800、11 器件 56 连）→ smart-fit 1212×1212、expand 1515×1515，**比设计声明小**。

**不成立的那一半。** 「语料里重试阶梯把板改小了」不成立。审计表在当时的 `out\` 快照（64 个目录、56 条 `_run.json`）里记 **0 次收缩转移**。按同一判据在 2026-11-26 11:1x 对当前语料重跑：**25 个目录有 ≥2 次 attempt，收缩转移 0 次**（目录数不同是因为 `out\` 被滚动裁剪过）。所有尺寸序列要么不变要么放大。`1400×1100 → 1750×1375` 是 `d11-crystal-rtc`，纯 1.25× 放大。收缩只发生在「设计声明 → 第一轮」这一跳，不发生在尝试之间。

**影响。** 两个结论必须分开写：机制存在（且只对一个设计生效）；语料没有观测到它在重试之间把板改小。合并成「重试阶梯会收缩板框」会让人以为失败后继续重试能缩小板子。

**怎么自己核对。**

```bash
sed -n '504,518p;536p;554p;561p;569p' run-all.ps1
node -e "const d=require('./designs/d7-rp2040-flash.json');console.log(d.boardWidthMil,d.boardHeightMil,d.components.length,d.connections.length)"

# 数连续 attempt 之间的收缩转移（按 _run-N 的数字序排，不是字典序）
node -e "const fs=require('fs');let seqs=0,shr=0;for(const d of fs.readdirSync('out')){const f='out/'+d;if(!fs.existsSync(f+'/_run.json'))continue;const s=fs.readdirSync(f).filter(x=>/^_run-.*json$/.test(x)).sort((a,b)=>(+a.match(/_run-(\d+)/)[1])-(+b.match(/_run-(\d+)/)[1])).map(x=>{const j=JSON.parse(fs.readFileSync(f+'/'+x,'utf8'));return [j.boardWidthMil,j.boardHeightMil]});if(s.length<2)continue;seqs++;for(let i=1;i<s.length;i++)if(s[i][0]*s[i][1]<s[i-1][0]*s[i-1][1]){shr++;console.log('SHRINK',d,s[i-1],'->',s[i])}}console.log('dirs with 2+ attempts:',seqs,'shrink transitions:',shr)"
```

## 三、被证伪的说法（假）

### 6. 「负 Y / 坐标 (1226.7,-1018.9) 是坐标系符号错」——不成立

**当初为什么会这么以为。** 布局产物里出现负 Y（例如 -671…-229、-1018.9），第一反应是「坐标系取反了」；而 `(1226.7,-1018.9)` 这个坐标又反复出现在调试记录里，看起来像一个系统性偏移的证据。

**实际是什么。** 负 Y 是布局产物的正常形态。`scripts/pipeline3.js:3345-3346` 的注释原文：

> 注意：布局产物常在负 Y（如 -671..-229），这**不是**问题 —— d1/d2/d3 都这样且全部通过。
> 唯一要判的是"器件范围是否超出板框尺寸"，用尺寸比较，不用绝对坐标比较。

而且 `(1226.7,-1018.9)` 全仓只出现在三个测试脚本里：`scripts/_test-snap-dot.js:65-75`、`scripts/_dbg4.js:14-15`、`scripts/_dbg5.js:10-11`。它是 d10 实测几何做成的**测试夹具字面**，不是流水线的输入或常量。`pipeline3.js` 全文没有 svg / y_cart / 取反逻辑。

另一侧也不成立：`scripts/fabcheck.js:415` 的 board 是从 GKO 自己的坐标取 ±范围（`Math.min(...xs)` / `Math.max(...xs)`），不存在「假设原点在 (0,0)」。

**证据在哪。** 上面三处夹具 + L729-730 的注释 + L415 的板框来源。

**怎么自己核对。**

```bash
grep -rn "1226\.7" scripts/ --include=*.js
sed -n '728,734p' scripts/pipeline3.js
grep -n "svg\|y_cart" scripts/pipeline3.js    # 无命中
sed -n '409,419p' scripts/fabcheck.js
```

### 9. 「Slot Region 完全没有处理分支」——不成立

**当初为什么会这么以为。** DRC 反复报 `Slot Region to Track`，而 fixClearance 挪不动它，于是推断「流水线根本不认识槽」。

**实际是什么。** 至少有五条独立路径在处理 Slot Region（下面按**事件名/函数名**定位，不再按行号 —— 行号会在任何一次插入后指错地方）：

- **`slotKeepout`（L1049-1114）**：把 MULTI(12) 的填充罩成禁布区。L1085 是 `eda.pcb_PrimitiveRegion.create(12, spoly, [5, 7], 'noWire-' + …)`；`let slotKeepout` 在 L1062，`log('slotKeepout', slotKeepout)` 在 L1114；
- **`slotKeepout.found === 0` 的分支（L1099 / L1127）**：专门区分「板上真没有槽」与「按 Fill 查错了层/类型」——不再猜，改成去普查 `pcb_PrimitivePad` 的孔型，把 `holeTypes`（实测本板 `{ROUND: 8, SLOT: 4}`）与 `npth*` 一起落盘；
- **`ensureGeoIdx()`（L2468）+ 按类试访问器（L2560-2644）**：先把 6 个类的 `getAllPrimitiveId()` 建成 id→类索引，再按 owner 试 `getState_ComplexPolygon` / `getState_Polygon`、用 `getSource()` 兜底，轮廓用 `discretize({ step: 5 })`（L2441）取点；
- **`slotPadGeometry()`（L2676）+ `slotHoleUsed`（L2897）**：DRC 报的 'Slot Region' 不属于任何已索引类时，用**真槽孔几何**（`getState_Hole()` 的 SLOT）替代与它无关的外接盒；配套的诊断是 `slotGeoCmp`（L2748 / L2763），它把 `violInFabricatedBox` / `violInRealHole` / `violInRealHoleOf` 三个判据分别落盘；
- **`noSideIsViaOrTrack()`（L3074）**：两侧都不是 Via/Track 时两个修复环都不认领，按 `uncovered` / `covered` 分桶（L3103，L3117 复用同一判据，避免判据写两遍）；把障碍类型落盘的则是 `log('trackRerouted', …)`（L3841）与 `log('clearanceNoHandler', …)`（L3861）。

语料 `trackRerouted` 里 `obstacleType:"Slot Region"` 出现 **22 次**——它确实作为障碍物被处理过。

**准确的表述。** Slot Region **作为障碍物已处理**。**作为被违规对象时**，有一角确实没有认领者：`clearanceNoHandler.uncovered` 里出现过 `SMD Pad×Slot Region` 与 `Hole×Slot Region`（当前语料里各见到 `n=1` 的一轮），两侧都不是 Via/Track——L2674-2677 的 `noSideIsViaOrTrack` 正是判据，所以两个修复环都不认领。而 `Slot Region to Track` 是 **covered** 的：`drcLeaves.byType` 的键写作 `Clearance Error | Slot Region to Track`，当前语料共 **25** 条；它有一侧是 Track，Track 环会认领。

**本次实测的一条新事实（会改变对这条的理解）。** 2026-11-26 的 v3 两次运行里，`Slot Region to Track` 的 10 条违规**全部落在同一个** 19 位 id `e9965320fba7ed20e37`（父图元 `e9965320fba7ed20`，`obWH [17,17]`、中心 `(650,-231)` ＝ 板宽正中、靠近板子上沿），而同一轮的 `slotKeepout` 普查是 `{found:0, created:0, holeTypes:{ROUND:8, SLOT:4}, censusEmpty:true}`：

- 板上有 **4 个真槽孔**（USB-C 屏蔽焊接槽，25×25 mil，位于 `(187,-2674)` 附近，网络 GND）—— 按 Fill 找槽那条路**一个都没找到**（`found:0`）；
- DRC 报的那个 "Slot Region" **不是**这 4 个槽孔中的任何一个：`violInRealHole:false`、`violInRealHoleOf:[]`，离最近的槽孔 2000+ mil。

所以「Slot Region」在这个 EDA 的 DRC 词汇里指的是**任何被当成槽/区的不规则图元**，不只是钻孔槽。把「查到 4 个 SLOT 孔」当成「已覆盖全部 Slot Region 违规」是错的。用 `ensureGeoIdx()` 把父图元 `e9965320fba7ed20` 解析成具体类别，是下一步要落盘的诊断。

**影响。** 「没有处理分支」和「有一类违规没人认领」是两件事，当初混成了一件。前者错，后者对。

**怎么自己核对。**

```bash
grep -n "slotKeepout\|slotHoleUsed\|Slot Region" scripts/pipeline3.js
grep -o '"obstacleType":"Slot Region"' out/*/_log*.json | wc -l   # 22
grep -o '{"s":"clearanceNoHandler".*' out/*/_log*.json | head
```

## 四、两个不该写进清单的「假红」

这两个现象看起来像缺陷，其实不是。写在这里，是因为它们各自被误判过一次。

### `node --check scripts/pipeline3.js` 会 exit 1，但不是语法错误

`scripts/pipeline3.js` 不是独立模块，而是宿主 `invoke` 的**顶层 await 函数体**。在 CommonJS 里直接 `node --check`，第一个顶层 `await`（L205）就会报 `SyntaxError: await is only valid in async functions and the top level bodies of modules`。

仓里真正的闸门有两处，都按「包装后的函数体」解析：`run-all.ps1:138 "try { new (require('vm').Script)('(async function(){'"`（不通过就回退上一次验证过的备份），以及全仓闸门 `test/syntax-gate.mjs`。后者在 `test/syntax-gate.mjs:10-12` 记了一张对照表：受跟踪 `.js` 186 个、`node --check` 失败 92 个（≥49%）、按真实形式解析失败 0 个。

也就是接近一半的 `.js` 在 `node --check` 下必然假红（这张表也随文件数变，别单独引用其中的数字）。看到一个红就去「修」，会修一个不存在的问题；学会忽略它，真正的语法错误也会被一起忽略。要查语法，跑 `node test/syntax-gate.mjs`。

### `_run.json.ok` 与 `pcb_fabcheck` 退出码不是同一件事

`ok` 回答「流水线自己跑完了没有」，退出码回答「能不能下单」。48 与 48 相等是**巧合**：`ok=true` 的 48 个全部可下单，但可下单总数是 53，多出的 5 个来自 `ok=false` 目录；两个集合不同，48 ⊂ 53。

把它们当成同一个判据，会在这 5/56 上给出悲观结论；更麻烦的是结构上允许「`ok=true` 但阻断」这种危险组合存在——本例中危险方向 0 次，但那是一次测量，不是保证。详见第 15 条。

## 五、这些缺陷的共同形状

1. **记录字段与判定脱钩。** `fixed`、`rulesApplied`、`coverage` 都是「记了，但没有任何闸门读它」。日志因此可以很丰富，而结论完全不受影响——字段的存在被当成了机制的存在的证据。
2. **异常被收成一条字符串。** `stitchErr` 37 次同一句，不带网、坐标、对象 id。一个本来可定位的错误，被降级成一个只能数出现次数的错误。错误处理的形状决定了事后能回答什么问题。
3. **闸门缺失处默认为通过。** `patchNoNet` 静默 `continue`；`skippedNoAnchor` 全 0 被读成健康；`clearanceNoHandler` 只打日志不阻断。没有闸门时，默认值的方向永远是「看起来没问题」，而「看起来没问题」与「问题不存在」在文件层面同形。
4. **计数器统计「API 接受了」，不是「问题解决了」。** `fixed` 数 modify 返回 true，`rulesApplied` 数尺寸命中，`stitch` 数 create 返回对象非空。三处都把「调用没报错」编码成了「缺陷已修」，而真正的判据（违规数、连通性）在另一个变量里，且常常更难看。
5. **判定分散在两个程序里。** 流水线不查绝对坐标出框，fabcheck 才查；`_run.json` 写声明值，Gerber 才是真值；`ok` 与退出码各答各的。没有任何一处同时持有两边的事实，所以「记录缺陷」只能靠离线校验器发现——而离线校验器的结论又常常只被读成一行 summary。

## 附：核对方式

以下命令都在仓库根执行，路径是仓库相对路径。

```bash
# 1. 定位一条结论的代码位置
grep -n "patchTooFar" scripts/pipeline3.js

# 2. 读某一段上下文（POSIX / PowerShell 等价，0 基偏移）
sed -n '3700,3730p' scripts/pipeline3.js
Get-Content scripts/pipeline3.js | Select-Object -Skip 3699 -First 31

# 3. 数一条日志在语料里出现几次（POSIX / PowerShell 等价）
grep -o '"patchTooFar"' out/*/_log*.json | wc -l
(Select-String -Path out\*\_log*.json -Pattern '"patchTooFar"' -AllMatches | ForEach-Object { $_.Matches.Count } | Measure-Object -Sum).Sum

# 4. 看某条日志的原始形状（不带缩进，可直接 grep）
grep -o '{"s":"clearanceNoProgress"[^}]*}' out/*/_log*.json

# 5. 复算可打样性（会重新扫一遍 out\）；只读已有快照则跑第二行
node cli/pcb.mjs census --settle 180
node -e "const c=require('./out/_probe/fab-census.json');console.log(c.all,c.self_ok_true,c.self_ok_false)"

# 6. 读 fabcheck 的正确姿势：结论看退出码，明细看数组
node scripts/fabcheck.js out/AI_RP2040_系统-20261125-033939 > /dev/null; echo $?   # 0
node scripts/fabcheck.js out/d1 > /dev/null; echo $?                                # 1（copper.thin）
```

`scripts/fabcheck.js` 输出 JSON（`blockers` 是数组）；`cli/pcb.mjs fabcheck` 输出摘要对象（`blockers` 是字符串、`blockerIds` 才是数组）。两个入口别混着解析。

**引用数字时带三样东西：** 分母（是「有 `_run.json` 的目录」还是「所有目录」）、时点（普查快照里的 `measured_at` 字段，**不是**文件 mtime）、窗口（`--settle` 的值）。三者缺一，数字下次就对不上。`out\` 会被 `scripts/cleanup.ps1` 按「保留最新 40 个 + 每个设计名最新 1 份」滚动裁剪，所以任何「N 个目录里 M 个…」都会随时间和清理动作变化。

## 六、2026-11-26 夜里新测出来的五条

### 21. `2>&1 | Out-String` 把日志并进 JSON，把一次成功构建判成 `NON_JSON`

**现象。** `out/ESP32S3_Wireless_Mic_V3-20261126-163653` 那次构建跑了 781.5 s，
`_run.json` 里 `routeState:"completed"`、`exportsOk 6/6`、`imported:true`、`outlineOk:true`，
`padOffBoard` 四项全 0 —— 也就是说**活儿干完了**。而 `run-all.ps1` 打印
`输出不是 JSON（NON_JSON 未知输出）`，然后 `重建 session` 并重跑了一整轮。

**根因（判别实验，不是推断）。** 探针 `F:\cache\temp\probe-stdout-encoding\probe.ps1`
在 pwsh 7.7.0、`[Console]::OutputEncoding = utf-8 (65001)` 下跑四种组合：

| 组合 | 结果 |
|---|---|
| `2>&1` + 默认编码 | **抛** `Unexpected character encountered while parsing value: l`，raw 头 80 字节 = `[log] routeIter iter=0\n{"ok":true,...}` |
| 只取 stdout + 默认编码 | 解析成功，中文正常 |
| 只取 stdout + 强制 utf8 | 解析成功 |
| stdout + `stderr` 重定向到文件 | 解析成功，stderr 文件内容 = `[log] routeIter iter=0` |

所以**编码不是原因，合流才是**。`cli/pcb.mjs` 第 6 行自己写着
「输出默认是单行 JSON（stdout），日志走 stderr —— 这样 `pcb fabcheck | jq` 永远可用」。
被测程序遵守了契约，是调用方把它拆散的两个流又粘回去了。

**为什么当时连原因都查不出来。** 解析失败时**没有留任何原始输出**（仓库里一个 `fail-*.txt` 都没有），
所以能拿到的全部线索就是 `NON_JSON` 这四个字。这跟 AGENTS.md
「量具读不到输入时不许沉默」是同一类错：它不是沉默，是**只留下一句没有内容的话**。

**还有一层。** 一个**本地解析**缺陷被报成了**会话**失败，于是唯一的处置是
`Reset-Session` + 整轮重跑。而预算是在多次尝试之间共享的（第一轮结束时
`budgetEnd {totalMs:1440000, leftMs:658460}`），所以这次误判直接吃掉了那次运行一半的实际工作量。
「工具不许把自己的输入/环境缺陷报成对被测对象的判决」—— 这条被违反了。

**已修。** `run-all.ps1` 新增 `Invoke-PipelineRaw`（stdout / stderr 分开取、强制 UTF-8 解码、
整体解析失败时抢救式抠出最外层 `{...}` 再试一次）与 `Save-InvokeFailure`（解析失败一定把两个流的
头 4000 字节落盘到 `fail-*.txt`）。五处捕获点统一走它，并加了一条残留检查：
**`invoke` 行里不许再出现 `2>&1`（注释不算）**。

三向证明（`F:\cache\temp\probe-stdout-encoding\prove.ps1`，从落地后的 `run-all.ps1` **原样抽出**函数体、
不手抄，配假 CLI）：

- A `stderr` 有噪声 + `stdout` 干净 → 解析成功，中文正确 ← 正是本次事故的形状；
- B `stdout` 前面还有一行垃圾 → 靠 `{...}` 抢救成功；
- C `stdout` 完全不是 JSON → **必须失败**（否则这段抢救就是个永不失败的假闸门）。

### 22. 强轮上限 6 比 4 差，而且 DRC 直方图跟布线结果无关

**实测。** 同设计、同板（1300×3700）、同一份脚本，前四轮逐字节一致，之后每次强轮一好一坏：

```
iter0 FAST  122 -> 72   tracksAdded 537
iter1 FAST   72 -> 72   tracksAdded  17
iter2 FAST   72 -> 72   tracksAdded   4
iter3 强轮   72 ->  6   tracksAdded 186   delta -66   ← 目前最好
iter4 强轮    6 -> 105  tracksAdded  12   delta +99   ← 15 倍恶化
iter5 强轮  105 -> 20   tracksAdded   1   delta -85
```

**更关键的一半。** 4 轮（`iter<4`）与 6 轮跑出来的 DRC **完全一样**：`drcLeafCount 33` /
`drcTotalCount 66`，`byType` 逐格相同 —— `Slot Region to Track 10`、`SMD Pad to Track 7`、
`Connection Error | SMD Pad 6`、`Track to Track 4`、`Hole to Hole 3`、
`Connection Error | Track 2`、`SMD Pad to Via 1`。

两次运行的断连数分别是 6 和 20（另一次同设计运行是 181），DRC 直方图一格没变。
**所以这 33 个叶子不是布线质量的函数**，它是布局与几何决定的。这个结论直接改变了主攻方向：
再调布线参数不会动它。

**已修。** `MAX_ROUTE_ITERS` 回到 4（只给一次强轮）；四道预算闸
（`left() < 240000` / `capRaw < capNeed` / `tracksAddedThisIter === 0` / `stillUnconnected === 0`）
全部保留。另加 `routeRegressed` 一条日志：强轮把断连推高时单列，带倍率。
此前要人把若干条 `routeIter` 摆在一起心算才看得出拐点，而这个上限该写几完全取决于拐点在哪。

**顺带承认一件事。** 这条结论的一半证据（4 轮那次的 `byType`）**已经在磁盘上没了** ——
原因见第 25 条。本文引用它时只能写「2026-11-26T16:50 现场读数」，不能指向某个可复查的文件。

### 23. `patchDrc` 两轮两败

**实测。** 两次运行，`patchVerify` 都是「改完更差」：

| 运行 | before | after | 处置 |
|---|---|---|---|
| 162010 | 62 | 84 | 撤回（`deleted 12 / total 12`） |
| 163653 attempt 1 | 33 | 56 | 撤回（`deleted 10 / restored 5 / viaRestored 1`） |

`patchReverted` 的 `why` 字段自己写着「这一轮把板子改断了（Connection Error 变多）—— 断路比间距违规严重，整轮撤回」，
`patchTotal` 两次都是 0。也就是说这个阶段花掉 19.7 s，**产出是负的**，而它自己知道，也有能力撤回。

**这一条的性质。** 它不是"补丁写得不好"，是"补丁这个动作在这块板上不成立"：
板子已经紧到没有挪动空间，任何局部挪动都会撞出新断路。所以它必须**先证明能改善再落地**，
而不是"先改再验、验不好再回滚"—— 回滚把 19.7 s 和一次重铺铜的扰动都留在了板上。

### 24. `doc-refs` 只判「引用的那一行非空」

**实测。** 我在 `run-all.ps1` 里插了 70 行（`body` 全部下移），`doc-refs` 照样
`DOCREFS=PASS 发布文档 58 处引用有效`。因为它只检查被引用行**不是空行**。
而同一轮里 `scripts/pipeline3.js` 的插入把 `docs/FAILURES.md` 引用的 `:2139`
顶成了一行空白，它才终于变红。

**后果（实测的三个例子）。** 改前正文说 `L833` 是
`eda.pcb_PrimitiveRegion.create(12, spoly, [5, 7], ...)` —— 实测在 **L1085**；
说 `L875` 是 `if (slotKeepout.found === 0)` —— 实测 **L1127**；
说 `L2456` 是 `log('slotHoleUsed')` —— 实测 **L2897**。
三处都指到了别的代码，而闸门全绿。

**为什么这比"红"更糟。** 一个红的闸门会被人修；一个只在恰好落到空行时才红的闸门，
会让所有引用悄悄烂掉，而每个读文档的人都以为它被校验过。

**已改。** 第 9 条的位置列从行号改成**事件名/函数名**
（`slotKeepout` / `slotPadGeometry` / `ensureGeoIdx` / `slotHoleUsed` / `noSideIsViaOrTrack`），
正文行号按当前文件重新核对。这也正是 AGENTS.md 说的「闸门只锚在稳定子串上」。

**还没做的。** 闸门本身没变强。真正的修法是让 `doc-refs` 支持
`file:line#<必须出现的子串>` 形式，两者同时成立才算引用有效。这条留给后面。

### 25. 遥测改名只在成功路径上，失败那一轮的证据被下一轮覆盖

**现象。** `out/ESP32S3_Wireless_Mic_V3-20261126-163653/` 里只有
`_run.json` / `_log.json`，**没有** `_run-1-smart-fit.json` 之类的分轮副本。
而 `run-all.ps1` 的改名块本该把每一轮的遥测落成 `_run-<idx>-<tag>.json`。

**根因。** 改名块在 `ConvertFrom-Json` **成功之后**的路径上。第 21 条那个缺陷让第一轮
解析失败并 `continue`，于是改名没执行；第二轮把同名 `_run.json` / `_log.json` 直接覆盖。
`New-Item -Force` + 同名写入，不报错、不提示，**上一轮的测量结果就此消失**。

**后果（就是我这次踩到的）。** 第 22 条要比较"4 轮"和"6 轮"的 `byType`，
而 4 轮那份已经不存在了；第 21 条要引用那次 781.5 s 构建的 `pathNeeded` 清单，
也只能靠现场读数。**一次失败会连带销毁它自己的证据**，这正是最难复盘的那种组合。

**该怎么修。** 改名（以及任何"留存本轮遥测"的动作）放进 `finally`，
而不是放在成功分支里。名字里已经带了轮次和 tag，所以同名覆盖本来就不该发生。


## 七、2026-11-26 傍晚新测出来的两条（重试阶梯与几何索引）

### 26. 器件坐标被钉死时，扩板重试是可证明的 no-op

**现象。** `run-all.ps1` 的重试阶梯第二级是 `expand-1.25x`：把板框从 `W×H` 放大到
`W×1.25 × H×1.25`，期望「地方大了，布线和间距都会好转」。在 `mic-esp32s3-v3` 上，
**放大 56% 面积换来的 DRC 直方图与上一级逐位相同**：

| 尝试 | 板框 | 面积（mil²） | DRC 叶子 | 直方图 |
|---|---|---|---|---|
| `smart-fit` | 1300×3700 | 4 810 000 | **32** | 见下 |
| `expand-1.25x` | 1625×4625 | 7 515 625 | **32** | **逐位相同** |
| `expand-1.25x-retry` | 1625×4625 | 7 515 625 | **32** | **逐位相同** |

三次尝试、两种板宽、面积差 56%、布线轮次不同（`routeIter` 分别是 3 轮 / 3 轮 / 3 轮），
**直方图一个字都没变**。这比「两次相同」强得多：布线器本身不是确定性的
（见 `inbox\2026-11-26-布线不是确定性的.md`），它三次却给出同一份 32 条，
说明这 32 条根本不经过布线器 —— 它们是**固定几何**。

两份直方图（`_log-1-smart-fit.json` 与 `_log-2-expand-1.25x.json` 的 `drcLeaves.byType`）：

```
Track to Track 4 · SMD Pad to Track 7 · SMD Pad to Via 1 · Slot Region to Track 9
Hole to Hole 3 · Connection Error | Track 2 · Connection Error | SMD Pad 6
```

七类、三十二项、一项不差。

**根因。** 这个设计的每一个器件坐标都写在 `_placement` 里（`U1.y = -3316`、`USB1 = (234,-2560,90)` …），
`outlineFit` 走的是 `explicitFixed` 分支，只把**板框**放大，**器件一个都不动**。
而 32 条违规全部由器件的相对几何产生（见下表的四簇），板框变大不改变任何一条。

**这 32 条落在哪里（按违规点最近的器件聚类）。**

| 簇 | 违规点范围 | 条数 | 最近器件 | 特征 |
|---|---|---|---|---|
| A | x 133–187，y −2389…−2730 | 8 | `USB1` | USB-C 壳体长圆孔（4 条 GND 槽，`d=31.496`、`len=59.055/47.244`） |
| B | x 380–399，y −1647…−1710 | 9 | `U5` | 走线与焊盘**全部 `cur=0`** —— 这是真短路，不是「差一点」 |
| C | x 634–650，y −228…−231 | 6 | `U4` | 全部挂在同一个 17×17 mil 对象上（见第 27 条） |
| D | x 328，y −1529 | 1 | `U3` | Hole to Hole，`cur=0` |

**为什么这条重要。** 第 11、16、17、22 条已经分别从「收缩转移」「变体覆盖」「作业自报 state」
「强轮上限」四个角度证明重试阶梯不划算；这一条补上的是**第五个、也是最强的一个角度**：
当布局被固定时，扩大板框在**几何上**不可能改变任何一条违规，所以那 380 秒是纯损耗。
「再试一次会更好」在这里不是经验判断，是**可证伪且已被证伪**的。

**怎么复现。** 同一个 `OutDir` 下比 `_run-1-smart-fit.json` 与 `_run-2-expand-1.25x.json` 的
`gates.drcLeafCount`，再比两份 `_log-*.json` 里 `drcLeaves.byType` 的键与值。

### 27. `ensureGeoIdx` 漏了 pour / poured，`resolveByOwner` 的 pour 分支永远不可达

**现象。** 几何索引一次运行后自报的规模是：

```json
{"pad":159,"line":455,"via":93,"region":1,"polyline":1,"fill":0}
```

而同一轮 `_run.json` 里 `pouredCount = 2`（`pcb_PrimitivePoured.getAllPrimitiveId()` 真返回 2 条）。
**板上有 2 块实铜，几何索引里一块都没有。**

**根因。** `resolveByOwner` 的条件里**已经**写着 `owner === 'pour'`，三元链也**已经**把它
映射到 `eda.pcb_PrimitivePour`。缺的只是 `ensureGeoIdx` 的 `sets` 里从来没有 `pour` 这个集合，
也从来没有 `await load('pour', eda.pcb_PrimitivePour)`。于是「一个写好的分支」配「一个永远为空的集合」，
等于**一行死代码 —— 而它读起来是对的**。这类缺陷比写错难发现得多：代码审查时会略过，
因为那个分支看起来处理过了。

同一个错误假设还造成了第二处死机制：`slotKeepout`（建槽孔禁布区那段）查的是
`pcb_PrimitiveFill.getAllPrimitiveId(12)`，而 **Fill 与 Pour 不是同一个东西** ——
实测 `fillCensus` 在 `L∈{1,2,12,15,16,17}` 上**全部为 0**。
所以那段代码的 `found` 永远等于 0，它报的 `found:0` 从来不是「板上没槽」，
而是「查错了类」。四处真实存在的 GND 长圆槽（`holeTypes: {ROUND: 8, SLOT: 4}`）
是在**后面那段按焊盘普查**的代码里才被找到的。

**后果。** 32 条 DRC 叶子里有 6 条（上表 C 簇）挂在同一个 17×17 mil 的对象上：
`bbox [642,-240,658,-223]`、中心 `(650,-231)`，`parentOwners` 恒为 `[]`。
它既不是 pad、不是 line、不是 via、不是 region、不是 polyline、也不是 fill，
于是走「无主」的合成盒分支，用 100×99 的**假盒子**去算绕行位置 ——
而它的真实形状既不是那个盒子、也不是 17×17。绕行位置自然不对，那 6 条也就绕着它转圈。

**代码位置。** `scripts/pipeline3.js` 的 `ensureGeoIdx`（`sets` 与 `load` 这两处）
与 `resolveByOwner`（条件与三元链）。

**怎么复现。** `_log-1-smart-fit.json` 里 `slotGeoCmp[].idxSizes` 没有 `pour` 键；
同文件 `pouredCount` 为 2。

**该怎么修。** 索引里同时放进 `pour` 与 `poured`，并把 `poured` 也接进 `resolveByOwner`
的三元链 —— 只补 `pour` 会留下另一半。补完之后 `parentOwners` 才能区分
「不在任何索引里」和「在索引里但取不到几何」这两种完全不同的情况。
## 八、2026-11-26 深夜新测出来的一条（EP 地孔的尺寸闸门）

### 30. `preVia` 的「被包围 GND 焊盘」判据不问焊盘尺寸，在 0.5mm 间距引脚上打了 19.7 mil 的孔

**现象。** 一次完整构建（`out/ESP32S3_Wireless_Mic_V5-20261126-203952`，`_run.json.elapsedMs=613416`，
测于 2026-11-26T20:50:22+08:00）的 DRC 报了 4 条 `Clearance Error | SMD Pad to Via`，`cur` 全是 **0**：

| 坐标（mil） | 报的类型 | cur | need |
|---|---|---|---|
| (625, −2041) | SMD Pad to Via | **0** | 6 |
| (591, −2095) | SMD Pad to Via | **0** | 6 |
| (729, −1744) | SMD Pad to Via | **0** | 6 |
| (729, −1676) | SMD Pad to Via | **0** | 6 |

`cur=0` 不是「间距差一点」，是**两块铜直接相接**。同一次运行的日志里 `epViaAt` 一共 9 条，
其中 4 条的焊盘坐标与上面这 4 条**逐点对上**，而它们的 `near`（到最近非 GND 焊盘的距离）全部落在
**19.4~25.6 mil**。

**根因。** 判据是这一行：

```js
if ((hasUp && hasDown) || (hasLeft && hasRight)) enclosed.push(g);
```

它只回答「上下（或左右）十五 mil 之外有没有别的焊盘」，**完全不问焊盘自己有多大**。
U3 是 MAX98357A、0.5mm 间距，相邻盘心正好 **19.7 mil**，所以那一排的**中间引脚天然左右都有邻居**，
一律被判成「被本体包围的 EP 焊盘」。而被判中的那些焊盘，实测包围盒只有 **10×24 / 24×10 mil**
（`getPrimitivesBBox` 逐盘读数）——比要打的孔外径 **19.7 mil 还窄**。
孔比焊盘宽，必然压到相邻引脚的铜。

**换句判断。** 这不是「间距余量不够」，是「**孔画在了装不下它的焊盘上**」。
0.3mm 的孔配 0.5mm 的间距，在任何工艺下都不成立；问题不在布线，在打孔前没量尺寸。

**该怎么修（已落地）。** 打孔前先用 `getPrimitivesBBox` 实测焊盘，要求两个方向都
装得下「孔外径 + 两侧各一份间距」：

```
EP_VIA_NEED = EP_VIA_D(19.7) + 2 * EP_VIA_CLEAR(6) = 31.7 mil
```

（6 mil 不是拍的：取自本板 DRC 实测的 `SMD Pad to Via need=6`。）

装不下就**不打**，读不到包围盒也**不打**（盲打正是这次短路的成因），两种都留一条 `epViaSkip` 账，
`why` 分别是 `padTooSmall` / `noBBox`。同时把 `epVias` 的读数改成带分母：

```json
{"count": <真建出来的孔数>, "candidates": <判据挑中的数量>, "skipped": <跳过数>,
 "skipBy": {"padTooSmall": n, "noBBox": m}, "note": "candidates = count + skipped"}
```

`count` 的语义与改前保持一致（仍是「真的建出来的孔数」），新增的三个字段把分母补上 ——
否则「0 个地孔」读不出是「没有候选」还是「候选全被闸门拦了」。

**闸门。** `test/epvia-size-gate.mjs`，30 条断言 / 6 场景，抽的是文件里**真实落地的那段代码**
加桩依赖跑：拦小盘 · 拦无盒 · **放行大盘（positive control）** · 边界方向（31.7 放行 / 31.69 拦）·
混合记账 · 空集零代价。第三、四条是必需的：只有「拦」的断言时，一个**永远返回 false** 的闸门
也能全绿，那等于把短路换成「GND 一个地孔都没有」——同样是缺陷，只是更难发现。

**双向证明（已做）。** 四个方向各自注入破坏，全部变红，逐字节还原后复绿：

| 变异 | 破坏内容 | 结果 |
|---|---|---|
| M1 | 拿掉尺寸闸门（退回盲打孔） | exit 1，**12 条**断言失败（`[small]` 6 条 + `[nobbox]` 6 条） |
| M2 | 闸门永远拦住（连 60×60 大盘也不打） | exit 1，**11 条**失败（`[big]` / `[edge]` / `[mixed]`） |
| M3 | 分母造假（`skipped` 恒 0） | exit 1，**5 条**失败（全是分母闭合断言） |
| M4 | 边界写反（`<=` 代替 `<`） | exit 1，**1 条**失败（`[edge] 31.7 恰好放行`） |

四轮还原后 `sha256_12` 均为 `E433D662DA70`，403 B 级差 0。

**为什么这条值得单独写。** 它和这个文件里大多数条目的方向相反：那些是「流水线报了个好看的数，
其实没测」，这条是「流水线在没人看的时候**主动造了一个缺陷**」。
地孔自动补全是纯增益动作，没人会去核对它，而它的失败形态是短路而不是断路 ——
不报错、DRC 也只是若干条 `Clearance`，很容易被当成「间距余量」放过去。

**顺带记一个否定结果。** 同一次运行还有一处 3V3↔GND 真短路 `(479, −304)`，
`clearNet` 里 `sameNet:false / cur:0`，与这条**无关**（那是布线器画的走线，不是地孔）。
**后续（同日 21:09，run `-210140`）：这一条叶子消失了** —— `Track to Track` 从 6 条降到 0 条。
但那一轮的布线轨迹也变了（`routeIter` 末轮 `tracksAdded 226` / `stillUnconnected 0`，
上一次是 `13` / `6`），所以**不能归因给地孔闸门**（它只拦地孔，与走线无关）。
更要紧的是同一个「GND 出走走廊」机制换了受害者，见第 31 条的正文与
`out/_probe/EPVIA-SHORT-AND-SIZEGATE.md` 的 §二·附。

## 九、2026-11-26 21:1x 又一条（旁路电容被放进错的功能带，而判据结构性地看不到它）

这一条不是从日志里读出来的，是从**用户的一句质疑**里读出来的：用户看了板子说
「你只是选择了一块板子，然后在上面铺满元器件……并没有合规的去摆放」。
质疑没法直接当结论，但它指向了一个可计算的问题，于是去量每个电容到它服务的 IC 的距离。

### 31. `decoupling_near_ic` 把「单 IC 网」整桶排除，于是一颗必须在乎距离的旁路电容被漏判了 332 mil

**现象。** `designs/mic-esp32s3-v5.json` 里 U5 是 MPU-6050（LCSC `C2912107`，
实测包围盒 189×205 mil，中心 `(650, −1720)` ⇒ `x∈[555.5, 744.5]`、`y∈[−1822.5, −1617.5]`）。
它有两颗必须贴住引脚的旁路电容，实测边缘间隙：

| 位号 | 值 | 网 | 原位置 | 原间隙 | 修后位置 | 修后间隙 |
|---|---|---|---|---|---|---|
| C6 | 100nF | `IMU_REGOUT` | `(890, −2040)` | **204 mil** | `(830, −1600)` | **26 mil** |
| C7 | 2.2nF | `IMU_CPOUT` | `(1080, −2040)` | **332 mil（8.43 mm）** | `(420, −1720)` | **76 mil** |

332 mil = 8.43 mm。一颗 2.2nF 的电荷泵旁路电容配 8.43 mm 走线，它自身的串联电感在那个频点上
早已不是低阻抗 —— **这颗电容等于没装**。这不是「摆得不优雅」，是功能不成立。

**根因（两处，各自独立）。**

其一在 `scripts/relayout.mjs` 的 `BANDS`：AMP 带（功放 `MAX98357A` = U3）原先这样写

```js
{ des: 'C6', x: 890,  y: -2040 },  // 电源去耦
{ des: 'C7', x: 1080, y: -2040 },  // CPOUT 2.2nF
```

**MAX98357A 没有 CPOUT 引脚**，CPOUT 是 MPU-6050 的第 20 脚。那颗 2.2nF 被当成功放的元件
放进了功放带。同时 C6 的注释写「电源去耦」，而 C6 的网是 `IMU_REGOUT` —— 内部稳压器输出，
不是功放的电源。两颗错在同一件事上：**看位号前缀 `C` 就当成「去耦」，没看它连在哪个网上。**

其二在 `scripts/audit-placement.mjs` 的 `decoupling_near_ic`，它有这一行：

```js
if (ics.length < 2) { excluded.oneIc.push(`${net}(${ics.length})`); continue; }
```

理由写在同段的注释里：「单 IC 网不是配电轨 —— EN 是 RC 延时，放远 349 mil 也无所谓」。
那个理由本身对，但**这个排除一次性把两类网塞进了同一个桶**：确实不敏感的
（`EN` / `BOOT` 的 RC 延时、`SPK_P` / `SPK_N` 功率输出、`CC1` / `CC2` 连接器下拉），
和**必须在乎距离的**（`IMU_CPOUT` / `IMU_REGOUT`，MPU-6050 手册要求贴着引脚）。
一个字段承载了两种含义，于是那两颗电容以「跳过 16 个单 IC 网[…IMU_REGOUT(1),IMU_CPOUT(1)…]」
的形式被如实列出，然后没有任何判据看过它们的距离。

**这条判据的分母也比读者以为的小。** 它判的是 3V3 这一条连到 5 个 IC 的配电轨，
输出里写着「分母=1 条电源轨[3V3(5 个 IC / 6 个电容)]」—— 而板上有 10 个电容。
「11/11 通过」里的 11 是**判据条数**，不是器件数。

**换句判断。** 这是「一个字段只承载了它该承载的含义的一部分」的又一例：
`excluded.oneIc` 这个桶名说的是「只有 1 个 IC 的网」，但用它的代码实际假设的是
「只有 1 个 IC 的网**都不在乎距离**」。前者是结构，后者是物理，两者不等。

**该怎么修（已落地，三处各改各的职责）。**

1. 新增判据 `bypass_cap_distance`（`scripts/audit-placement.mjs`，`kind: 'PCB'`）。
   角色表按网名后缀识别，阈值是**设计限值**而不是从本板实测反推出来的数：
   `CPOUT$` 取 100 mil、`REGOUT$` 取 150 mil，来源都写在 `basis` 与每条 miss 文案里
   （MPU-6050 手册：CPOUT(pin 20) 外接 2.2nF，走线尽可能短）。不属于任何角色的单 IC
   带电容网**逐条列出「未判」**，不算通过。已知边界写在同一处：角色靠网名后缀识别，
   新设计若把 CPOUT 叫成别的名字，它会出现在「未判」名单里，而不是变成通过。
2. 改布局器 `scripts/relayout.mjs`：C6/C7 移进 IMU 带，AMP 带只剩 U3，并改正两处错误注释
   （附「曾经错在哪」的说明，让下一个人不再犯同一个归因错误）。
3. 改设计 `designs/mic-esp32s3-v5.json`：`_placement` 只动 C6/C7 两个键
   （`C035633E53B7` → `176C73B9E449`，12284 → 12283 B），其余 26 个坐标逐字未动，
   补丁脚本自带 `placement 变动键 == ['C6','C7']` 的断言。
   **没有重跑 relayout 整板**：本板已经验证过的几何（当时的 29 个 DRC 叶子、布线轨迹）
   会跟着整板变化，那会让「修一处」变成「换一块板」。

**闸门。** `test/placement-rules.mjs` 从 16 项变成 **17 项**（14 条 CASES + 3 个独立证明块），
末尾加了一条 `n === CASES.length + blocks.length` 的不变式 —— 因为汇总行原先只报 `CASES.length`，
新加的证明块不会被写进输出，那是一次**静默漏报**。新块 `bypass_cap_distance` 的断言分五层：

1. v5 基线必须绿，且 `分母=2 组` 与 `未判 2 个单 IC 带电容网` 必须**都出现在输出里**；
2. 把 C7 搬回它真实待过的 `(1080, −2040)` ⇒ 必须红，红的原因里必须出现 `IMU_CPOUT`，
   且不允许附带改变别的判据（串味检查）；
3. **单独**把 C6 搬回 `(890, −2040)` ⇒ 必须红，原因里必须是 `IMU_REGOUT`，
   且判红时分母仍须是 2 —— 否则它只判了被改坏的那一颗；
4. 阴性对照：C7 推 5 mil（76 → 81）⇒ 必须维持绿；
5. **边界正控**：C7 放到 x=396 ⇒ 间隙**恰好** 100 mil ⇒ 必须**放行**；x=395 ⇒ 101 mil ⇒ 必须拦。
   这一对是唯一能区分 `>` 与 `>=` 的证据，没有它，把判据写成 `>=` 全绿通过。

四个方向的破坏证明（每轮逐字节还原旧版并核对 sha）：

| 方向 | 破坏方式 | 结果 | 抓到的断言 |
|---|---|---|---|
| M1 | `if (false && dd > tol)` 判据永远放行 | exit 1 | 3 条（C7 搬回、C6 搬回、边界 101 mil） |
| M2 | `if (true \|\| dd > tol)` 判据永远拦 | exit 1 | 4 条（含 v5 基线、阴性对照、边界 100 mil） |
| M3 | `if (dd >= tol)` 边界写反 | exit 1 | 1 条（恰好 100 mil 必须放行） |
| M4 | 拿掉 `notJudged.push` 不登记未判网 | exit 1 | 1 条（未判名单必须在输出里） |

还原后 `sha256_12=85394A2F0588`，复绿 `PLACEMENT-RULES=PASS 17/17`。

**为什么这条值得单独写。** 它的发现路径是「用户说不好看 → 把『不好看』翻译成一个可算的量
→ 那个量翻出一条判据的结构假设」。这个文件里其他 30 条几乎都是从日志、代码或语料里读出来的，
只有这一条是先从**人的判断**出发。而它落到的缺陷类型，恰好是这个项目反复踩的那一类：
不是「算错了」，是「判据问的问题比它以为的窄」。

**顺带记一个仍然开着的。** 同一块板重跑后的 5 条 DRC 里，3 条聚在 U4（MEMS 麦克风）身上：
GND 走线擦过 U4 的 3V3 焊盘（`cur=1 / need=6`），另有两条压在麦克风开孔槽上（其中一条 `cur=0`）。
`clearNet` 实测 `sameNet:false`，是异网。机制假设是 C9（离 U4 只有 20 mil）堵住了 U4 底部
GND 引脚向下的出走走廊。**这一条尚未验证，不许当结论** —— 验证方式见
`out/_probe/BYPASS-CAP-MISPLACEMENT.md` 第七节。


## 十、2026-11-26 21:4x 又一条（麦克风的声孔被铜压住，而且没有被钻出来）

这一条是从**一个量具读不到自己输入**的地方挖出来的，不是从缺陷列表里顺着找的。
起点是个长期可疑的读数：`slotKeepout` 每晚都报 `found: 0`（板上明明有 4 个槽）。
查下去发现它查的是 `pcb_PrimitiveFill`，而板上的面是 `pour`（`fill:0 pour:2 poured:2`）——
量具看错了对象（第 27 条同类）。但顺着它看见了另一件事。

### 32. 声孔：铜压在上面，且该位置没有任何钻孔（成立的一半已证实，另一半依赖无法核实的端口朝向）

**先说结论的形状。** 这条记成**部分真**，因为它由两个可以分开检验的命题组成，而它们
的成立程度完全不同：

| 命题 | 状态 | 证据 |
|---|---|---|
| ① 有走线压在 U4 封装自带的开口上 | **已证实** | `clearDiag` 实测 `cur=0` / `need=11.811`（不是「靠得近」，是**重叠**） |
| ② 该位置没有任何孔 | **已证实** | 三份 DRL 全解析：NPTH 仅 2 个 0.6 mm，在 `(3.874,−8.488)`／`(3.874,−2.688)` mm，属 TYPE-C 定位柱 |
| ③ 因此这只麦克风收不到声音 | **未证实** | 取决于 DMM-4026-B 是底进音还是顶进音；该料号**无 datasheet** |

**现象。** `slotGeoCmp` 每轮都在报同一个对象，而它**不是**那 4 个 USB-C 壳体槽
（那 4 个在 `x∈[133,297] y∈{−50,−390}`）。这个对象在 `(650, −251)`
—— 在 U4（MEMS 硅麦 `DMM-4026-B-I2S-R`，`C2875567`）的封装正中间：

```
slotGeoCmp {"objId":"4b3d7a2eb8b2cf61e37","parentId":"4b3d7a2eb8b2cf61",
            "obBBox":[642,-260,658,-243],"obWH":[17,17],"obCenter":[650,-251],
            "violInFabricatedBox":true,"violInRealHole":false,"slotsTotal":4}
```

17×17 mil = 0.43×0.43 mm，落在 U4 占位 `x∈[578.5,721.5] y∈[−283.5,−116.5]` 内，
距封装中心偏下 51 mil。**它不是焊盘**：全板 `holeTypes` 只有 `ROUND 8 + SLOT 4`，
4 个 SLOT 都在 TYPE-C 那侧，`padTotal 163` 里没有它。`pipeline3.js` 早先的注释
（见 `out\_probe\MIC-ACOUSTIC-PORT-COVERED.md` 引原文）已经把它叫「声孔区域」。

U4 底边两个 GND 焊盘在 `(623.4, −250.6)` 与 `(677.6, −250.6)`，
x 跨度 618–628 与 673–683 —— 正好把它夹在中间。这是底进音麦克风把声孔开在
两颗地焊盘之间的典型封装。

**为什么四条检查都没抓到。**

| 检查 | 为什么看不见 |
|---|---|
| `slotKeepout` | 查 `pcb_PrimitiveFill`，板上是 `pour`；且它审的是焊盘孔 |
| `slotPadGeometry` | 只读 `EPCB_PrimitivePadHoleType.SLOT` 的焊盘孔 ⇒ 只看到 TYPE-C 那 4 个 |
| `geoIdPrefix` | 日志原文：`{"drcId":"4b3d7a2eb8b2cf61e37","hits":[],"used":null,"note":"前 16 位也不在图元索引里 → 仍走 universalGeo 的 bbox 兜底"}` |
| `fabcheck` | 判据集合里没有「封装内开口到铜」这一档。它判 PASS 是**这一档没查**，不是查过放行 |

前三条是同一个根：**图元索引不覆盖封装内部的非焊盘对象**。

**修法（两件，都已落地）。**

其一，把禁布区做成**声明式**的，因为「读不出来」的东西只能「写下来」。
新增设计字段 `_copperVoids: [{x0,y0,x1,y1,inflateMil,owner,why}]`，
流水线按与天线净空**完全相同**的机制落地
（`pcb_PrimitiveRegion(layer=12 MULTI, ruleType=[5,6,7])`，故意不含 2=禁元件，
否则器件本体与自己的净空区冲突，造出一条永远为真的违规）。它带三条记账：
`declared` 与 `built` 分开数、盒子必须落在自称的 `owner` 占位内、盒子里压着焊盘就报错
（`NO_WIRES` 会把那些焊盘的出线全封死，比原来那条违规严重得多）。

`inflateMil` 取 12（`need=11.811` 向上取整）：让铜离**真实开口边** ≥12 mil，
而不是让铜刚好不碰禁布区 —— 后者会把一个工艺净距问题伪装成合规。
实测量过：`inflateMil=12` 后盒子 `[630,−272]-[670,−231]` 里**焊盘 0 个**
（两个 GND 焊盘的 x 范围在盒外），所以不会封死它们的出线。

其二，`scripts/audit-placement.mjs` 新增第 13 条判据 `acoustic_port_clear`。
它审的是**别的东西**：别的器件的**封装体**有没有盖住开口
（器件盖住开口和铺铜盖住开口同样致命，而 EDA 的通用间距检查结构性查不到这一档）。
实测分母：`1 个声明开口 / 27 次「开口 × 器件占位」求交`。

**这条判据被证明会红也会绿。** 它接在 `npm test` 的第 6 关
`test/acoustic-voids-gate.mjs`（34 条断言 / 7 场景），每个场景都断言 verdict、
退出码、以及**报出的原因对不对得上**（只断言"变红了"不够 —— 别的判据一起红
也能让它看起来生效）：

| 场景 | verdict | 详情 |
|---|---|---|
| 原样 v5（正控） | pass | 1 个封装开口位置自洽、且无器件封装体遮挡 |
| 把 R4 挪到开口上 | fail | `R4 的封装体侵入 U4 的开口 1640 mil²` |
| `y0/y1` 写反 | fail | `y 方向倒置或退化：y0=-243 ≥ y1=-260` |
| `owner` 写成 `U99` | fail | `但 _placement 里没有这个位号` |
| x 方向挪到 900..916 | fail | `不在 U4 的占位 [579,-283]-[722,-116] 内` |
| 删掉 `why` | fail | `没有出处就没有复核依据` |
| 删掉整个 `_copperVoids` | **unknown** | `已知盲区，不计入通过`（exit 2，不是 0） |

最后一行是关键：**「没声明」不许读成「通过」**。它落在 `unknown` ⇒ 整条审计退 2。

**闸门自己也被证明会红**（这是"测试不能失败就不是测试"那一条的落实）。
两类破坏各做一次，每次从字节级备份还原并核对 `sha256_12`：

| 破坏方式 | 结果 |
|---|---|
| 把新判据里 `if (a > 0)` 短路成 `if (false && a > 0)` | **红 5 条**，exit 1（器件遮挡那一组全红） |
| 把「没声明」的 `why` 改成 `ok: true`（即把"没能测量"读成"通过"） | **红 2 条**，exit 1（verdict 变 pass、exit 变 0） |

还原后逐字节相同、重新变绿（exit 0 / 0 条 FAIL）。第二类只红 2 条而不是 4 条，
因为另外 2 条断言查的是详情文本里的 `不计入通过` / `已知盲区` 子串，而这次破坏
没有改这两句 —— 真正决定判决的 verdict 与退出码都红了。

**我自己在这一条上翻过一次车，记下来。** 第一版补丁的锚点以 `} catch (e) {` 开头，
于是整块代码被插到了天线净空那个 `try` **内部**，`let copperVoids` 落在 try 块作用域里，
最后那个 `return { ... }` 处拿不到 ⇒ 运行时必然 `ReferenceError`。
`scripts/staticcheck.js` 在**构建启动 4 秒后**就把它拦下来了，原话：
`return 对象引用了不可见的标识符: copperVoids（运行时必然 ReferenceError）`，
并且明确拒绝回退 `.lastgood`（「回退只会拿一份你不知道内容的旧代码跑一整轮，
把缺陷掩盖成一次运行失败」）。这一关省掉的正是它注释里记的那类事故（合计白跑 1091s）。
移位后字节数与行数都不变、块之后的内容逐字节相同 ⇒ 后续行号不变，之前做的重锚依然有效。

**没修的那一半，不许读成已修。** 钻孔文件在该位置没有孔，而设计 JSON 原本**根本没有任何字段**
能表达「这里需要一个声学开口」。`_copperVoids` 只解决铜，不解决孔。要不要开孔取决于
DMM-4026-B 是底进音还是顶进音 —— 而这个朝向**无法从第一方资料核实**：
该料号在立创库无 datasheet 字段，流水线自己在 `runErrors.warnList` 里就为它报了
`low-trust part C2875567 for U4 (社区上传件，无原厂/datasheet，下单前建议人工复核)`。
设计文件的 `_knownAssumption` 也已经为同一个料号的 LR/CONFIG 极性留了同性质的免责声明。
所以本条停在「可能哑」，投产前必须按实物 datasheet 复核，或换一个有 datasheet 的料号。

**能自己重跑。**

```powershell
py -X utf8 -c "import json,io;L=json.load(io.open(r'out\ESP32S3_Wireless_Mic_V5-20261126-211421\_log.json',encoding='utf-8'))['entries'];print([e['v'] for e in L if e['s']=='slotGeoCmp'][0])"
#   期望 obBBox [642,-260,658,-243] / obCenter [650,-251]

py -X utf8 -c "import json,io;L=json.load(io.open(r'out\ESP32S3_Wireless_Mic_V5-20261126-211421\_log.json',encoding='utf-8'))['entries'];print([e['v'] for e in L if e['s']=='clearDiag' and e['v'].get('t2')=='Slot Region'])"
#   期望两条，第一条 cur=0 need=11.811

node scripts\audit-placement.mjs designs\mic-esp32s3-v5.json
#   期望 acoustic_port_clear 通过，分母=1 个声明开口 / 27 次求交
```

## 十一、2026-12-07 新测出来的三条（原理图网表的「可复现性」）

> 这一节的问题都在**原理图 → 网表**这一环，共同点是：**「绿」不等于「对」**。
> 样本固定为 `designs/d14b-stepper-closed-loop.json`（58 器件 / 210 连接 / 56 网，A2），
> 数字的维护位置在 [MEASUREMENTS](MEASUREMENTS.md) 的「原理图」一节，本节只写根因。

### 33. `wireOk` 算了、记了，但从未据此处置 —— 引出线失败后标志悬空，引脚净空且全程静默

**现象。** 同一份代码、几何逐字节相同（`wires=19 / flags=172 / pts=46 / netLabelFailed=27`），
连跑四次，三次 `mismatches=0`，一次 `mismatches=2`，而且**失败脚每次都不一样**：
`U4.8/TMCUART` + `R23.1/EXT_EN`（第一档），`R3.2/ENC_A` + `U4.12/ENC_A`（第二档）。

| 轮次 | 退出码 | `mismatches` | 失败脚 | 几何 |
|---|---|---|---|---|
| run31 | 0 | 0 | — | `wires=19 flags=172 pts=46` |
| run32 | 0 | 0 | — | 同上 |
| run34 | 0 | 0 | — | 同上 |
| run33 | 1 | 2 | `U4.8/TMCUART`、`R23.1/EXT_EN` | 同上（逐字节相同） |

三个关键读数：
- 失败脚**全部落在** `netLabelFailed=27` 那份名单里（`addNetLabel` 建不出来、已回落电源符号）；
- 回落日志里 `flagOk=true` —— **标志是建成功的**；
- 该次构建 `runErrors.n = 0` —— **整件事静默发生**，没有任何异常。

**根因。** 标志建成功、但 `pin → (ex,ey)` 那根引出线没建成 ⇒ 标志悬空 ⇒ 该脚净空 ⇒ `got:""`。
而 `wireOk` 变量算出来了、也写进了 `schConnect` 日志，**却从未据此做任何处置** ——
失败被记录却不去补救，等于没有检查（同 [§五](#五这些缺陷的共同形状) 的形态）。

**现状（2026-12-07T20:36:31+08:00 更新：已实现并**被证明**）。**
做法分三层，都在 `netlistCheck` 相位内（实测相位顺序 `netlistCheck` → `pcbImport`，
所以修完 PCB 拿到的就是修好的网表；放到最后修就晚了）：

1. **检测**：`netMismatches` 里 `got === ''` 的脚就是净空脚。只认这一种；
   `got` 是**别的网**（短路）一律不碰 —— 那不是「没接上」而是「接错了」，自动改写会掩盖问题。
2. **修复**：按建标志时记下的 `flagSpecs`（引脚坐标、锚点、朝向、网型、`flagOk`）
   重画同一段引出线 `[pin, (ex,ey)]`；**只有原标志也没建成时才补标志**。
3. **复核**：修完强制 `sch_Drc.check` 重建连通性 + 重读网表，`before → after` 写进
   `netlistRepairRecheck`。修不好就保持红，不掩盖。

**证明方式（这次不靠「等它自然变红」）。** 该缺陷是随机的（四次构建 0/0/0/2），
等自然复现可能等不到。所以加了一个**默认关闭**的自检钩子：设计 JSON 写
`"_repairSelfTest": "U4#8"` ⇒ 该脚**刻意不画引出线**，确定性复现「标志在、线不在」。
夹具：`designs/_d14b-repair-selftest.json`（与真实设计逐字段相同，只多这一个键）。\n跑法见 [REPRODUCE §7](REPRODUCE.md) 的「怎么验证「净空引脚自动修复」真的会触发」。

| 轮次 | 注入 | 净空脚（修前） | `netlistRepair` | 修后 | 结果 |
|---|---|---|---|---|---|
| 201657 | `U4#8` | **3** = `U3.6/ENC_A`、`U4.8/TMCUART`、`U4.19/ENC_OUT` | `rewired:3 reflagged:3` | **0** | exit 0 |
| 202805 | `U4#8` | **2** = `U4.8/TMCUART`、`U4.19/ENC_OUT` | `rewired:2 reflagged:0 reflaggedSkipped:2` | **0** | exit 0 |

两轮都值得看的地方：**每次都有注入之外的自然净空脚**（`ENC_A`/`ENC_OUT`），
也就是说这两轮**不修就都是红的** —— 修复环节不是空转，是真的把红转绿了。

第一版修复有副作用并被量出来：无条件补标志会在同一锚点留重复标签
（201657 比正常轮 +1 span / +1 压字对）。所以第二版记下 `flagOk`、只在原标志失败时才补，
202805 实测 `reflagged=0 / reflaggedSkipped=2`，且「同串同框」重复标签 **0 组**。

**仍未覆盖（如实标明）**：这个机制只治 `got:""`（净空）。`got=` 别的网（短路）**不修** ——
那是「接错了」，自动改写会掩盖问题。

**但 2026-12-07T22:20 的全语料核对把短路的来源查清了**（分母 = 66 个 d14b 产物目录）：
基线配置（`wires=19 / flags=172 / pts=46`）下**从未观测到短路**，三次短路全部出现在
**我自己改几何的实验构建**里（`schBlockCol` 标记 / 自适应档差）。详见 #34 的对照表。
所以「基线下的红」目前只有一个已观测到的成因 —— 净空脚 —— 而它现在会被自动修复并复核。

因此现在的状态是：**基线下「绿」已可复现（29 个含贴合对的构建全绿），
但这是「本语料内未观测到其它成因」的结论，不是「证明不存在其它成因」。**

**复核。**
```powershell
py -X utf8 -c "import json,io;L=json.load(io.open(r'out\<run>\_log.json',encoding='utf-8'))['entries'];print('stubWireFailed',[e['v'] for e in L if e['s']=='stubWireFailed']);print('netlist',[e['v'] for e in L if e['s']=='netlistFinal'])"
```

### 34. 两个标签边界只差 0.4pt —— **只是观感问题，消除它的钥匙在 #35 里**（2026-12-07T22:20 推翻自己的「电气风险」判断；2026-12-08T00:10 找到成因）

**现象。** `TMC_TX` 与 `TMCUART` 是**两根不同的网**，标签右/左边界分别 `x=917.6` 与 `x=918.0`，
中心同一行 `y=653.2` —— 只差 **0.4pt**。图上这两个标签挤成 `TMCUARTTMC_TX`，读不出来。

**⚠️ 我此前把这件事写成「潜在电气风险 / 网表绿红随机的来源」，那是错的。**
2026-12-07T22:20 把 `out/` 里全部 66 个 d14b 产物逐个量了一遍（分母 = 66 个目录，
其中 30 个留有 `Schematic.pdf` 可量几何；as-of 2026-12-07T22:20+08:00）：

| 事实 | 数字 |
|---|---|
| 有 PDF 的构建 | 30 |
| 其中贴合对存在 | **29** |
| 这 29 个的网表结果 | **全部 `mismatches=0`（绿）** |
| 因贴合对而变红的 | **0** |

也就是说：**基线配置下贴合对一直在，从来没让网表错过。**

**那 3 次短路是哪来的？** 逐个回查 `_log.json` 的实验标记，全部指向我自己改几何的实验：

| 产物 | 短路 | `schWiring` | 实验标记 | 结论 |
|---|---|---|---|---|
| `…-104340` | `TMC_TX got TMCUART` ×2 | `wires=22 flags=166` | **`schBlockCol`** | 改块列实验 |
| `…-121309` | `TMC_TX got TMCUART` ×2 | `wires=22 flags=166` | **`schBlockCol`** | 同上（重试档） |
| `…-131135` | `SW_BUCK got GND` ×3 | `wires=19 flags=172` | 无（自适应档差） | 档差实验 |

基线是 `wires=19 / flags=172 / pts=46`。三次短路全部出现在**偏离基线**的构建里。
所以短路是**改几何**造成的，不是「两个标签文字贴在一起」造成的 —— 后者从未被证伪过，
但**也从未被证实会造成任何电气后果**。把「文字贴合」当成短路来源，是我从一次实验构建的
现象反向推断出来的，属于过度解读。

**它现在的准确定位：纯观感缺陷。** 不阻塞下单、不威胁网表正确性，所以按目标优先级排在
「可复现地绿」之后。（下面关于「怎么读回标签几何」的技术结论仍然有效，是将来真要修观感时的前提。）

**证据（几何部分仍成立）。** 三十版 `Schematic.pdf` 里这两个网的文字边界框**完全相同**，贴合对恒定存在。

---

**2026-12-08T00:10 更新：这个贴合已经被 #35 的修复顺带消除了，不是我专门去挪的。**

在打开 `_avoidFlags`（见 #35 尝试⑤）之后，两个独立构建里贴合对都是 **0**：

| 构建 | `schematic.pdf` 里 TMC_TX / TMCUART 实例数 | 贴合对 |
|---|---|---|
| `…-220554`（基线） | 2 / 6 | **1** |
| `…-224357`（开避让） | 3 / 5 | **0** |
| `…-235232`（产品设计，开避让） | 3 / 5 | **0** |

**原因是几何的**：基线里两个标签都在 `y=653.2` 这一行，所以横向贴住；开避让后
`TMC_TX` 被排到 `y=631.6`，两个文字块在竖直方向直接错开 —— 不是"更努力地躲"，
而是"根本不在同一行了"。

所以这条**不再需要独立的修法**。这也反过来印证了 #35 的结论：那条的根因在布线器避让，
不在标签排版。**一个正确的根因修复会顺带消掉一串表观缺陷。**

**关于「校准文字尺寸模型」那条未完成的工作**：现在知道网络标签就是 `key: "Name"`
的属性，`fontSize` 有真实值 **6.75**（不是我先前说的"读回 null" —— null 是另一批
没有显式设字号的属性）。按 `(value, x, y)` 去重后 d14b 有 315 条网名属性；
`_labelBBoxProbe` 还能直接列出「同行异网、水平距离 ≤40」的候选对（d14b 实测 30 对）。
这套量具留着，将来若要动别的板型的标签排版可以直接用，但**当前产品路径不需要它**。

**试过、都失败。**
- 按网名长度自适应加大标签档差（16→43 单位）：等于把**全部**锚点一起外推，网表 2→**7 处**坏
  （`SW_BUCK` 并入 GND，`U1.2/L1.1/D2.1` 三脚全错）。与 2026-11-30 那次
`U2.10 want=MS2_AD1 got=3V3` 同一失效模式 —— **标签位置属于电气连接，不是排版参数**。
- 在流水线里估计标签包围盒、只推开相撞的那几个（沿引脚轴外推）：构建绿、压字 76→61，
  **但目标缺陷一点没修** —— 新旧 PDF 边界框完全相同，推送根本没命中它。

**根因（2026-12-07T22:00 用活体 API 探针查清，此前那句「流水线内做不到」是错的，已修正）。**
`sch_SourcePrimitiveAttribute` 确实只暴露 `addNetLabel`（建），**但另一个命名空间有读回**：

| 调用 | 实测返回 |
|---|---|
| `sch_PrimitiveAttribute.getAll()` | **4643** 个属性图元，每个带 `x / y / rotation / fontSize / key / value / alignMode / primitiveId` |
| `sch_PrimitiveAttribute.getAllPrimitiveId()` | 4643 个 id（字符串） |
| `sch_Primitive.getPrimitivesBBox(ids[])` | 返回**并集**包围盒 `{minX,maxX,minY,maxY}`（不是逐个返回；传单个 id 会抛错） |
| `sch_PrimitiveAttribute.delete / modify / get` | 存在（`modify` 为 beta） |

所以「按真实几何判断谁和谁相撞」**在流水线内做得到**，只是不能用 `getPrimitivesBBox`（它只给并集），
要用 `getAll()` 里的 `x/y/rotation`。真正仍然缺的是**文字尺寸模型**（`fontSize` 在网络标签上读回 `null`，
而引脚名是 `9.72222`），需要先校准。

**探针查到的实证（构建 `…-215132`，`_labelBBoxProbe: true`）。** 曾贴合的这对标签，在 API 里是
同一行上的三个属性图元：

```
TMCUART  x=1235  y=780  rot=null          ← 与下面两个只差 15/35 单位
TMCUART  x=1250  y=780  rot=90   align=6
TMC_TX   x=1270  y=780  rot=null
```

即：**两个不同网的标签同排、相隔 20 单位**。这解释了为什么按「锚点 ± 半长」估的包围盒推不开它们
—— 推的是锚点，而真正挨着的是**文字自身**。同一份 PDF 实测该对仍贴合 `dx=0.4pt`（稳定复现）。

**注意一个观测陷阱**：`getAll()` 里 `value` 等于网名的图元有 **441** 个，而真正的网络标签只有 **172** 个
—— 因为**引脚名属性**（`key: "Pin Name"`）的 `value` 也可能是 `GND`/`OB2`/`SPIAD` 这类与网名同形的字符串。
按 `value` 盲目筛选会混入引脚名；必须用 `key` 区分。

**现状。** **仍未修**，但**优先级已降为纯观感**（见本条目开头：29 个含贴合对的基线构建全绿，
短路全部来自我自己的几何实验）。那次「推开相撞标签」的实验已整体回退
（它让 19 个标签外推最多 52 pt，而 `avoidFlags=false` 下让线变长本身有短路风险，见 #35）。

修法的**前置条件已具备**：能读到每个标签的 `x/y/rotation` 与 `primitiveId`，且有 `delete`/`modify`。
剩下的工作量是「校准文字尺寸模型 → 检测同排异网相邻 → 用 delete+重建或 modify 挪开 → 重读网表复核」。
**但注意：即使技术上做到了，也要接受一个不对称的取舍** —— 挪标签有断网风险，
而它换来的是「字不挤」。按本仓库的规矩（电气正确性 > 观感），这件事只有在
`mismatches=0` 且 `fabcheck exit 0` 同时成立时才允许落地。

**探针怎么跑**：设计 JSON 写 `"_labelBBoxProbe": true`，构建后读 `_log.json` 的
`labelBBoxProbe`（API 形状）与 `labelAttrs`（真实标签坐标 + focus）。默认关闭，只读不改图元。
夹具 `designs/_d14b-repair-selftest.json` 已带这个开关。

### 35. `routeWires` 的 `avoidFlags: false`：长绿线的根因（**2026-12-07T22:53 已解决一部分**）

**现象。** 这一版剩下的最大观感缺陷是 19 条绿色导线横贯整页（PDF 实测最长单段 853 pt，
见 [MEASUREMENTS](MEASUREMENTS.md)）。但**凡是动布线的尝试，全都以网表被短路收场**：

| 改法 | 观感 | 电气结果 |
|---|---|---|
| 长网不布线、改挂同名标签对（阈值 800 单位） | 最长段 853→**421 pt**、超半页 8→**0** 条 | **0 → 4 条 `got:""` 断网** |
| 给「最长单段」加惩罚、逼布线绕行 | 最长段几乎不变 | **0 → 15 条断网**（`D2.2/C2.2/C3.2/U2.3` 等，全是 GND） |
| 按实际连线重定「块属哪一列」 | 导线 19→**22** 根 | **`TMC_TX` 被 `TMCUART` 并掉** |

**根因。** `routeWires` 的调用点是 `{ avoidFlags: false }` —— 布线器**不避让网络标签和电源标志**。
所以只要导线变长/变多，它就可能从别的网的标签上穿过去，把两根网并成一根。
`avoidFlags` 曾开着，后因「挡掉 3 条本该连成实线的网（实线率 14/20 → 17/20）」被关掉。

**现状。** **保持关闭**，长导线保留为已知缺陷。要真修，顺序必须是
**先给布线器加标志避让 → 再动块位置或布线策略**；反过来做，每一次都会以网表被短路收场。

**尝试 ⑤（2026-12-07T22:53）：按「先加标志避让」的顺序做 —— 成功了，这是第一次真正的改善。**

前面四条路（改挂标签对 / 长段惩罚 / 按连通性重排 / 挪同列）全部失败，
共同点都是**先动了几何**。而这轮先动了根因：`avoidFlags`。

原来那一行是写死的 `{ avoidFlags: false }`。历史注释说它在 v5/A3/A4 上会**降低**实线率
（14/20 → 17/20 的反方向），所以一直关着 —— 但那些结论**从来没在 d14b/A2 上测过**。
改成读设计开关（不写 `_avoidFlags` ⇒ 仍是 `false`，与改动前逐字节相同），然后在 d14b 上打开：

| 指标 | 基线 `…-220554` | `avoidFlags: true` `…-224357` |
|---|---|---|
| 导线 / 标志 | 19 / 172 | **16 / 178** |
| 超半页段数（布局单位） | 5 | **2** |
| PDF 导线总长 | 12583 pt | **10084 pt（−20%）** |
| PDF 超半页段 | 3 | **1** |
| PDF 最长段 | 853 pt | 853 pt（**未变**） |
| 网表 `mismatches` | 0 | **0** |
| `fabcheck` 退出码 | 0 | **0** |

「默认不开」这条也验了：包含开关但设计未启用时 `schWiring` 与改动前**完全相同**
（`…-220554` 与 `…-223555` 的 wiring 全等）。

**最长段为什么没变。** 剩下那条 853 pt 是 `(187,313)→(1040,313)` 的一条直线，
y=313 处**没有任何标签或标志** —— 它是 2 脚网的「最短路径」，路线上本来就没有东西可避。
这属于布线器的路径偏好问题（它找最短，不找可读），不是避让能解决的范围。**如实记在这里。**

**为什么不设成全局默认。** 只有一个板型（d14b/A2）的正向证据，而历史结论明确说
它在 v5/A3/A4 上相反。设成默认等于用 A3/A4 的实线率换 A2 的观感，而且**没有任何闸门会报警**。
所以：开关默认关，只在 `designs/d14b-stepper-closed-loop.json` 显式开启，
原因写进该设计的 `_avoidFlagsWhy`。

**闸门**：`test/sch-avoidflags-gate.mjs`（9 条断言）钉住「默认关闭 / 只有严格 `=== true` 才开 /
开关真的传进 routeWires / 开启留日志 / 历史结论留在注释里」。已用三个变异证明会红
（改成默认开 6 条红 / 宽松判定 4 条红 / 算了不传 2 条红）。
这道闸门第一版自己被**两行注释**判红（注释里提到 `avoidFlags: false`）——
已改成先剥注释再判，并加一条反向证明。**把注释当代码的闸门只会教人去删注释。**

**留下的量具**：`schWireRuns`（每根线最长单段 / 超半页段数 —— 这个指标此前根本不存在，
是「只量了文字、没量线长」导致拖了几轮才定位的原因）、`schBlockWired`（哪几对块之间有几根要画的线）、
离线预估 `scripts/_sch-blockspan.py`（读 PDF + 设计 JSON，几秒算出跨块连线代价）。

**尝试 ④（2026-12-07T22:36）：把最大的一对挪进同一列 —— 网表绿了，但观感更差，故不采用。**

思路很直接：`schBlockWired` 显示全板最大的一对是 `U4(col1) ↔ H1(col0)`，**8 根**
（`EXP1`、`EXP35`..`EXP41`），也是最长段 853 pt 的来源。把 `H1` 挪进 `col1` 就变成同列短连线。
为此加了一个**只在设计 JSON 显式写 `_blockCol` 时才生效**的覆盖开关（不写则代码路径与之前逐字节相同）。

实测（夹具 `designs/_d14b-coltest.json`，`pipeline3.js` sha12 `d8377fa14e19`）：

| 指标 | 基线 `…-220554` | `H1→col1` `…-222700` | 结论 |
|---|---|---|---|
| 跨列代价 `colSpanCost` | 21 | **13** | 变好 |
| 导线 / 标志数 | 19 / 172 | **21 / 168** | 变差 |
| 最长单段（布局单位） | 1185 | **1275** | 变差 |
| 超半页段数 | 5 | **6** | 变差 |
| PDF 导线总长 | 12583 pt | **15972 pt（+27%）** | 变差 |
| PDF 最长段 | 853 pt | **918 pt** | 变差 |
| 网表 `mismatches` | 0 | **0** | 绿 |

**这条负面结果本身值得记下来：`colSpanCost`（跨列连线数）与实际导线长度方向相反。**
跨列对从 21 降到 13，导线总长却涨了 27% —— 因为同列之后块在物理列里被排得更远，
线变成了更长的竖直走线。**「少跨列」不等于「线更短」，用一个代理指标当目标，就会优化错方向。**
所以：开关保留（默认关、纯实验用），但**这个改动不进产品路径**，夹具只作负面证据留存。

顺带一个实现坑（同一类「静默失效」）：第一版覆盖写成 `hubs.find(h => String(h) === des)`，
而 `hubs` 是**整数索引数组**，永远找不到 ⇒ `applied: []`、覆盖完全没生效，**构建照样全绿**。
是日志里那个 `applied: []` 让我发现的，不是闸门。改成经 `idxOf` 反查 + 校验 `isHubIdx` 后才真正生效。

## 十二、2026-12-07 夜：一块原本可下单的板型没了可下单性 —— 而检测它的闸门**没接线**

### 现象

`test/fabcheck-matrix.mjs`（15 个板型的可下单性回归矩阵）报 **14 / 15**：
`esp32-usbc` 的**最新**产物跑 `fabcheck` 退 **1**（2 个 DRC 孤立铜 leaves）。

同一份设计 JSON、同一块板，历史上是干净的。三个产物目录摆在一起看：

| 产物目录 | 造它的 `pipeline3.js` sha256_12 | 构建时刻（+08:00） | `drcLeafCount` | `fabcheck` |
|---|---|---|---|---|
| `AI_ESP32_C3_最小系统_13pc12u-20261206-135639` | `4b7436b68e56` | 2026-12-06T14:09:59 | **0** | 0（可下单） |
| `AI_ESP32_C3_最小系统_13pc12u-20261207-194455` | `dfa413347091` | 2026-12-07T19:53:16 | **4** | 1（阻断） |
| `AI_ESP32_C3_最小系统_13pc12u-20261207-200204` | `7081766f3335` | 2026-12-07T20:16:56 | **2** | 1（阻断） |

分母是矩阵的 15 个板型；**只有 1 个**发生了「从 0 变非 0」。
同一现象在另外两块板上也在同方向发生（`d11-crystal-rtc` 11 → **78** leaves、
`d12-usbc-typec` 1 → **4**），所以它不像单块板的偶发，而像 12-07 那轮布线/净空改动的副作用。

### 判定：回归**确实在提交树上**（已从「疑似」升级为「已确认」）

上一版本节写的是「提交树是否仍有这个回归：**未成立**」。现在有直接证据，改成已确认：

| 产物 | 造它的 `pipeline3.js` sha256_12 | 构建时刻(+08:00) | `drcLeafCount` | `fabcheck` |
|---|---|---|---|---|
| `…13pc12u-20261206-135639` | `4b7436b68e56` | 2026-12-06T14:09:59 | 0 | 0（可下单） |
| `…13pc12u-20261207-211552` | **`23ffc40f1bf6`** | 2026-12-07T21:24:15 | **4**（`drcPassed=false`） | **1（阻断）** |

关键点：`23ffc40f1bf6` **就是提交树里的那一份** `scripts/pipeline3.js`
（`git cat-file blob <commit>:scripts/pipeline3.js` 逐字节算出来的，不是转述）。
所以「用提交树的代码重跑一次」这个待办**已经做掉了**，结论是回归存在。

因此本节从「疑似」升为「已确认」，并且这项**不该**被当成 v1.4.0 集成的功过 ——
它的根因在 12-07 那轮布线/净空改动，与 vendor / review / place-audit 无关。

### 第二个缺陷（**已修**）：这道闸门曾经**不在** `npm test` 里

`test/fabcheck-matrix.mjs` 不在 `scripts/run-gates.mjs` 的 `GATES` 清单里。
于是 48 道闸门全绿的同时，一个 15 板型的可下单性回归矩阵是红的 ——
**一个不被跑的检查不是检查**（AGENTS.md 原话）。这正是它没能更早被发现的原因。

它还有一处判据错误：`out/` 产物目录按 `.gitignore` 的 `/out/*` **不入库**，
所以全新 clone 里 `findRunDir()` 对 15 个板型全部返回 null，
代码把它记成 `无产物 → bad++ → 退 1`（「15 个板型不合格」）。
**「没有样本」被记成了「发现失败」** —— 与 `dirs: 0` 不许读成 100 % 是同一条规矩的两个方向。
正确处置是归 `2`（没量成），不是 `1`。

### 现状：**OPEN**，且刻意不自己动手改

- 本节的发现**不是** v1.4.0 集成引入的：该集成没有改动布线/净空逻辑，
  变更集中在 `vendor/`、`core/review`、`core/place-audit` 与文档。
- 造成它的代码属于**另一条会话**正在改的 `scripts/pipeline3.js`（12-07 全天多次改写）。
  集成者不去改别人正在写的文件（会互相覆盖且不报错），所以：
  - **没**把 `fabcheck-matrix` 接进 `run-gates.mjs`（该文件当时正被另一会话编辑）；
  - **没**改它的判据去凑绿（那是「为变绿而放宽判据」）。
- 待办进展：
  - ✅ ① `无产物` 已归退出码 2（三种东西分开计数：`notMeasured`→2 / `envErr`→2 且优先级最高 / 未声明失败→1）；
  - ✅ ② 已用提交树的代码重跑判定 —— **回归在提交树上**（见上表第二行）；
  - ⬜ ③ **修根因：仍未做**。这是本节唯一还开着的事，属于布线/净空方向，不是本集成范围；
  - ✅ ④ 已接进 `npm test`，用声明式基线 `docs/FABCHECK-MATRIX-BASELINE.json`
    （基线内失败只打印不计红 / 基线外失败立刻退 1 / 声明过却已修好则提示缩小基线，
    防止基线自腐成免罪符）。当前基线只有 `esp32-usbc` 一条。

### 怎么自己复跑

```powershell
node test/fabcheck-matrix.mjs          # 期望：当前 14/15，esp32-usbc ✗
# 看三个版本各自的结果（不跑 EDA，只读产物）：
Get-Content out\AI_ESP32_C3_最小系统_13pc12u-20261206-135639\_pipeline_rev.txt
# 真正判定提交树是否有回归（会驱动 EDA，2–20 分钟）：
pwsh -NoProfile -File .\run-all.ps1 -Design designs\esp32-usbc.json
```

### 附：并发会话会让整套闸门变成**非确定**的 —— 这是测量事故，不是代码缺陷

本回合（2026-12-07 21:0x–21:4x）在同一份工作树上同时有**两条会话**在跑：
一条在连续驱动 EDA 构建（`run-overnight` 循环），一条在做集成。

`out/_probe/fab-census.json` 是**入库文件**，也是全部普查读数的唯一真源。但它会被重写：
`census` 和不带 `-SkipCensus` 的 `verify-delivery.ps1` 都往同一个路径写。

于是实测到这样一串结果（同一份未改动的文档，相隔几分钟）：

| 时刻 | 快照 `all.n` / `measured_at` | `numbers-consistency` | `tz-consistency` | 对抗套件 |
|---|---|---|---|---|
| 21:07 | 237 / 18:50:05（与 HEAD 一致） | PASS 16/16 | PASS | 洞 0 / 误伤 0 |
| 21:16 | **243** / 21:16:01（被构建重写） | FAIL 9/16 | FAIL | FAIL |
| 21:41 | 237 / 18:50:05（被还原） | PASS 16/16 | PASS | 洞 0 / 误伤 0 |
| 21:42 | （构建再次持有 `.pipeline.lock`） | — | — | — |

**四次里两次红、两次绿，而文档一个字都没改。** 这不是「文档有错」，
是「闸门的输入在跑到一半时被另一个进程换掉了」。

这类失败与 `settle` 窗口那条已知的坑同源（AGENTS.md：判定「在飞」的窗口比一次尝试还短，
你测到的是上一次的残留），但更隐蔽：**它连「读到旧数据」都不算，是读到了另一份新数据。**

处置：
- `numbers-consistency` 现在会在 FAIL 时额外检测该快照是否与 HEAD 不一致，并直接打印
  `git checkout -- out/_probe/fab-census.json`（见该文件 FAIL 分支）。**只加解释、不改判定。**
- 更根本的做法（**未做**，留给后来者）：`census` 应当写到 run 内路径，
  由一次**显式发布**动作更新入库快照；而不是每次跑都覆盖已发布的测量。
  在那之前，**跑闸门套件前先确认没有别的会话在驱动 EDA**：
  `Get-Content .pipeline.lock`（存在 = 有人在跑）。

## 十三、2026-12-07 22:16：槽禁布区**从未成功创建过一次** —— 而流水线自己记下了这件事

### 一句话

`scripts/pipeline3.js` 7.4 节的「把板上的槽覆成禁布区，让布线器一开始就绕开」
在整个语料上 **created 恒为 0**；它只查 MULTI 层**填充**，而这批板的槽是
**焊盘级 SLOT 孔**。于是布线器不知道槽在哪，把 GND 走线画到槽旁，
DRC 报 `Clearance Error | Slot Region to Track` —— 这是 `esp32-usbc` 现在
不可下单的**唯一**阻断，也是本仓库「能不能下单」的头号问题。

### 实测（分母写清）

2026-12-07T22:16:00+08:00，分母 = `out/` 下带 `slotKeepout` 遥测的产物目录
**239 个**（该集合会随 `out/` 清理与在飞构建而变；复算命令见末）。

| 读数 | 值 |
|---|---|
| 产物的 `_log.json` 里有 `slotKeepout` 事件 | 239 / 239 |
| **`created > 0`（禁布区真的被建过）** | **0 / 239** |
| 板上有 SLOT 孔（`holeTypes.SLOT > 0`） | 101 / 239 |
| 有槽孔 且 `created === 0` | 101 / 239 |
| 有槽孔 且 `created === 0` 且 DRC 报了槽违规 | **34 / 239**（涉及 **10 个设计**） |

结论要读准：**不是「个别板运气不好」，是整条 keepout 路径是死的。**
239 次里一次都没成功，概率上不可能是偶发。

### 根因（读源码确认，不是猜）

7.4 的普查只有一句：

```js
const slotFillIds = await eda.pcb_PrimitiveFill.getAllPrimitiveId(12);   // 只要 MULTI 层填充
slotKeepout.found = (slotFillIds || []).length;
```

而这批板的槽是**焊盘级 SLOT 孔**：同一份遥测里 `holeTypes = {ROUND:14, SLOT:4}`
（USB-C 的两对槽形脚）。它们不是 `PrimitiveFill`，所以 `found = 0`。

`found = 0` 对「板上有几个 MULTI 层填充」是**正确答案**，
对「板上有几个槽」是**错误答案** —— 而后续所有保护都建立在这一个数上。

### 第二个缺陷：它记了，但没人读

7.4 的注释明确承诺「必须记 found/created/failed/areas，不许写一句
『已加禁布区』就算完」。它确实记了，还额外记了 `censusEmpty`（6 个层计数全 0）
与 `fillCensus`。**239/239 产物都带着这条「我没找到槽」的记录继续交付。**

一个被记录、又被无视的失败，效果和没记录一样。这条正是 AGENTS.md
「一个在读不到输入时保持沉默的检查，不是检查」的镜像：
**一个记录了失败但无人读取的检查，同样不是检查。**

### 为什么它不是「新回归」

按产物时间排序可以看出：`AI_ESP32_C3_最小系统_13pc12u` 最早的产物
（`20261206-135639`）`created` 同样是 0、同样没建禁布区，但它 DRC 是 **0 违规、可下单**。
也就是说**缺陷一直在，只是 12-07 那轮布线改动之后才变得致命**。

所以 `docs/FAILURES.md` 十二节记的「一块原本可下单的板型没了可下单性」，
与本节是同一件事的两面：十二节看到的是**症状**（leaf 从 0 变 2/4），
本节给出的是**根因**（保护从未生效，需要它的时刻到了）。

### 处置

- **没修**。修点在 `scripts/pipeline3.js` 的 7.4，而该文件由**另一条会话**持有写权
  （12-07 当天换过 6 个 sha256_12）。集成者不改别人正在写的文件 —— 会互相覆盖且不报错。
- 修法方向（未验证）：把焊盘级 SLOT 孔也纳入禁布区。API 侧
  `eda.pcb_PrimitiveRegion.create(layer, polygon, ruleType)` 是现成的；
  缺的是**从 SLOT 焊盘反推出槽的矩形几何**。注意 7.4 原有的面积上限
  （`sArea > 640000` 就跳过）是为「别把整板变成禁区」设的，新路径同样需要。
- **已接闸门**：`test/slot-keepout-telemetry.mjs`。它读 `_log.json` 的遥测
  （不跑 EDA，毫秒级），对「板上有槽孔但一个禁布区都没建」的设计逐个判，
  不在 `docs/SLOT-KEEPOUT-BASELINE.json` 里就退 1。
  当前基线 16 个设计 / 101 个产物，全部带原因与追踪位置。
  修好之后闸门会提示缩小基线（防止基线自腐成免罪符）。

### 怎么自己复算

```powershell
node test/slot-keepout-telemetry.mjs          # 期望：豁免 16 / 未声明 0
node out/_probe/slot-triple.mjs               # 三重条件的完整清点与产物名单
```

反向证明（证明这道闸门会红）：`python out/_probe/prove-slot-gate.py`
—— 四处注入（删基线 / 只删一个设计 / 模拟已修 / 模拟无槽）全部按预期。
