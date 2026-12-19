# Round 1 · Lead 的对抗性核验与采纳决定

- GPT-6.1 Sol 回复：`round-1-optimize.md`（2026-12-19T00:04:27+08:00，Jarvis `gpt-6.1-sol`，通道 `jarvis-responses`，用量 input 40,182 / output 14,612 tokens；快照 `51b983c`）。
- Lead：DeepSeek Harness（本机执行；Windows，`vendor/anime-pcb-charm/.venv` Python，numpy/Pillow/scipy）。
- 决定：GPT 的 13 条发现 **全部采纳并落成代码**（其中 #2 只采纳到「整组发布 + 不先写无水印图」，不可变运行目录本轮不做、文档如实写边界）；另含 Lead 自己在等待配额时独立跑出的 5 条发现，其中 F1 与 GPT 的 B1（宽区域占比）合并成 v2.2.0 策略。产出 = 渲染器 **v1.3.0**、分区策略 **v2.2.0**、测试 21 项（新）+ 11 项（旧）+ Node 7 项，另有 3 条完整 e2e。

## 1. 逐条处置（GPT 发现 → 实现 → 证据）

| GPT # | 严重度 | 问题 | 决定 | 落点 | 复跑证据 |
|---|---|---|---|---|---|
| 1 | P1 | 水印失败被吞，回执仍说已标注；CJK 缺失会画方框 | 采纳 | `finish_render.py:_load_font/_wrap_lines/_add_watermark`：CJK 只认真实中文字体文件，没有则切 ASCII 文案并记 `language:"en"`；失败**抛异常**；返回 `(img, meta)`；小图自动缩字号/折行；`annotation.perFile` 记录每图实际文字/语言/行数/bbox/字号 | `test_19`（字体不可用 → 退 2、目录为空、无回执）、`test_20`（正常/小图折行/ASCII 回退）、Node `mixed 渲染…` 检查标注区像素确实是深色底条（不是只写字段） |
| 2 | P1 | 先发布无水印图，整组输出无提交边界 | **部分采纳**：全部产物（含水印后的图）在内存备齐 → 同目录临时文件 → 逐个 `os.replace`，回执最后提交；失败在临时阶段中止；不再先写无水印图。**不可变运行目录/指针切换本轮不做**（会改所有消费者的固定路径），文档 §11.7 明确「非多文件事务，强杀/断电仍可能混杂」 | `run_render` + `_publish_group`；`test_19` 断言失败后目录为空（无临时文件残留） | `test_19`、`test_08`（一次成功运行后各文件哈希与回执一致） |
| 3 | P1 | 复用目录带回旧分区文件 | 采纳 | 渲染器：成功切到 solid/flat 后清掉本次没产出的 `preview_zones*.png`/`zones.json`；`charm.mjs:collectOutputs`：`previewZones`/`zonesJson` 只在**本轮 `finish.json.outputs` 列出且哈希一致**时返回路径 | `test_15`（mixed→solid 旧派生物消失）、Node `mixed 渲染…`（同目录再跑 hasl，`zones.json` 等被移除、回执 `finish.watermark=null`） |
| 4 | P1 | `flat` 不能证明保留的是上游平涂 | 采纳（Node 存来源清单 + Python 校验） | `charm.mjs`：design 阶段成功后写 `upstream_previews.json`（`designSha256` + 三图 sha256 + `writtenAt`）；渲染器 flat：designSha/三图 sha 任一不符 → 退 2；无清单 → 字节保留但 `legacySource:"unverified"` + `legacyWarning`；相符 → `legacySource:"upstream-design-stage"` | `test_16`（相符/篡改/无清单三条路径）、完整 e2e `out/e2e-flat`：`legacySource=upstream-design-stage` 且 `render` 阶段 0 |
| 5 | P1 | 无邻接永远落不到 `base`（`tot_ring` 先被 max(…,1)） | 采纳 | `finish_zones.py` v2.2：用 `raw_total`（可见邻接计数之和）；`raw_total==0 → role="base"`；平票顺序 `TIE_BREAK=("silk","pale","copper")` 写入回执 | `test_03`（孤岛 base=osp / 默认 enig）、`test_06`（平票固定 silk） |
| 6 | P1 | 显式分区实际后到优先，与文档相反 | 采纳 | `render_side`：`claimed` 只记录显式认领；第一个显式覆盖 auto，之后只吃未认领金属 | `test_13`（两个重叠分区 → 只剩先出现的 hasl） |
| 7 | P1 | 「最终画面实际使用的工艺」口径不成立（被丝印/钻孔遮住也算） | 采纳 | 回执拆开：`finishesUsed`（分配） / `visibleFinishesUsed`（`gold>0.5 & silk<0.5 & hole<0.5`） / `visibleAreaMm2`；制造与水印判定按分配集合（保守）；`appearance` 按可见集合 | `test_14`（第二工艺全在白油下：`finishesUsed={hasl,osp}`、`visibleFinishesUsed=[hasl]`、`appearance=single`、仍打水印）；`test_08` 每工艺 `visibleAreaMm2<=areaMm2` |
| 8 | P1 | auto + 显式覆盖后报告内部不自洽（旧 roles/components/mainComponent） | 采纳 | `_effective_report`：按最终 labels 重算工艺面积/占比/可见面积/连通块数、roles 为「自动角色图 × 最终标签」交集；`overridden`、`explicitZones`、`automatic`（覆盖前自动报告原样保留）；`mainComponent` 被切分时 `finish:null`+`split`；schema 升 `finish-zones/2` | `test_14`（`overridden=true`、`automatic.zones={hasl}`、osp 的 pad 角色=与最终 OSP 的交集面积、roles 和=工艺面积）；`test_08` 全工艺 roles 交点自洽 |
| 9 | P1 | 文档把「单一 finish / 工厂能力 / 可下单」混成一个结论；「另有沉银沉锡…」无据 | 采纳 | `docs/research/jlc-finish-mixing.md` **整篇重写**：证据分级（逐字原文 / 要点转述 / 辅助），E1 不再引用未核实的能力表细节；删除「只有一种合法形态」「只能做两块板」「常规开放的工艺」等排他表述；新增回执字段 `finishPolicyConformance` / `manufacturerCapability:"unverified"` / `previewRepresentation`；错误提示与 ops/README/CHARM 改为「本项目约束…以下单页为准，本工具不核验工厂能力」 | 全文检索旧措辞「要可下单请用」「整板只允许一种工艺」仅剩 Round 1 快照提示词 `docs/review/prompts/`（历史归档，不改）；`test_10` 断言 stderr 含「下单页为准」；charm-gate 21/21、cli-contract 25/25 复跑通过 |
| 10 | P2 | 邻接计数没用可见图层优先级；渲染器的浅色是「剩余板面」而分区器只认 `pale` 多边形 | 采纳 | `render_side` 传给 `assign` 的：`silk_vis=silk`、`copper_vis=copper*(1-silk)`、`pale_vis=board*(1-copper)*(1-silk)`；`assign` 内部再做互斥（silk>copper>pale） | `test_06`（silk 完全盖住 copper → 只数到 silk；各半 → 平票 silk）；夹具复跑结果变化（见 §3 实测） |
| 11 | P2 | `O(K·N)` 扫描 + 卷积/EDT 重复 | 采纳 | v2.2：去掉圆盘卷积，一次 `distance_transform_edt(~gmask, return_indices=True)` 同时给环距离与「最近金属块」；`finish_lut`/`role_lut` LUT 上色；不再保留未用中间量 | 舞狮女孩 495 块、centerline 166 块、最大 839×1117 全流程正常（e2e）；无独立微基准，不写未经测量的提速百分比 |
| 12 | P2 | 显式分区坐标「原点=板框左下角」不准确（实际是 design.json 原始坐标） | 采纳（兼容旧语义 + 增加新语义） | 默认 `coordinateSystem:"design"` = design.json 原始坐标（x 右、y 上、不平移）；显式 `"board-local"` 才按板框左下角平移 `(-minx,-miny)`；文档/ops/CHARM 全部改口；顺带支持 `{ext,holes}` 洞与完整顶点校验 | `test_18`（board-local 覆盖整板 → 全 tin；holes 无覆盖）、`test_17`（坏坐标/坏坐标系/空 polygons → 退 2） |
| 13 | P2 | Node 未在参数阶段拒绝 `flat + zones-file`，Python 用 `zones` 真假值判断 | 采纳 | `charm.mjs`：解析完 zonesFile 后 `finish==='flat' && zonesFile → BAD_ARGS`；渲染器用 `zpath` 是否存在判断 | Node `CLI：jlc-standard + mixed / flat + zones-file…`（dry-run 退 2 BAD_ARGS） |
| 已核查通过 | — | holes 已支持；`zonesJson` 无 width/height 合理；仅出现工艺生成高度；背面沿用挂孔坐标合理；最大块是 pad 时无 main 是既有策略 | 确认 | holes 补了校验与测试；其余不改 | `test_18`、`test_04`、`test_08` |

