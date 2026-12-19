# Round 2 · Lead 对 GPT-6.1 Sol 对抗性审查的处置（v1.3.0 → v1.4.0）

- GPT-6.1 Sol 回复：`round-2-review.md`（2026-12-19T09:09:51+08:00，Jarvis `gpt-6.1-sol`，通道 `jarvis-responses`，用量 input 51,655 / output 14,680 tokens；快照 `a681f4a`，附 v1.3 全部新代码/测试/文档）。
- Lead 处置：12 条发现 **全部采纳**（其中 #7 只收窄描述/加诊断指标，不实现「固定物理分区栅格」；#11 只做 `F==1` 复用 fields，不做分段计时/性能矩阵）；另加 Lead 自查的 `outputs.zonesBack`、`componentStats`。产出渲染器 **v1.4.0**、分区策略仍 v2.2.0（含 `componentStats` 诊断字段）、测试 26+11+8 项、6 个闸门/契约/单测命令全过、3 条完整 e2e。

## 逐条处置

| GPT # | 严重度 | 问题 | 决定 | 落点与证据 |
|---|---|---|---|---|
| 1 | P1 | 普通 `os.replace` 异常（如目标被占用）也会新旧混杂；临时文件写完才登记，写中途失败会遗留；`test_19` 只证水印失败前不发布 | 采纳：`_publish_group` 替换前读旧字节快照；替换失败 → 按旧字节回滚（旧时不存在则删除）、清理全部临时文件；回滚失败明确报「目录可能新旧混杂」；mkstemp 后立刻登记。**强杀/断电仍不覆盖**（文档写明） | `test_22`：先跑混合产出有效旧结果，再分别注入「第 2 个替换失败」「回执（第 7 个）替换失败」→ 退 2、7 个文件字节与旧结果逐一相同、无 `.finish_*`/`.upstream_*` 残留 |
| 2 | P1 | 输入与输出重名（`--zones-file OUT/zones.json`、`--design OUT/finish.json`、`--design OUT/zones.json`）会覆盖/删除输入 | 采纳：`_collision_guard` 在任何写入/清理前检查 `--design`、`--zones-file` 是否与 7 个目标同一文件身份（规范化路径或 `samefile`）→ 退 2；`--design OUT/design.json` 仍允许 | `test_23`：三种重名各退 2 且输入字节不变、无回执；对照 `OUT/design.json` 正常成功 |
| 3 | P1 | `board-local` 平移方向反了（应 `+minx,+miny`）；`test_18` 没证非零原点、没证非空 holes | 采纳：改 `_shift_polys(polys, _bx[0], _bx[2])`；重写 `test_18`：整板平移到 (10,20)，局部多边形与等价 design 多边形**逐像素标签完全一致**；区域/洞内/洞外/区域外 4 点采样断言；并给出「旧错误方向」对照确实不命中 | `test_18` |
| 4 | P1 | `collectOutputs` 哈希校验可选：`outputs.zones={}` 就能放行；没有「本轮」身份 | 采纳：`readFinishReceipt` 校验 `outputs` 是对象、`inputSha256` 为 64 hex 且等于同目录 `design.json` 哈希；`verified(name,key)` 要求条目为对象、`file===name`、`sha256` 为 64 hex 且等于磁盘字节；主预览 front/back/real 同样按哈希（缺回执/坏 JSON 时主预览退回存在性检查）；导出 `collectOutputs` 供测试 | Node `collectOutputs：缺摘要/错文件名/坏 JSON/设计哈希不符/旧回执…`：合法回执全收；`{}`/缺条目/错文件名/非 64 hex/哈希不符/设计哈希不符/坏 JSON/回执缺失逐项拒收 |
| 5 | P2 | `upstream_previews.json` 非原子写、吞异常留旧清单、只查存在性 | 部分采纳：design **重跑前**先删旧清单；写清单用同目录临时文件 + `renameSync` 原子替换；三图须存在且 `mtimeMs` 不早于本阶段开始（−2s 容差），否则不背书；任意失败 → 撤掉旧清单并记 `warnings[]` 的 `UPSTREAM_MANIFEST`；e2e `warnings=[]` 正常。**未做**：调用前隔离旧三图再要求上游重建（上游 design 可能不重写 back/real，属上游行为），mtime 只是启发式 | `charm.mjs`；e2e 三条均 `warnings=[]`；v1.4 夹具脸 `flat` e2e：`legacySource=upstream-design-stage` |
| 6 | P2 | solid 零金属/全被丝印遮住仍报 `[enig]`；微小可见面积被面积舍入抹掉 | 采纳：`render_side(..., solid_stats)` 按原始像素计数 `assignedPx/visiblePx`；`used_alloc/used_vis` 由整数计数决定（不再往集合里塞 base）；`_effective_report` 的 `used/vis_used` 改由 `cnt>0`/`vcnt>0` 决定 | `test_24`：空金 solid → `finishesUsed=[]`, `visibleFinishesUsed=[]`, `effectiveFinish=null`, `appearance=none`；金全被白油盖住 → `finishesUsed=[enig]`, `visibleFinishesUsed=[]`, `appearance=none`。`test_25`：S=56、4×4 像素 enig + 1 像素 osp 可见 → osp `visibleAreaMm2=0.0`（舍入）但 `visibleFinishesUsed=["osp"]` |
| 7 | P2 | 「矩形焊盘才算 pad」描述过宽；1.25×3.6mm 长矩形 fill≈3.67 不命中；环形/C/L/十字形不命中；跨栅格尺度翻转 | 采纳文档收窄 + 诊断：§11.3 改称「紧凑宽金属」，列出长矩形/环形/C/L/十字形/细长带孔不保证命中并给连续近似公式；`componentStats` 逐块给 `thickMm/fill/wideShare`（原始未舍入值参与判定）；写明跨尺度阈值附近可能翻转。**不实现**固定物理分区栅格（超出本轮范围，作为后续方向） | `test_04`（`componentStats` 断言 thick≥1.2、fill≤3.0、wideShare<0.35）；卫片 `finish_zones.py` v2.2.0 |
| 8 | P2 | 最近块 EDT 改变「每块外扩环内计数」语义（密集平行线时中间丝印只计给更近的块） | 采纳：作为**产品语义选择**保留（性能/简单），文档 §11.3 明说这是对「每块外扩环」的 Voronoi 近似及影响；加竞争邻域测试 | `test_26`：左线 x=10..11、右线 x=13..14、中间丝印 x=12（1px）→ 丝印只计给更近的右线（silk），左线落 base；两线均 enig |
| 9 | P2 | `test_04` 圆点连长线用 r=8px 圆（直径 1.6mm）且 fill≈3.72 已过不了 fill，未独立证 wideShare | 采纳：实测找到固定夹具——r=7px 圆（直径 1.4mm）+ 横 50px、竖 110px 的 2px 细线：`thickMm=1.414 ≥1.2`、`fill=2.795 ≤3.0`、`wideShare=0.339 <0.35` → 默认 `main`（enig）；仅 `wide_share_min=0.0` → `pad`（hasl）。删掉 wideShare 条件该断言必失败 | `test_04` 新增段 |
| 10 | P2 | 水印字号缩小但 pad 没缩、布局循环与实际绘制行距不一致 | 采纳：重写 `_add_watermark` 的布局——单一 `layout(fs, font)` 返回 pad/gap/可用宽/行/bbox/宽高/是否放下，循环与最终绘制用同一份 `lay` | `test_20` 新增 900×96 宽矮图（初始字号下 pad 过大，须缩小后才能放下）通过 |
| 11 | P2 | 性能不能由逐像素着色推出（F 种工艺 F+1 次全幅 `_fields`）；test_21 只锁特定回归 | 部分采纳：`len(cand_height)==1` 时复用已算出的 `(nx,ny,nz,ao)`；文档把 elapsedMs 标为「发布前处理耗时」不承诺提速；`test_21` 保留为「常数高度拼接回归」并说明真实噪声下两侧法线差异属材质微表面而非假沟槽（§11.5）。**未做**分段计时/峰值内存/性能矩阵 | 代码 `render_side` 混合着色分支；§11.5、§11.7、§11.8 |
| 12 | P2 | 测试环境依赖（test_20 硬断言 zh-CN）、test_16 用 JSON 冒充 PNG、回滚命令写 `--finish solid` 非法、elapsedMs 文档说含写盘、验证清单仍写 20 项、查证文档外推过强 | 采纳：`test_20` 三条路径全部显式 mock `_load_font`（CJK 可用 / 仅 ASCII / 全部不可用抛异常），不依赖宿主机字体；`test_16` 改用 Pillow 生成的真 PNG；§11.9 回滚命令改为 `--finish <...> --finish-scheme solid`；`elapsedMs` 文档注明为发布前耗时；测试数改 26/8；`docs/research/jlc-finish-mixing.md` 结论改为「依据已查页面本项目保守采用 + 项目推论」，分开直接引文与推论，删「整单一种、整板统一」绝对表述与「只能做两块板」类说法 | 代码与文档；`test_16`、`test_20` |

