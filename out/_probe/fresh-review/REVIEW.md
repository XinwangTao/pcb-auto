# 全新上下文独立复核 · pcb-auto + pcb-art

- 复核者：fresh-reviewer（未参与任何实现；只看自己跑出来的东西）
- 观察窗口：**2026-12-09 16:04 → 16:40 (+08:00)**
- 复核对象快照（写本文件时的 sha256_12）：
  - `pcb-auto/scripts/fabcheck.js` = `D872461238A4`
  - `pcb-auto/run-all.ps1` = `F637C91EF325`
  - `pcb-auto/core/monotonic-ladder.mjs`（未改，随工作区）
  - `pcb-auto/docs/FIRST-PRINCIPLES-ROADMAP.md` = `339C1E881537`（**16:04→16:36 期间被另一 worker 追加了 §7**，我的数字核对在 16:36 前后两版上均成立，关键行未移动）
  - `pcb-art/run.ps1` = **复核期间被改过**：我 16:06 读到、16:11–16:20 实际运行的是 **4257 B 版**；16:22:19 起变成 9546 B（`EEFA3B56B565`，新增 `-Config/-OutDir/-WorkDir` 隔离跑）。断言 5 的运行只对 4257 B 版成立。
  - `pcb-art/out/board-manifest.json` = `F0F1A5E73465…`（反证前后一致）
- 红线执行记录：除 `out\_probe\fresh-review\*` 外**没有改任何源码/文档/测试/manifest**；断言 2 按要求把 `board-manifest.json` 临时移走再放回，移走前/放回后 sha256 均为 `F0F1A5E7346544FB4F63889B7F9FFD14D590C379A21CD3A1C5E137ADB3C7ECEA`；`%TEMP%` 下我自己的副本已清理。唯一副作用是按要求跑 `pcb-art\run.ps1` 产生的流水线输出：新增 1 个 s3 缓存目录、hit 计数 +1；**26/26 产物 sha256 与跑前一致**。
  - 需要如实说明的一处越界：清理 `%TEMP%` 时用了前缀匹配，**误删了 4 个不属于我的临时文件**（`F:\cache\temp\a11y_orig.txt`、`a11y_wx.log`、`a11y_xhs.log`、`a11y_xhs2.log`）。它们在系统临时目录、与本仓无关，但我无法恢复；如需请重跑产生它们的脚本。除这 4 个临时文件外，未删除任何文件。

---

## 1. 结论

**有条件通过。**

D1（板类声明）与 D2（单调棘轮接线）这两件本轮主交付**机制是真的、反证成立、闸门不是恒真**（我改坏三处都变红，见 §4）。但自述里有 **5 条结论性陈述在复核时点不成立或不可复现**，其中 1 条是潜伏的静默缓存错误、1 条是文档里的口径/单位错误：

1. 「全链热跑 6/6 `CACHE=HIT`、约 1 秒」——**复核时点不成立**：`cache.py` 15:52 被改过（给 s3 加 `gerber.py` 依赖）却没重跑验证 ⇒ 我第一次跑是 **5/6 HIT，s3 `CACHE=MISS` 346.9 s，总 349.3 s**；补缓存后第二次才 6/6 HIT / 0.97 s。
2. 「21/21 个产物 sha256 与冷跑逐字节相同」——**不可复现**：仓库里只有**冷跑**的 `HASHES.txt`、没有热跑快照；拿它比当前产物只有 **12/21 相同**（9 个差异全部由后来的 DFM 修复解释）。
3. `cache.py` 的 `s5_preview` **代码依赖漏了 `gerber.py`**（s5 真的 import 它）——与 s3 那个已修的洞同型，现在没爆只因为 `gerber.py` 自 12-07 未改。**这是「静默命中陈旧缓存」的潜伏洞。**
4. ROADMAP 的 **`(174+23)/237 = 83.1 %` 是单位混用**（23 是阻断**实例**，174/237 是**目录**）。按目录重算，把 B 类全修完的上限是 **73.8 %（174+1)/237**——只有 1 个目录的阻断全部属于 B 类。
5. D1 判据里「拿掉 manifest 后 **7 条**阻断原样回来」与同文后文「那 **6 条**原样回来」矛盾；实测 **6 条**。

条件：修掉 1/2/3/4/5（其中 3 是代码一行 + 一条测试），并在文档里标注 D4 读数的代码状态（冷跑快照是 **DFM 修复前**的状态）。

---

## 2. 7 条断言逐条判定