### B. 优化方案五项 → 落地情况

1. **分区确定性/语义收紧** → `finish_zones.py` v2.2.0：base 修复、平票写入 `tieBreakOrder`、可见互斥图层、LUT、阈值校验（`S`/阈值非有限数或负数 → `ValueError` → 退 2）、角色说明降调为「视觉启发式」；**pad 三条件**（`thick≥pad_min_mm` 且 `fill=4A/(π·thick²)≤pad_max_fill=3.0` 且 `wideShare≥0.35`，宽区域 = 半径达标像素为核、向外恢复半径的开运算近似）。`test_04` 覆盖：2mm 宽粗长线 → main；1.4mm 圆点连长细线 → main；2.4mm 圆盘 → pad。
2. **最终标签统一生成回执** → `_effective_report` + `baseFinish/effectiveFinish/finishesUsed/visibleFinishesUsed/appearance/...`；`zones.json` schema 2。`effectiveFinish` 多工艺时 `null`（`test_08`）；全覆成 OSP 时 `baseFinish=enig, effectiveFinish=osp, appearance=single, watermark=null`（`test_12`）。
3. **水印/flat 来源/产物归属可验证** → 见 #1/#2/#3/#4。GPT 建议的不可变运行目录本轮未做，边界写进 §11.7。
4. **不改随机序列的性能优化** → 逐像素着色：`_shade_metal(nx[m][:,None], …)` 只对各工艺自己的像素做 GGX/环境反射；solid 分支、RNG 调用顺序、全幅噪声未动。实测舞狮女孩 mixed 30.3 s（v1.2 同机约 37–39 s，仅量级参考；未声称接近 13 s）。旧 11 项单测（含确定性重复运行、ΔE、flat 字节不变）在 v1.3 全过；`version` 进种子导致跨版本字节不同，属预期。
5. **统一金属边界/连续候选表面** → `render_side`：`d_gold = _dist_mm(gold>0.5, S)` 只对完整金属几何求一次；每个出现工艺用同一 `d_gold` 生成候选高度（噪声仍只对该工艺生成）；`_fields()` 抽为内函数，对每种候选各自求法线/AO，再只对各自标签像素着色；`heightModel: "continuous-candidate-per-finish"`（solid: `solid-single-height`）。`test_21`：把 `_metal_height` 换成常数高度（ENIG 0 / HASL 0.25mm），在连续金属条左 ENIG 右 HASL 的**内部区域**捕获 `_shade_metal` 的 `nz`，断言 `nz>0.999`、`|nx|,|ny|<0.01`；并给出「拼接后求导」对照确实产生阶跃坡度。