### 核查通过（GPT 确认、Lead 不改）

- 分配集合 `labels>=0` ↔ `gold>0.5`（含丝印/孔遮挡）与文档一致；`_rasterize`/孔掩膜是二值，所以 `silk<0.5` 与渲染 `w_gold>0` 等价（不存在灰度覆盖率反例）。
- `flat` 重复执行：上次 charm flat 未改三图字节、清单仍匹配，再执行 flat 应继续成功。
- 角色交集面积与纯显式 `roles=[]` 的语义已由 `roleSemantics` 区分；小量舍入差不要求浮点展示值绝对相等。
- 「无邻接→base」仅在 ring/pad/main 之后；最大块无邻接仍是 main。
- 内部材质边界用统一 `d_gold` 是模型设计目标；固定遍历顺序不意味着改变分区后噪声不变（`salt` 含 `zones_sha`，显式分区变化会改种子）。

## Lead 复核（v1.4.0，2026-12-19，worktree）

| 检查 | 结果 |
|---|---|
| `python -m unittest core/render/test_finish_zones.py` | **26/26 OK**（32.2 s） |
| `python -m unittest core/render/test_finish_render.py` | **11/11 OK**（35.4 s） |
| `node --test test/finish-render.test.mjs` | **8/8 pass**（12.4 s） |
| `node scripts/check-finish-gates.js` | **exit 0** |
| `node test/charm-gate.mjs` | **PASS 21/21** |
| `node test/cli-contract.mjs` | **PASS 25/25** |
| e2e 舞狮女孩 mixed | exit 0；8 阶段全 0；`fabcheck.orderable=true`；`v1.4.0`；`finishesUsed=visibleFinishesUsed=[enig,hasl,osp]`；ENIG 104.536（main 98.096+silk 6.44）/ HASL 300.158（ring 2.101+copper 298.057）/ OSP 38.881（pale）；总 443.575mm²（495 块）；`elapsedMs=32270`；`warnings=[]`；`outputs` 含 `previewZonesBack`；front bbox `[324,1069,831,1106]` fontPx 18 lines 1，real lines 2 fontPx 9 |
| e2e 夹具脸 mixed | exit 0；`finishesUsed=[enig,hasl,osp]`（ENIG 6.111 main / HASL 21.195 ring+copper / OSP 0.903 pale）；总 28.209mm²；`elapsedMs=19981`；`warnings=[]` |
| e2e 夹具脸 flat | exit 0；`v1.4.0`；`legacySource=upstream-design-stage`；`outputs` 无 zones 系列；`warnings=[]` |

## 遗留（Round 3 候选）

1. 不可变运行目录 + 指针切换（真正的事务性多文件发布）未做；强杀/断电窗口仍在。
2. `upstream_previews.json` 的 freshness 用 mtime 启发式（−2s 容差）；更严格做法是 design 前隔离/重命名旧三图。
3. 分区跨栅格尺度翻转未用固定物理栅格解决；`pad` 仍是视觉启发式，非 DFM。
4. 无分段计时/峰值内存/性能矩阵；只做了一次 `F==1` 复用优化。
5. e2e 图仍在 worktree `out/`（git 忽略）；需把最终交付图复制到主仓库 `out/` 或文档 `docs/media/`。