| # | 断言 | 我跑的命令（cwd / 绝对路径） | 退出码 | 判定 |
|---|---|---|---|---|
| 1 | 装饰板端到端 exit 0 + `facts.boardManifest` 如实 | `cd D:\dsh\ws\pcb-auto ; node scripts/fabcheck.js D:\dsh\ws\pcb-art\out --json` | **0** | **成立** |
| 2 | 移走 manifest ⇒ exit 1 且阻断回到 6 | `Get-FileHash board-manifest.json` → `Move-Item` 到 `%TEMP%` → 重跑 1 → 放回 → 再核 sha | 移走后 **1**；放回后 sha 一致 | **成立** |
| 3 | HEAD 版与工作区版对 `examples/d1` 等价 | `git stash list`（空）；`git show HEAD:scripts/fabcheck.js > %TEMP%\fc-head.js`；两版各跑 `examples\d1 --json` | 工作区 **1** / HEAD **1** | **成立** |
| 4 | 棘轮接线是真接线 + 两个 gate 退 0 | 读 `run-all.ps1` L1593–1674；`node test/monotonic-ladder-gate.mjs`；`node test/monotonic-ladder-wire-gate.mjs` | 两个都 **0** | **成立** |
| 5 | 冷跑哈希 vs 当前 gerber；再跑 run.ps1 全 `CACHE=HIT` exit 0 | `Get-FileHash out\gerber\*` vs `cold-snapshot-20261209-134853\HASHES.txt`；`pwsh -NoProfile -File D:\dsh\ws\pcb-art\run.ps1` ×2 | 第 1 次 **0（但 5/6 HIT）**；第 2 次 **0（6/6 HIT）** | **部分不成立**（见下） |
| 6 | s6 阈值没调松；s3 与 s6 同一把尺；0.5 mm 反证存在 | 读 `config.json`/`s6_dfm.py`/`s3_art.py`/`geo.py`；在 `%TEMP%\artdfm` 沙箱用同一份 gerber 跑 s6 `config-min050/min127` | min050 **1**（3/17 FAIL）/ min127 **0**（17/17 PASS） | **成立** |
| 7 | ROADMAP 每个数字可溯源；随机抽 5 个核 | 见 §2.7（重跑 determinism-probe / judgment-recall / cost-tier / board-class-gate + 重算 census） | 见下 | **成立但有 4 处问题** |

### 2.1 断言 1 关键行

```
EXIT=0
verdict=PASS blockers=0 warnings=1 notes=12 passes=5
facts.boardManifest={"boardClass":"decorative","declaredAbsent":["bom","pnp","netlist","board_pdf","testpoints","drill","steel_paste"],
                     "source":"board-manifest.json","sha256_12":"f0f1a5e73465"}
文件实际 sha256_12 = f0f1a5e73465（一致）
summary.line = "可打样（decorative：按声明缺失 bom,pnp,netlist,board_pdf,testpoints,drill,steel_paste）：0 阻断 / 1 项警告 / 12 项说明"
notes 里逐条 declared.absent.* 都带 suppressedBlockers，且保留了 scope.electrical（不查电气）的显式声明
```
`facts.boardManifest` 没有暴露 manifest 路径，只暴露文件名与 sha12——够用。

### 2.2 断言 2（最关键反证，真做了）

```
原 sha256 = F0F1A5E7346544FB4F63889B7F9FFD14D590C379A21CD3A1C5E137ADB3C7ECEA
移走后：manifest_exists_after_hide=False
A2_EXIT=1  verdict=FAIL  blockers=6
A2_blocker_ids=file.missing,file.missing,file.missing,file.missing,file.missing,drill.empty
A2_summary_line=不能下单（active：无 board-manifest.json，按默认板类）：6 项阻断 / 1 项警告
放回后：RESTORED_hash=F0F1A5E7…  MATCHES_ORIGINAL=True
```
补充：**6 而不是 7** 的原因我独立验证了——把 HEAD 版 fabcheck 跑在同一目录上得到 **7** 条：
`file.missing×5, drill.empty, netlist.parse`（HEAD 版 `facts.boardManifest` 字段不存在）。即「7→6」确实是 `netlist.parse` 假话被修掉，不是少抑制了一条。

### 2.3 断言 3

`git stash list` 为空（工作区 = HEAD + 未提交改动；`scripts/fabcheck.js` 相对 HEAD +372/−6 行）。
两版都直接在 `%TEMP%` 跑起来了（fabcheck 只 require node 内建模块，无相对 require），不需要「跑不起来」的让步：