## 2. Lead 自己的独立发现（在 GPT 回复前跑出，用于对照）

- **F1（P1，已修）**：v2.0 的 pad 只看 `thick_max≥1.2mm`。`centerline` 模式的 gold 是大片粗实心网格 → 166 块里 HASL `pad` 873.5mm² 占 98.2%，ENIG 只剩 3.74mm²。v2.2 用三条件修复后：ENIG 877.3mm²（main 873.5 + silk 3.7）、HASL 23.3mm²（copper）、OSP 12.4mm²（pale），e2e 实测见 §3。与 GPT 的 B1（`wideShare`）合并：只加 `wideShare` 仍会把「粗长线」（fill≈15.9）判成 pad，所以再加 `fill ≤ 3.0`。
- **F2（P2，已修）**：空 gold 时 `assign` 报告缺 `goldComponents`/`mainComponent` 键；现与正常路径同键，`test_05` 锁定。
- **F3（核查通过）**：0.2mm 间距的紧邻平行细线（一条贴 copper、一条贴 silk）→ 各归 HASL / ENIG，EDT 最近的金属块归属没有串味。
- **F4（核查通过）**：空 gold、单一大圆盘、1px 点、仅挂环、`tp=None` 均不崩；单一大圆盘→pad 且 `mainComponent=None`。
- **F5（通用性通过）**：第二张图 `test/fixtures/charm-face.png`（45mm/2 层/mask #2C4E8A）v1.3 mixed e2e：exit 0、7 阶段全 0、fabcheck `orderable=true`，`finishesUsed=[enig,hasl,osp]`（v1.2 时是 2 种；v2.2 改可见邻接与 base 后多出 OSP，属预期）。