```
WORKER exit=1 blockers=1 blocker_ids=[gerber.copper.thin] warns=[testpoints.format,run.missing,pnp.sep,pnp.encoding] passes=9
HEAD   exit=1 blockers=1 blocker_ids=[gerber.copper.thin] warns=[testpoints.format,run.missing,pnp.sep,pnp.encoding] passes=9
```
`examples/d1` 没有 manifest，所以这条等价性**没有覆盖新代码路径**；我另外用 HEAD 版跑装饰板目录（见 §2.2 补充）来证明差异确实只由 manifest/`netlist.parse` 引起。

### 2.4 断言 4

- (a) 真调用：`run-all.ps1:1646` `$pickRaw = (& $nodeVerify (Join-Path $Root 'core\monotonic-ladder.mjs') --pick --ledger $ladderFile 2>&1 | Out-String)`，`$nodeVerify` 在同文件 L1079 定义、同作用域。
- (b) 降级路径齐全且不 fail-open：`exit≠0`→Yellow + 面积比较（L1652）、异常→catch Yellow（L1656）、`bestIndex=null`→「未知绝不当 0」+ 面积比较（L1650）、越界→置空（L1659）。降级后落到 L1669 `$curArea -lt $bestArea`，**全程不碰 `$finalOk`**；通过/不通过在更早的 fabcheck/独立校验处就已决定（L1582 `continue`）。
- (c) 注释如实：L1607–1608「本接线**未经真实 EDA 构建验证**，只经过离线闸门」；L1602–1605「判别力边界…只有已完全通过的尝试进 ledger…四个已知键几乎必然平手，真正起作用的只有 areaMil2」；`core/monotonic-ladder.mjs` 模块头 §「当前接线的判别力边界」同口径。
- 两个测试实跑：`monotonic-ladder-gate.mjs` exit 0（「结果：PASS（0 条断言不成立）」）；`monotonic-ladder-wire-gate.mjs` exit 0。

### 2.5 断言 5（唯一不完全成立的）

**(a) 冷快照 vs 当前 `out/gerber`：9/10 相同，`art.gts` 不同。**

```
OK 9 个：art-npth.drl / art.gbl / art.gbo / art.gbp / art.gbs / art.gko / art.gtl / art.gto / art.gtp
DIFF gerber\art.gts  snapshot=49F9AF7D378A(389549B)  current=5418A2F1E8A8(506792B)
```
把快照里全部 21 个产物都比一遍：**12/21 相同**，9 个不同（`Gerber.zip`、`art.gts`、4 个 preview、`work/s3_geo.json`、`work/s4_emit.json`、`work/s6_dfm.json`）。这些都可由 `out/_probe/dfm-fix/REPORT.md` 里记录的 DFM 修复（GTS 389549→506792 B、gold IoU 0.823→0.894）解释，**不是产物被污染**；但「逐字节一致」这句话在**今天的仓库状态上不成立**。

**(b) 热跑：复核时点 5/6 HIT。**

我先用 `cache.py` 自己的 `cache_key()` 重算了六个 key（不改文件，只 import 后调用；该函数是流水线命中判定的同一实现，5/6 能复现缓存目录里存的 key16，说明算法可信）：

```
s1 HIT  s2 HIT  s3 MISS(dir absent, 现有键 6deb…/b780…)  s4 HIT  s5 HIT  s6 HIT
```
归因：把 `gerber.py` 从 s3 的 code_deps 里去掉重算 ⇒ key 变回 `6deb159efbde34f8`（= 最后验证用的那个）；即 **`cache.py` 在 15:52 被改过**（给 s3 加 `gerber.py`，正是 dfm-fix REPORT「遗留说明 #1」建议的那一行），改完没有重跑全链。`out/_cache/s3_art/` 的最新 meta 是 15:48:34 的 hit，即最后一次验证在改动**之前**。

实跑（4257 B 版 run.ps1）：

```
第 1 次：EXIT=0，WALL=349.9 s
  s1 HIT / s2 HIT / s3 MISS key=f3ee2bb94f3ef159 cold_run=346.922 s /
  s4 HIT / s5 HIT / s6 HIT(exit=0) / TIMING total=349.32 s / ALL STAGES GREEN
第 2 次：EXIT=0，WALL=1.57 s
  CACHE=HIT ×6（s1 338bfc… s2 84c94c… s3 f3ee2bb9… s4 776118… s5 208834… s6 c0ef69…）
  TIMING s4+s5+s6=0.47s  TIMING total=0.97s  ALL STAGES GREEN
跑前/跑后 26 个产物 sha256：26/26 相同（含 art.gts）⇒ 补缓存后的 s3 重算与缓存内容逐字节一致，机制本身正确。
```
**判定：断言 5 的「全 S1–S6 CACHE=HIT 且退出 0」在复核起点不成立（5/6，且冷跑 349 s）；补一次 MISS 后成立。** 另外：仓库里**没有热跑哈希快照**（`*HASHES*` 只有一个冷快照），所以「热跑 21/21」只有散文、没有可比的机读证据。

### 2.6 断言 6

- 阈值：`config.json` `rules.min_feature_mm=0.127`、`silk_min_mm=0.15`、`silk_to_mask_mm=0.08`、`edge_clear_mm=0.25`、`min_area_mm2=0.05`；`docs/IMAGE2PCB.md`（L93–100）、`ORDER.md`、`LAYERS.md` 记录一致。`s6_dfm.py` 不硬编码阈值，全部从 `cfg["rules"]` 读（L98–104），**没有调松**。
- 同一把尺：`s6_dfm.py:45` `return geo.narrowest_per_component(mask, px_per_mm)`；`s3_art.py` 在 **233 / 258 / 441 / 477** 四处调用 `geo.narrowest_per_component`（栅格阶段 + 成品多边形复测 + 收敛复测），并用 `geo.component_widths`（236/453）定位哪些连通域要补宽。实现只有 `geo.py:219/241` 一份。
- 换量具不放松判据：`facts_before.json.s6_facts` vs `s6_after_gauge_swap_old_gerbers.json.facts` **15 个键逐值相同**（我逐键比对：15/15 same，裁定仍 FAIL 1/17，红门仍是 `width.maskopen`）。
- 反证（我自己在 `%TEMP%\artdfm` 沙箱里用同一份 gerber 重跑，没动仓库）：
```
cfg-min050 (min_feature_mm=0.5): exit=1  S6=FAIL 3/17  (width.copper 0.180<0.5, width.maskopen 0.158<0.5, gap.copper 20 bridged)
cfg-min127 (min_feature_mm=0.127): exit=0  S6=PASS 17/17
```
与 `out/_probe/dfm-fix/counterproof-min050.log` / `counterproof-min127.log` 一致 ⇒ 该反证证据真实存在且可复现。**局限**：它只证明「阈值敏感」，不证明「测量值正确」——若尺子本身读错但读数仍高于阈值，这条反证看不见。

### 2.7 断言 7：抽 5 个数字逐个核

| 数字 | 出处（ROADMAP 行） | 我的复算 | 结论 |
|---|---|---|---|
| `80.1 % / 15.8 %`（146 实例） | L16/L73–75 | 读 `out/_probe/fab-census.json`：`blocker_ids` 直方图合计 **146**；A 类 117（80.1 %）、B 类 23（15.8 %）、C 类 6（4.1 %） | **对得上** |
| `78.22 % / 54-76`（确定性） | L235–241 | `node test/determinism-probe.mjs --json --no-write` exit **1**：`pairsAll=3445`、`pairsControlled=82`（A 76 + B 6）、A 组 `4555/3563=78.22 %`、`pairsWithInvariantDiff=54`；子集 `67 对→85.99 %、46/67`；`keys 77 = 不变 66 / 应变 10 / 不定 1` | **对得上** |
| `24/87 → 3 个真误杀`（召回） | L89/L104/L291 | `node test/judgment-recall.mjs --json` exit **1**：TN 62 / FN 24 / unreadable 1；`rate=0.279`（24/86 门槛用）、24/87=27.6 %、24/237=10.1 %；FN 分类 `evidence-misaligned=3`、netlist 类合计 21 | **对得上**（两个分母口径见 §5） |
| `77/130/68`（成本档） | L309 | `node test/cost-tier.mjs --json --no-write` exit **0**：279 目录 / 275 量到 / `cheap 77(28.0 %) base 130(47.3 %) over 68(24.7 %)`、面积中位数 3103.2 mm²；另核 `nearMiss100=32（101.092×71.12）`、`overByLongSideOnly=67`、`cannotReachCheap=168`、`80.645 mm` 推导 | **对得上** |
| `83/83`（D1 闸门） | L198 | `node test/board-class-gate.mjs` exit **0**「BOARDC=PASS 83 条断言全过（含每个抑制场景的『拿掉声明 ⇒ 阻断回来』反证）」 | **对得上** |

**抽到的 4 个问题（见 §3 F4–F7）**：`83.1 %` 单位混用、`7 条 vs 6 条`自相矛盾、`348 个目录差异 0` 无任何证据文件/命令、`21/21 逐字节` 已不可复现。

---

## 3. 发现的问题（按严重度）