## 3. 复跑结果（2026-12-19，worktree `pcb-auto-worktrees/finish-mixed`，分支 `feat/finish-mixed-rendering`）

| 检查 | 命令 | 结果 |
|---|---|---|
| 新单测/集成 21 项 | `vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py` | **OK，21/21**（25.1 s） |
| 旧渲染器单测 11 项 | `… -m unittest core/render/test_finish_render.py` | **OK，11/11**（32.8 s；含确定性、ΔE、flat 保留字节、非法参数） |
| Node finish 测试 7 项 | `node --test test/finish-render.test.mjs` | **pass 7 / fail 0** |
| finish 闸门 | `node scripts/check-finish-gates.js` | **exit 0**（原 17 项；v1.3 下复跑） |
| charm 闸门 | `node test/charm-gate.mjs` | **PASS 21/21**（措辞改动后复跑） |
| CLI 契约 | `node test/cli-contract.mjs` | **PASS 25/25**（措辞改动后复跑） |
| e2e 舞狮女孩 mixed | `node cli/pcb.mjs charm … --finish enig --finish-scheme mixed` | **exit 0**；stages `uv.probe..fabcheck` 全 0；`fabcheck.orderable=true`；`version=1.3.0`；`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；`outputs.upstreamPreviews/previewZones/zonesJson` 均在；`finish.elapsedMs=30304` |
| e2e 夹具脸 mixed | 同上换 `test/fixtures/charm-face.png --width 45` | **exit 0**；8 阶段全 0；`orderable=true`；`finishesUsed=[enig,hasl,osp]`；`upstreamPreviews` 有 |
| e2e 夹具脸 flat | `--finish flat` | **exit 0**；8 阶段全 0；`finish.version=1.3.0`、`legacySource=upstream-design-stage`、`legacy=true`、`outputs` 无 zones/zonesJson |

> 注：e2e 在 `worktree/out/*` 产生（git 忽略）；正式交付图另由主仓库/最终分支生成。

## 4. 遗留 / 下一轮（GPT 的 3 个待核验断言）

1. 「混配判定、可见结果、最终回执口径一致」——本轮用 `test_14`、`test_12`、`test_13` 核验了「第二工艺被丝印遮住」「全覆成单一」「重叠显式」三种；**尚未用测试覆盖**：第二工艺完全落在钻孔内、正面 ENIG 背面 HASL 的整板集合。→ 放入 Round 2 让 GPT 挑刺，Lead 补测试。
2. 「成功回执只引用本轮完整产物，标注确实存在」——`test_19`/`test_20`/Node 标注区像素检查/`test_15`/`test_16` 覆盖；中途写盘失败（`os.replace` 阶段被杀）未做故障注入，文档已声明非事务边界。
3. 「提速没改 solid 随机行为、接缝修复没抹掉真实外缘」——`test_21` 验证了内部边界无假沟槽；**未单独断言真实外缘的 HASL 圆顶仍在**（d_gold 在真实边缘归零的逻辑保留，但无测试直接量外缘法线）；solid 的 RNG 序列未动但只有旧测试（确定性/观感）保障，无 v1.2↔v1.3 solid 字节对比（版本号进种子，本就不会逐字节相同）。