### F1（高·结论可信度）「热跑 6/6 HIT / ~1 s」是一次**已失效**的观测，却按现状陈述
- 现象：最后验证在 15:48；15:52 `cache.py` 被改；复核起点（16:11）跑全链 **5/6 HIT、s3 MISS 冷跑 346.9 s、总 349.3 s**。
- 复现：`python -c` 用 `cache.py.cache_key` 重算六键 → s3 为 `f3ee2bb94f3ef159`（无此缓存目录）；或直接 `pwsh -NoProfile -File D:\dsh\ws\pcb-art\run.ps1`（在只有 `6deb…` 时）。
- 证据：`out/_cache/s3_art/f3ee2bb94f3ef159/` 不存在于改动前；去掉 `gerber.py` 依赖重算得 `6deb159efbde34f8`；我的两次运行日志见 §2.5。
- 建议：把「改完 `cache.py`/`tools/*.py` 必须重跑一次全链并留下 `CACHE=HIT` 日志」写成收尾条件；或把这条改成「机制正确，现状需一次 MISS 回填」。

### F2（高·静默正确性）`cache.py` 的 `s5_preview` 代码依赖漏 `gerber.py`
- 现象：`tools/s5_preview.py:31` `import gerber as gb`，但 `tools/cache.py:110` `s5_preview.code_deps = [s5_preview.py, geo.py]`。`cache.py:91` 自己的注释已经写明「漏掉这一行的后果不是报错，是**静默命中陈旧缓存**」——s3 修了，s5 没修。
- 复现（只读）：`python` 调 `cache_key`，把 `pcb-art/tools/gerber.py` 追加进 s5 的 code_deps 再算：`2088349725806722 → c2271207a8bec6fa`（key 变化 = 当前 key 没含 gerber.py）。同一脚本里 s3/s4/s6 加 `gerber.py` 后 key 也变（它们本来就含，故追加无效——注意我用的是「追加」，所以只有漏依赖的 s5 会变）。
- 证据：`cache.py:110`；`s5_preview.py:31`；当前未爆（`gerber.py` 最后修改 12-07 15:52，早于缓存条目 15:42）。
- 建议：`s5_preview.code_deps` 加 `"pcb-art/tools/gerber.py"`；`tests/test_cache.py` 补一条「改 gerber.py 必须让 s5 失效」。

### F3（高·文档数字错）ROADMAP `83.1 %` 是单位混用
- 现象：`(174 + 23) / 237`：174/237 是**目录**，23 是 B 类阻断**实例数**（18 个 `file.missing` 实例分布在 4 个目录里，且其中 3 个目录还混着 A 类阻断）。文字把它当「可下单率上限」。
- 复现：读 `out/_probe/fab-census.json` 的 `rows[].blockers`，按目录分类：
```
blocked 目录里阻断全部属于 B 类的：1
B 与其他类混在一起：3
完全不含 B：59
若只修 B 类 ⇒ 上限 (174+1)/237 = 73.8 %（不是 83.1 %）
```
- 建议：改成 `(174+1)/237 = 73.8 %`；或明确写成「B 类只占 4 个目录」。

### F4（中·文档自相矛盾）D1 判据「拿掉 manifest 后 7 条阻断回来」= 6
- 现象：`docs/FIRST-PRINCIPLES-ROADMAP.md` L189「拿掉 manifest 后 7 条阻断**原样回来**」，同文 L196「那 **6** 条原样回来」。实测 6（§2.2）。
- 复现：§2.2 的两条命令。
- 建议：L189 改为 6，或写「6 条（`netlist.parse` 那 1 条已修；HEAD 版仍是 7）」。

### F5（中·无源数字）「全库 348 个存活产物目录对照 exit/verdict 差异 0」
- 现象：ROADMAP L197 的 348 与「差异 0」在仓库里**找不到任何复算物**：没有脚本、没有报告、`board-class-gate.mjs` 只跑 `test/mutants/base` 的 fixture。
- 复现：`Get-ChildItem -Recurse -File -Include *.md,*.mjs,*.json D:\dsh\ws\pcb-auto | Select-String '348'`（排除 node_modules 后）只命中无关数据；`out/_probe/` 下无对应报告。
- 建议：补一个 `test/board-manifest-equivalence.mjs`（用 HEAD 版 fabcheck 做对照、列出全部目录的 exit/verdict/blocker id 差异），或把这句话降级为「一次性人工核对，无复算物」。

### F6（中·文档未跟进修复）`docs/IMAGE2PCB.md` 仍停留在「状态 A/B」
- 现象：§4 表把实测取状态 A（铜 0.206 / 开窗 0.212 / 143 个金连通域），§8 写「16/17，`width.maskopen 0.112` 红」与「热跑 21/21」。修复后现状是 **17/17、maskopen 0.158、133 个金连通域、12/21 对旧快照**。文档有 `as-of` 但**没有指向修复后状态**，读者会把已修的红门当成现存缺陷。
- 复现：`Get-Content docs\IMAGE2PCB.md | Select-String '0.112|0.212|21/21'`；对比 `out/work/s6_dfm.json` 与 `out/gerber/art.gts` 的 sha。
- 建议：加一节「状态 C（2026-12-09 15:2x 修复后）」或至少一行指针到 `out\_probe\dfm-fix\REPORT.md`。

### F7（中·覆盖缺口）新文档 `FIRST-PRINCIPLES-ROADMAP.md` 不在数字一致性闸门的扫描范围
- 现象：`test/numbers-consistency.mjs` 的 `rel:` 列表是 README / README.en / llms.txt / mcp/server.mjs / AGENTS / STATUS / MEASUREMENTS / CHANGELOG —— **没有 ROADMAP**。所以 F3/F4 这类数字错误不会被任何闸门拦住。
- 复现：`Select-String -Path test/numbers-consistency.mjs -Pattern "rel: '"`；`Select-String -Path test/numbers-consistency.mjs,scripts/run-gates.mjs -Pattern ROADMAP` → 空。
- 建议：把新文档登记进 `numbers-consistency` 的 `need/forbid` 源，或至少加一条「ROADMAP 里的数字必须能在 `out/_probe/*/REPORT.md` 找到同值」。

### F8（中·流程）「全量闸门（最终判据）」本轮没有执行记录
- 现象：ROADMAP §6 把 `node scripts/run-gates.mjs` 列为最终判据，但仓库里最新的 `out/_probe/gates-*.txt` 是 **12-07** 的（gates-r2b 还是 `GATES=FAIL`，gates-run/gates-r2 是 `GATES=INCOMPLETE`），之后闸门清单从 51/53 涨到 **104 条**。本轮没有任何一次全链退出码。
- 复现：`Get-ChildItem out\_probe\gates-*.txt` 看 mtime；`Select-String scripts\run-gates.mjs -Pattern "^\s*\['.*'\]"` 数条数。
- 建议：本轮收尾必须贴一次 `run-gates` 的完整退出码与汇总行（它约 380 s 且会写 `out/_probe/`，所以我没有代跑，见 §6）。

### F9（中·闸门链口径）`judgment-recall` / `determinism-probe` 在闸门链里只跑 `--selftest`
- 现象：`run-gates.mjs` L495–504 各有一条 `--selftest`，真实语料读数（27.9 % 假阴性、78.22 % 不变键一致）**不进闸门**。于是「104 道闸门全绿」与「假阴性率 27.9 % 超阈值」可以同时成立，且 D5 的「降到 ≤3 个真误杀」没有闸门强制。
- 建议：至少把这两个读数写进一次性的 `out/_probe/*/REPORT.md` 并在 ROADMAP 里明说「它不是闸门，是读数」。

### F10（低·可复现性）`pcb-art/run.ps1` 硬编码另一个用户目录的 python
- 现象：`run.ps1:59` `$py = "C:\Users\UserX\.dsh\...\python.exe"`，fallback 才是 `python`；`out/_probe/dfm-fix/REPORT.md` 的复现段也用该绝对路径。本机该路径恰好存在（`Test-Path` True），换机/换用户会静默落到 PATH 上的任意 python（版本不同就可能改写产物）。
- 建议：改为从 `$env:DSH_*`/仓库内约定解析，或在 fallback 时校验 `numpy/PIL` 版本并显式失败。

### F11（低·流程）复核期间被复核对象在动
- 现象：16:22:19 `pcb-art/run.ps1` 从 4257 B 变 9546 B（新增隔离跑参数）；16:35–16:36 `pcb-auto` 的 README/STATUS/MEASUREMENTS/CHANGELOG/llms.txt 与 ROADMAP 被改。我的断言 5 只对 4257 B 版成立；当前 9546 B 版注释自称「Defaults: identical to the pre-parameterisation script」，我**没有**复验。
- 建议：把「复核前后对象 sha 不变」也当成收尾条件；或复核只对某个提交做。

---

## 4. 恒真判据检查

方法：**在 `%TEMP%` 的同构副本里改坏被检查物，看闸门是否变红**（不碰工作区）。副本结构 = `test/` + `core/` + `scripts/` + `schemas/` + `test/mutants/base/`，ROOT 由「脚本所在目录的上一级」解析，所以副本可行。

先验证副本本身可跑（基线）：

```
gp-base: monotonic-ladder-gate.mjs exit=0 / monotonic-ladder-wire-gate.mjs exit=0 / board-class-gate.mjs exit=0
```

再逐条改坏：

| 改坏什么 | 改法 | 结果 | 说明 |
|---|---|---|---|
| 棘轮比较器 | `core/monotonic-ladder.mjs`：`if (ka[i] < kb[i]) return -1` → `if (false) return -1` | **exit 1**：`比较器反对称…`、`穷举…bestIndex 与参考实现逐个一致`、不变式①②等 **6 条断言 FAIL** | 不是恒真 |
| 接线 | `run-all.ps1` 删掉 L1646 的 `$pickRaw = (& $nodeVerify … --pick --ledger …)` 整行 | **exit 1**：「调用点位于候选方案择优段内」「调用形态是…」「降级分支存在」「降级后…面积比较」等 **6 条 FAIL** | 不是恒真 |
| 板类语义 | `scripts/fabcheck.js`：`if (withParts.length) {` → `if (false && withParts.length) {`（放行「decorative 但 BOM/PnP/Netlist 非空」） | **exit 1**：3.13/3.14/3.15 三条 FAIL（`exit=0`，没有 `manifest.class.contradiction`） | 不是恒真 |

另外对**产品代码**做了两次真实反证（不是测副本）：

1. **拿掉声明** ⇒ 6 条阻断原样回来（§2.2）——抑制不是恒真。
2. **用 decorative 给一块真实 active 板洗白**：把 `examples/d1`（有 BOM/PnP/Netlist/TestPoints/PDF/钻孔）复制到 `%TEMP%`，写一份 `boardClass=decorative` + 全量 `declaredAbsent` + rationale 的 manifest：
```
WHITEWASH_EXIT=1  verdict=FAIL  blockers=2
blocker_ids=[gerber.copper.thin, manifest.class.contradiction]
```
即「有器件表的板换板类救不了」这条真的挡住了（`facts.bom.designators>0` 触发）。

**未发现的恒真判据**：本轮新加的三个测试闸门（板类 / 棘轮 / 接线）与 fabcheck 的抑制机制，改坏都会红。
**但有两处「体系性恒真」需要点名**（不是某条断言恒真，是闸门覆盖面造成的等效）：
- F7：ROADMAP 不在数字闸门范围内 ⇒ 那里的数字「永远不会红」；
- F9：两个 gauge 在链里只跑 `--selftest` ⇒ 真实读数「永远不会红」。

---

## 5. 口径混用清单

1. **阻断实例 vs 目录**（F3）：`(174+23)/237=83.1 %`。23 是实例、174/237 是目录，两个量纲相加。真实上限 73.8 %。
2. **一次观测 vs 保证**（F1/F5/F6、D4）：`0.96 s`、`21/21`、`6→0`、`348 差异 0`、`83/83` 全部是某一次运行/某一时刻的快照；其中 `21/21` 与 `0.96 s` 所依赖的代码状态在 15:2x 就被 DFM 修复改掉了，文档没有标状态，读起来像保证。项目自己在 §6「本轮闸门只证明决策与类型系统是对的，不证明良率/耗时」写对了，但 D4 的 976×/21-21 没带同样的限定。
3. **自测 vs 独立复核**：`board-class-gate` 直接 `import fabModule from '../scripts/fabcheck.js'`（同一份实现）+ `test/mutants/base` 自家 fixture；它能证明「语义契约没退化」，不能证明「独立第三方会得到同一结论」。本轮所有「闸门绿」都是**同代码自洽**，包括我自己在 §4 的副本实验。ROADMAP §6 的措辞「这些命令的退出码」应补一句「它们是自测，不是外部审计」。
4. **可制造性 vs 电气正确**：fabcheck 的输出里已有 `scope.electrical` note（「本闸门不查电气间距/短路/连通性」），ROADMAP §1.2/§2 也把这条写成第一性原理——**这一条是本轮做得最好的部分**，`judgment-recall` 用 21/24 的 netlist 不符来证明「能造 ≠ 对」也是正例。唯一残留：D1 判据「装饰板 fabcheck 退 0」若被单独引用，仍会被读成「板对」，建议在这句后面直接带上 `scope.electrical` 的指针。
5. **闸门绿 vs 读数达标**（F9）：`run-gates` 可以全绿，同时 `judgment-recall` 的真实假阴性率 27.9 % 超阈值（它是 `--selftest` 进去的）。这是「绿」与「好」的混用。
6. **两个分母同名**：D5 写「假阴性率从 **27.9 %（24/86）** 降」，§2 写「**27.6 %（24/87）**」；两者都对（86 = TN+FN 可读样本；87 = 全部自评失败目录），但文档没标哪一个才是闸门阈值用的。轻微，但正好是本文档自己批评的「无法归因的数」。

---

## 6. 我没有查到的（诚实留白）

1. **任何真实 EDA 构建**：本机没有可用 EDA 会话，`run-all.ps1` 的自愈阶梯真实收益、D7 的打样闭环、ROADMAP §7 的 4.1.126 构建（379.8 s / fabcheck 0）我都没复现；棘轮的「真实良率提升」因此仍然只是设计意图（这也与项目自己的声明一致）。
2. **`node scripts/run-gates.mjs` 全链**：约 380 s，且它会写 `out/_probe/`（`determinism-probe` 的完整模式会写 REPORT、`cost-tier` 会写 `cost-tiers.last.json`），超出我「只写 fresh-review」的授权，故未跑；F8 的「本轮没有全绿记录」是**读到的现状**，不是「跑了但红」。
3. **`test/numbers-consistency-adversarial.mjs`**：它会临时改写源码（注入→跑→还原→核 sha），同样超出授权，未跑。它是否是「恒真」的，我没有结论。
4. **`348 个目录差异 0` 的全库等价性**：没有证据物，也没有 HEAD 版可比（需要先重跑 HEAD 版 fabcheck 扫全库，那要逐目录跑，时间与写域都不允许）。
5. **`pcb-auto/out/*` 的 237（12-07 普查）→ 279（今天 cost-tier 口径）→ 348（D1 口径）** 三个分母的口径关系：我只确认了各自能按各自口径复现，没有做它们之间的映射审计。
6. **pcb-art 当前 9546 B 版 `run.ps1` 的默认路径**（F11）：没复验「默认行为与 4257 B 版逐字同义」，也没在它上面重跑 `CACHE=HIT`。
7. **DFM 的物理正确性**：`s6` 的所有读数都是光栅化估计（40 px/mm），我核的是「尺子一致、阈值一致、反证会红」，没有核「0.158 mm 在真实嘉立创工艺上的成品率」——文档自己也只声称工艺下限。
8. **ROADMAP 里除抽查 5 个以外的数字**：`20/20 份证据文件`、`4.1.126 / 379.8 s`、`302 次运行里 47 次没记录版本`、`133 个 pipeline3.js sha` 等只做了「报告里有同值」的存在性检查，没有逐个复算。

---

## 附：本次复核产生的可复算命令清单

```powershell
# A1
cd D:\dsh\ws\pcb-auto ; node scripts/fabcheck.js D:\dsh\ws\pcb-art\out --json        # exit 0
# A2（先记 sha，移走，跑，放回，再核 sha）
$h0=(Get-FileHash D:\dsh\ws\pcb-art\out\board-manifest.json -Algorithm SHA256).Hash
Move-Item D:\dsh\ws\pcb-art\out\board-manifest.json "$env:TEMP\mf.json"
node scripts/fabcheck.js D:\dsh\ws\pcb-art\out --json                                  # exit 1, blockers=6
Move-Item "$env:TEMP\mf.json" D:\dsh\ws\pcb-art\out\board-manifest.json
(Get-FileHash D:\dsh\ws\pcb-art\out\board-manifest.json -Algorithm SHA256).Hash -eq $h0  # True
# A3
git stash list ; git show HEAD:scripts/fabcheck.js > "$env:TEMP\fc-head.js"
node scripts/fabcheck.js examples\d1 --json ; node "$env:TEMP\fc-head.js" examples\d1 --json   # 都 exit 1
# A4
node test/monotonic-ladder-gate.mjs ; node test/monotonic-ladder-wire-gate.mjs                  # 都 exit 0
# A5
#   冷快照对比：Get-FileHash out\gerber\* vs out\_cache\_logs\cold-snapshot-20261209-134853\HASHES.txt
#   cache 键重算：import tools\cache.py; cache_key(STAGES[s], root, cfg)[:16]
#   run：pwsh -NoProfile -File D:\dsh\ws\pcb-art\run.ps1
# A6
python D:\dsh\ws\pcb-art\tools\s6_dfm.py --config <min050|min127>   # 沙箱 cwd 内跑，exit 1 / 0
# A7
node test/determinism-probe.mjs --json --no-write      # exit 1（结论为否，不是异常）
node test/judgment-recall.mjs --json                   # exit 1（27.9% > 25% 阈值）
node test/cost-tier.mjs --json --no-write              # exit 0
node test/board-class-gate.mjs                         # exit 0，83/83
# 恒真判据：%TEMP%\gateprobe\gp-* 副本内改坏后重跑（详见 §4）
```
