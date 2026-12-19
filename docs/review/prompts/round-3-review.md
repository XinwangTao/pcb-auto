# Round 3 · 请 GPT-6.1 Sol 做「第二轮对抗性审查」：你 Round 2 的 12 条意见已被采纳并落成 v1.4.0

你是 **GPT-6.1 Sol**。Round 1 你审了 v1.2（快照 `51b983c`）并给 13 条意见 + 5 项优化；Lead 实现为 v1.3.0（提交 `a681f4a`）。Round 2 你对抗性审查了 v1.3（`a681f4a`）并给 12 条意见（`round-2-review.md`）；Lead 逐条实现为 **v1.4.0**（提交 `a40cb24`，分支 `feat/finish-mixed-rendering`）。**本轮再请你做对抗性审查**：v1.4 的修复是否真的成立、有没有引入新 bug、测试是否还是假阳性、剩余局限是否已如实写清。你没有文件系统/执行工具，全部上下文在本 prompt；不要臆造行号。中文作答。

## 你 Round 2 的 12 条 → Lead 的处置（逐条，详见下方 attachments 的 round-2-decision 摘要）

| 你 # | 处置 | 落点/测试 |
|---|---|---|
| 1 [P1] 普通 replace 异常也混杂；临时文件写完才登记 | 采纳：`_publish_group` 替换前读旧字节快照；任一 `os.replace` 失败 → 已替换文件按旧字节恢复、旧时不存在的删除、清全部临时文件；回滚失败报「目录可能新旧混杂」；mkstemp 后立刻登记。强杀/断电窗口仍不覆盖（文档写明） | `test_22`：先跑混合得有效旧结果，分别注入第 2 个替换失败、回执（第 7 个）替换失败 → 退 2、7 个文件字节与旧结果逐一相同、无 `.finish_*` 残留 |
| 2 [P1] 输入与输出重名会覆盖/删输入 | 采纳：`_collision_guard` 在任何写入/清理前检查 `--design`、`--zones-file` 与 7 个目标是否同一文件身份（规范化路径或 samefile）→ 退 2；`--design OUT/design.json` 仍允许 | `test_23`：三种重名各退 2 且输入字节不变、无回执；对照 OUT/design.json 成功 |
| 3 [P1] board-local 平移方向反了；test_18 没证非零原点/非空 holes | 采纳：`_shift_polys(polys, _bx[0], _bx[2])`；重写 `test_18`：整板平移到 (10,20)，局部多边形与等价 design 多边形逐像素标签相等；区域/洞内/洞外/区域外 4 点采样；附旧方向对照 | `test_18` |
| 4 [P1] collectOutputs 哈希校验可选、无本轮回执身份 | 采纳：`readFinishReceipt` 校验 outputs 是对象、`inputSha256` 为 64 hex 且等于同目录 design.json 哈希；`verified(name,key)` 要求条目为对象、`file===name`、`sha256` 为 64 hex 且等于磁盘字节；主预览 front/back/real 同样按哈希；缺回执/坏 JSON 时主预览退回存在性；导出 `collectOutputs` | Node `collectOutputs：…`：合法回执全收；`{}`/缺条目/错文件名/非 64 hex/哈希不符/设计哈希不符/坏 JSON/回执缺失逐项拒收 |
| 5 [P2] manifest 非原子写、吞异常留旧清单、只查存在性 | 部分采纳：design 重跑前先删旧清单；写清单临时文件 + rename 原子替换；三图须存在且 mtime ≥ 本阶段开始 −2s；任意失败撤旧清单并 `warnings[]` 记 `UPSTREAM_MANIFEST`。**未做** design 前隔离/重命名旧三图（上游可能不重写 back/real），mtime 是启发式 | `charm.mjs`；e2e 三条 `warnings=[]` |
| 6 [P2] 零金属/零可见/微小面积报错集合 | 采纳：`render_side(..., solid_stats)` 原始像素计数 assignedPx/visiblePx；集合由整数计数决定，不再往集合里塞 base；`_effective_report` 的 used/vis 由 cnt>0/vcnt>0 | `test_24`（空金 → `[]/[]/eff null/none`；全被白油盖住 → `[enig]/[]/appearance none`）、`test_25`（S=56，1 像素 OSP 可见：面积显示 0.0 但计入 visibleFinishesUsed） |
| 7 [P2] 「矩形焊盘才算 pad」描述过宽；跨尺度翻转 | 文档收窄为「紧凑宽金属」，列出长矩形/环形/C/L/十字形/细长带孔不保证命中 + 连续近似公式 + 跨尺度可能翻转；`componentStats` 逐块 thick/fill/wideShare（未舍入值参与判定）。**未做**固定物理分区栅格 | `test_04` 断言 componentStats；§11.3 |
| 8 [P2] 最近块 EDT 改变「每块外扩环」语义 | 采纳为产品语义：文档 §11.3 明说 Voronoi 近似及密集并行线影响；加竞争邻域测试 | `test_26`：左线 10..11、右线 13..14、中间丝印 12 → 丝印只计给更近的右线（silk），左线落 base |
| 9 [P2] test_04 没独立证 wideShare | 采纳：固定夹具 r=7px 圆（直径 1.4mm）+ 横 50px、竖 110px 的 2px 细线：thick=1.414、fill=2.795、wideShare=0.339 → 默认 main(enig)；仅 `wide_share_min=0.0` → pad(hasl) | `test_04` 新增段 |
| 10 [P2] 水印 pad 不随字号缩、循环与绘制行距不一致 | 采纳：单一 `layout(fs, font)` 返回 pad/gap/可用宽/行/bbox/宽高/fits，循环与最终绘制用同一份 lay | `test_20` 新增 900×96 宽矮图（初始字号 pad 过大，须缩小后放下） |
| 11 [P2] 性能不能由逐像素着色推出；test_21 只锁特定回归 | 部分采纳：`len(cand_height)==1` 复用已算出的 nx/ny/nz/ao；文档把 elapsedMs 标为发布前耗时、不承诺提速；§11.5 说明真实噪声下两侧法线差异是材质微表面而非假沟槽。**未做**分段计时/峰值内存/性能矩阵 | `render_side`；§11.5/11.7/11.8 |
| 12 [P2] 测试环境依赖、test_16 用 JSON 冒充 PNG、回滚命令非法、elapsedMs 文档、20 项旧数、查证文档外推过强 | 采纳：test_20 三条路径全 mock `_load_font`（CJK 可用/仅 ASCII/全不可用抛异常）；test_16 用 Pillow 生成真 PNG；回滚命令改 `--finish <...> --finish-scheme solid`；elapsedMs 注明发布前；测试数 26/8；查证文档改「依据已查页面本项目保守采用 + 项目推论」，分开直接引文与推论 | 代码/文档/测试 |

Lead 另外做的：`outputs.zonesBack`（背分区图元数据）；`componentStats` 写进 zones 报告；`render_side` 混合着色 `F==1` 复用 fields。

**Lead 复跑（v1.4.0，2026-12-19，worktree）**：`test_finish_zones.py` 26/26 OK（32.2s）；`test_finish_render.py` 11/11 OK（35.4s）；`node --test test/finish-render.test.mjs` 8/8 pass（12.4s）；`check-finish-gates.js` exit 0；`charm-gate.mjs` 21/21；`cli-contract.mjs` 25/25。e2e 舞狮女孩 mixed：exit 0、8 阶段全 0、`fabcheck.orderable=true`、`v1.4.0`、`finishesUsed=visibleFinishesUsed=[enig,hasl,osp]`、ENIG 104.536（main 98.096+silk 6.44）/HASL 300.158（ring 2.101+copper 298.057）/OSP 38.881（pale）、总 443.575mm²（495 块）、`elapsedMs=32270`、`warnings=[]`、`outputs` 含 `previewZonesBack`、front bbox `[324,1069,831,1106]` fontPx 18 lines 1、real lines 2 fontPx 9。夹具脸 mixed：exit 0、`[enig,hasl,osp]`（6.111 main / 21.195 ring+copper / 0.903 pale）、总 28.209mm²、`elapsedMs=19981`、`warnings=[]`。夹具脸 flat：exit 0、`legacySource=upstream-design-stage`、outputs 无 zones 系列、`warnings=[]`。

## 你要交付的（严格按此结构，中文）

### A. 对抗性审查发现（按严重度排序；有真问题才写，至少尝试 6 条攻击点，核查通过的也写）
每条：`[P0/P1/P2 或 核查通过] 文件:函数/行为` → **反例/触发条件** → **为什么是问题（后果）** → **建议修法（具体到代码/伪代码/断言）**。
重点攻击面：
- **回滚到底成不成立**：`_publish_group` 的 `originals` 快照在「目标是一个目录」「目标是只读文件」「回滚时 `os.replace` 又失败」「`originals` 读取本身 OSError」时是否正确；回滚时旧文件不存在就 `os.unlink(path)`——若 `os.replace` 在第 N 次失败前已成功替换第 1..N-1 个，回滚顺序 reversed(replaced) 是否会把刚回滚的文件再删错；`_PublishError(rolled_back=True)` 在「读旧文件 OSError」时被抛出但实际还没做任何替换——调用方 stderr 说「已回滚」是否准确；`run_render` 的 `except _PublishError as e: return _die("发布失败（%s）…" % e)` 把 e 格式化后是否丢掉了 `rolled_back=False` 的「目录可能混杂」完整信息；**发布成功后**的旧派生物 `os.unlink` 清理失败被 `except OSError: pass` 吞掉——此时 solid 结果里可能残留旧的 `zones.json`，`collectOutputs` 虽按回执拒收，但 `charm.json.outputs.zonesJson` 为 null 而目录里仍有旧 `zones.json`，用户/下一次 `--zones-file` 会怎样；`test_22` 的 `flaky` 用 `os.path.dirname(os.path.abspath(dst)) == str(out)` 判定目标是否属于本目录——`out` 是 `Path`，`str(out)` 与 abspath 在 Windows 大小写/分隔符下是否一致、是否可能误计数回滚里的 `mkstemp` 替换（回滚用 `os.replace(rtmp, path)` 也匹配 `dirname(dst)==out`，会被 `flaky` 计数并可能再次触发失败，测试是否其实没走到回滚？）。
- **冲突保护**：`_collision_guard` 在 `zpath` 为相对路径时用 `os.path.abspath(zpath)`（相对 cwd）——而 `zpath` 的校验 `os.path.isfile(zpath)` 也在 cwd 下，一致吗？`--design` 经 `abspath` 但未 `realpath`：符号链接/junction 目录别名下 `normcase(abspath)` 不同，`samefile` 两者都存在时能抓住，但如果目标是尚不存在的文件（例如 `OUT/finish.json` 还不存在，而 `--design` 是指向即将成为它的符号链接）呢？`--design OUT/zones.json` 在冲突检查前已被 `Path(design_path).read_bytes()` 与 json 解析——若它恰好既是合法 design 又是将来输出，检查会拦；但 `--finish flat` 分支的 `upstream_previews.json` 不在 `RENDER_TARGETS` 里，`--design OUT/upstream_previews.json` 会不会在 flat 成功后被 `os.replace` 覆盖？`--zones-file OUT/upstream_previews.json` 呢？`_collision_guard` 只查 `--design`、`--zones-file`，没查其他输入（没有其他输入）；`OUT/finish.json` 是目录时 `os.path.exists`+samefile 行为。
- **board-local**：`_shift_polys` 对 dict `holes` 的平移是否也正确（test_18 用了非空 holes 的 dict）；`_bx` 来自 `_board_bounds(d)` 对 `d["board"]` 的 ext——若 `d["board"]` 为空 `_bx=(0,0,0,0)` 而 `tp` 用 `minx/maxy` 已在更早处 `_board_bounds` 抛错退 2；`holes` 在 `_rasterize` 的实现是 even-odd 还是 nonzero？多边形带 holes 时 `_rasterize` 是否真的挖洞（测试只测了一个圆角矩形的矩形洞）。
- **collectOutputs**：`readFinishReceipt` 要求 `inputSha256` 匹配同目录 `design.json`——如果 out-dir 里的 `design.json` 被后续阶段（如 flat 之后手动改）改动了，`previewFront` 等主预览会变 null，`charmOp` 的 `outputs.previewFront` 变成 null 而文件仍在，`charm.json` 的 `ok:true` 是否还成立？这是误杀还是应然？`collectOutputs` 对 `zones.json` 校验 `ent.sha256` 是 64 hex——`zones.json` 的 `outputs.zonesJson` 由 `_meta_doc` 生成，是 `{file, sha256, bytes}`，OK；但 `outputs.zones`（前分区图）是 `_meta_doc(fname, data, zi)` 带 width/height，`ent.file` 是 `preview_zones.png`——OK。`SHA256_HEX_RE` 允许大写（实际小写）。`collectOutputs` 在 `finish.json` 缺失但 `preview_zones.png` 存在时返回 null（预期）；但**没有 finish.json 时**主预览 `main()` 退化为 `p(name)` 存在性——若目录里是上一轮拟真渲染留下的 `preview_front.png` 而没有 `finish.json`，`collectOutputs` 会把这些旧图当本轮主预览收集并放进 `charm.json.outputs`；`ok:true` 时 cham 的 stages 里 render 没有成功（缺 finish.json），这种情况可能吗（render 阶段校验产物含 finish.json，所以成功路径不会；失败路径不 collectOutputs）？
- **零金属/全遮挡**：`solid_stats[side]` 的 `visiblePx` 在 `labels is not None` 时是 None（只有 solid 无 zones 才写）——但函数参数 `solid_stats` 在 mixed 路径不被写，`run_render` 的 `if not report:` 只对 report 为空时用 `solid_stats`；mixed 且 report 为 `{}`？`report` 在 `render_side` 里 `report[side]=...`，所以 mixed 一定有 report。`finish_id == "flat"` 走单独分支不在 `solid_stats`。`used_alloc = []` 时 `receipt["material"] = materials[finish_id]`——`_mat_ids = list(used_alloc) + ([finish_id] if ...)` 仍含 base，OK；但 `finishesUsed=[]` 时 `feasibility` = `single_finish_preview`、`previewRepresentation` = `single-finish-preview`、`appearance` = `none`——这个组合自洽吗（零金属却说 single_finish_preview）？
- **v1.4 新引入的问题**：`solid_stats` 参数加进 `render_side` 签名——`test_finish_render.py` 或外部调用旧签名的调用者（如测试 mock）是否会因多了可选参数而破坏（可选参数在尾部，默认 None，OK？）；`_fields` 复用 `if len(cand_height)==1: nxc..=nx,ny,nz,ao`——当 `cand_height` 只有 1 种但 `labels` 里出现 `METAL_IDS` 之外（不可能）或该工艺像素全被丝印遮住（w_gold=0）时，混合着色分支只在这一种工艺上着色，与 solid 时的 `gold_col=_shade_metal(nx,...)` 是否等价（solid 的 `ao` 与 `nz` 是同一 `h` 场，等价）；`labels is None` 时 `cand_height` 未定义，但 mixed 分支只在 `labels is not None` 进入；`h_gold_ref` 只在 `labels is not None` 分支用到 `cand_height`，`labels is None` 时 `h_gold_ref` 未定义但也不被引用？请查代码实际变量流。
- **wideShare 夹具**：`r=7px 圆 + 横 50px + 竖 110px 的 2px 线` 的 `wideShare=0.339` 是在 `S=10` 下测的固定值；改 `S` 或平移 1px 后这个夹具的数值是否稳定（`fill`/`wideShare` 对奇偶对齐的敏感）；`test_04` 的 `thickMm=1.414` 是 `round(1.414,3)` 的展示值——断言用 `>=1.2` 用的是舍入后的值，是否可能把 1.1996 舍入成 1.200 而误过？`componentStats` 的 `fill/wideShare` 也是 round 后的展示值，是否应保留原始值或更多位？
- **诚实性/协议**：本轮是否有「未采纳但被写成采纳」的项；`docs/finish-rendering.md §11` 是否还有什么承诺与 v1.4 代码不符；`round-2-decision.md` 里有没有事实错误（如「7 个文件」数量、`test_22` 注入点）。

### B. Lead 下一步该做的（最多 3 项，按性价比；如果只剩 P2/无法在合理时间内解决，请明说并建议记为已知局限）

### C. 你希望 Lead 在 Round 4 核验的 3 个断言（若你认为已收敛，请明确说「可以收敛」，并写出收敛判据）

---

## 附件（commit `a40cb24`，v1.3.0 `a681f4a` → v1.4.0 `a40cb24` 的 diff + 当前测试结果）

### 附件 1：`core/render/finish_render.py` 的 diff（a681f4a → a40cb24）

```diff
diff --git a/core/render/finish_render.py b/core/render/finish_render.py
index ebb3323..0beb1ab 100644
--- a/core/render/finish_render.py
+++ b/core/render/finish_render.py
@@ -53,7 +53,7 @@ import tempfile
 import time
 from pathlib import Path
 
-VERSION = "1.3.0"
+VERSION = "1.4.0"
 RENDERER = "finish_render.py"
 DEFAULT_MASK = "#2C4E8A"
 BG_SRGB = (247, 246, 242)
@@ -246,36 +246,42 @@ def _add_watermark(img, cjk_text=WATERMARK_TEXT, ascii_text=WATERMARK_TEXT_ASCII
             raise RuntimeError("找不到任何可用字体（中文或 ASCII）来绘制必需的水印")
     layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
     dr = ImageDraw.Draw(layer)
-    pad = max(3, fs // 2)
-    edge = max(1, W // 100)
-    max_text_w = max(8, W - 2 * edge - 2 * pad)
-
-    def layout(fnt):
-        lines = _wrap_lines(dr, text, fnt, max_text_w)
-        boxes = [dr.textbbox((0, 0), ln, font=fnt) for ln in lines]
-        widths = [b[2] - b[0] for b in boxes]
-        heights = [b[3] - b[1] for b in boxes]
-        return lines, boxes, widths, heights
-
-    lines = boxes = widths = heights = None
-    while True:
-        lines, boxes, widths, heights = layout(font)
-        block_h = sum(heights) + max(0, len(lines) - 1) * 1
-        if (max(widths) <= max_text_w and block_h + 2 * pad <= H) or fs <= 6:
-            break
+    edge_x = max(1, W // 100)
+    edge_y = max(1, H // 100)
+    avail_h = H - 2 * edge_y
+
+    def layout(fs_cur, fnt):
+        """返回该字号下的完整布局（pad/gap/宽高都由这一处算，判定与绘制用同一份结果）。"""
+        pad_ = max(2, fs_cur // 2)
+        gap_ = max(1, fs_cur // 8)
+        max_w_ = max(8, W - 2 * edge_x - 2 * pad_)
+        lines_ = _wrap_lines(dr, text, fnt, max_w_)
+        boxes_ = [dr.textbbox((0, 0), ln, font=fnt) for ln in lines_]
+        widths_ = [b[2] - b[0] for b in boxes_]
+        heights_ = [b[3] - b[1] for b in boxes_]
+        block_w_ = max(widths_)
+        block_h_ = sum(heights_) + gap_ * max(0, len(lines_) - 1)
+        fits_ = (block_w_ <= max_w_) and (block_h_ + 2 * pad_ <= avail_h)
+        return {"fs": fs_cur, "pad": pad_, "gap": gap_, "lines": lines_, "boxes": boxes_,
+                "widths": widths_, "heights": heights_, "blockW": block_w_, "blockH": block_h_, "fits": fits_}
+
+    lay = layout(fs, font)
+    while not lay["fits"] and fs > 6:
         fs -= 1
         font, ok = _load_font(fs, cjk)
         if not ok or font is None:
             raise RuntimeError("水印字体在缩小到 %d px 时不可用" % fs)
-    lines, boxes, widths, heights = layout(font)
-    gap = max(1, fs // 8)
-    block_w = max(widths)
-    block_h = sum(heights) + gap * max(0, len(lines) - 1)
-    if block_w > max_text_w or block_h + 2 * pad > H:
-        raise RuntimeError("水印文字放不进画幅 %dx%d（块 %dx%d）" % (W, H, block_w + 2 * pad, block_h + 2 * pad))
-    x1 = W - edge
+        lay = layout(fs, font)
+    if not lay["fits"]:
+        raise RuntimeError("水印文字放不进画幅 %dx%d（%d 行，块 %dx%d，字号 %d）"
+                           % (W, H, len(lay["lines"]), lay["blockW"] + 2 * lay["pad"], lay["blockH"] + 2 * lay["pad"], fs))
+    pad = lay["pad"]
+    gap = lay["gap"]
+    lines, boxes, widths, heights = lay["lines"], lay["boxes"], lay["widths"], lay["heights"]
+    block_w, block_h = lay["blockW"], lay["blockH"]
+    x1 = W - edge_x
     x0 = max(0, x1 - block_w - 2 * pad)
-    y1 = H - max(1, H // 100)
+    y1 = H - edge_y
     y0 = max(0, y1 - block_h - 2 * pad)
     dr.rectangle([x0, y0, x1, y1], fill=(20, 24, 34, 178))
     cy = y0 + pad
@@ -664,12 +670,17 @@ def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
     vis = visible_mask if visible_mask is not None else (labels >= 0)
     roles_mod = _zones_mod if (_zones_mod is not None and hasattr(_zones_mod, "ROLE_ORDER")) else None
     rows = []
+    used = []
+    vis_used = []
     for i, fid in enumerate(METAL_IDS):
         m = labels == i
         cnt = int(m.sum())
         if cnt == 0:
             continue
         vcnt = int((m & vis).sum())
+        used.append(fid)
+        if vcnt > 0:
+            vis_used.append(fid)
         row = {"finish": fid, "areaMm2": round(cnt / (S * S), 3), "share": round(cnt / max(1, total), 4),
                "visibleAreaMm2": round(vcnt / (S * S), 3),
                "components": _cc_count(m)}
@@ -720,8 +731,6 @@ def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
                "explicitZones": [{"finish": z["finish"], "name": z["name"],
                                   "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones or []],
                "roleSemantics": "纯显式分区：没有自动角色；roles 为空数组"}
-    used = [r["finish"] for r in rows]
-    vis_used = [r["finish"] for r in rows if r["visibleAreaMm2"] > 0]
     rep["finishesUsed"] = used
     rep["visibleFinishesUsed"] = vis_used
     return rep
@@ -731,7 +740,7 @@ def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
 # 单面渲染
 # ─────────────────────────────────────────────────────────────────────────────
 def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid", zones=None, report=None,
-                zone_maps=None, aux=None):
+                zone_maps=None, aux=None, solid_stats=None):
     """渲染一面，返回 (H, W, 3) float32 sRGB 0..1。
 
     scheme="solid" 且 zones 为空时与 v1.0 同一算法（整面单一工艺，VERSION 进种子）；
@@ -789,7 +798,8 @@ def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid",
             for z in zones:
                 polys = z["polygons"]
                 if z.get("coordinateSystem") == "board-local":
-                    polys = _shift_polys(polys, -_bx[0], -_bx[2])
+                    # board-local 原点 = 板框左下角 (minx, miny)；换到 design 坐标要加回去
+                    polys = _shift_polys(polys, _bx[0], _bx[2])
                 zm = _rasterize(polys, W, H, tp) > 0.5
                 cand = zm & metal_mask
                 apply = cand & (~claimed)
@@ -804,6 +814,11 @@ def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid",
         if aux is not None:
             aux[side] = (board_solid.copy(), hole.copy())
 
+    if solid_stats is not None and labels is None:
+        # solid：没有分区报告，但集合判定仍必须来自真实像素计数（零金属/全被丝印遮住/极小可见面积）
+        solid_stats[side] = {"assignedPx": int((gold > 0.5).sum()),
+                             "visiblePx": int(((gold > 0.5) & (silk < 0.5) & (hole < 0.5)).sum())}
+
     # 噪声发生器：确定性、顺序固定
     def noise(sigma, sigma_x=None):
         n = rng.standard_normal((H, W), dtype=np.float32)
@@ -915,8 +930,12 @@ def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid",
             m = labels == i
             if not bool(m.any()):
                 continue
-            hc = h_base + w_gold * cand_height[i]
-            nxc, nyc, nzc, aoc = _fields(hc)
+            if len(cand_height) == 1:
+                # 只有一种候选工艺：上面已经对同一高度场算过 fields，直接复用（不再重复高斯/梯度）
+                nxc, nyc, nzc, aoc = nx, ny, nz, ao
+            else:
+                hc = h_base + w_gold * cand_height[i]
+                nxc, nyc, nzc, aoc = _fields(hc)
             shaded = _shade_metal(nxc[m][:, None], nyc[m][:, None], nzc[m][:, None],
                                   REGISTRY[fid], aoc[m][:, None])
             gold_col[m] = shaded[:, 0, :]
@@ -1095,35 +1114,121 @@ def _json_bytes(obj):
     return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
 
 
+class _PublishError(Exception):
+    """发布阶段失败：rolled_back=True 表示已把旧文件全部恢复；False 表示回滚也失败了（目录可能处于混杂状态）。"""
+
+    def __init__(self, msg, rolled_back, detail=""):
+        super().__init__(msg)
+        self.rolled_back = rolled_back
+        self.detail = detail
+
+
 def _publish_group(out_dir, items, commit_obj, commit_name):
-    """整组发布：先把所有产物与回执写到同目录的临时文件，全部写成功后再逐个 os.replace，回执最后提交。
+    """整组发布：产物与回执先全部写到同目录临时文件，再逐个 os.replace，回执最后提交。
 
-    这保证：任何写盘失败时不会先留下「无水印的混合图」或半份产物；回执永远最后出现。
-    注意：多个文件之间不是事务——os.replace 阶段若被强杀（断电/杀进程）仍可能新旧混杂；
-    单机正常失败（磁盘满/权限/编码/水印异常）都在临时文件阶段就中止，旧回执仍然自洽。
+    替换失败时**回滚**：发布前把每个目标文件的旧字节读进内存（不存在记 None）；替换中途失败就把已替换的文件
+    按旧字节恢复（旧时不存在的删除），并清理所有残留临时文件。回滚成功抛 _PublishError(rolled_back=True)，
+    回滚本身失败抛 rolled_back=False（调用方必须明确告知目录可能混杂，不能声称旧结果完好）。
+    仍不覆盖「替换阶段被强杀/断电」——那不会进入 except；文档 §11.7 写明该边界。
     """
-    tmp_paths = []
+    targets = [(os.path.join(out_dir, name), data) for name, data in items]
+    cpath = os.path.join(out_dir, commit_name)
+    targets.append((cpath, None))  # 回执最后提交；内容单独序列化
+
+    # 旧文件快照（用于回滚）
+    originals = {}
+    for path, _d in targets:
+        try:
+            with open(path, "rb") as f:
+                originals[path] = f.read()
+        except FileNotFoundError:
+            originals[path] = None
+        except OSError as e:
+            raise _PublishError("读不到旧文件 %s，无法保证失败可回滚：%s" % (os.path.basename(path), e), True)
+
+    tmp_paths = []  # (tmp, target)
+    def cleanup_tmps():
+        for tmp, _p in tmp_paths:
+            try:
+                os.unlink(tmp)
+            except OSError:
+                pass
+
     try:
-        for name, data in items:
-            path = os.path.join(out_dir, name)
-            fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=os.path.splitext(name)[1], dir=out_dir)
+        for path, data in targets[:-1]:
+            fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=os.path.splitext(path)[1], dir=out_dir)
+            tmp_paths.append((tmp, path))  # 创建后立刻登记：写入中途失败也能被清理
             with os.fdopen(fd, "wb") as f:
                 f.write(data)
-            tmp_paths.append((tmp, path))
         fd, ctmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=out_dir)
+        tmp_paths.append((ctmp, cpath))
         with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
             json.dump(commit_obj, f, ensure_ascii=False, indent=2)
             f.write("\n")
-        tmp_paths.append((ctmp, os.path.join(out_dir, commit_name)))
-    except Exception:
-        for tmp, _p in tmp_paths:
+    except Exception as e:
+        cleanup_tmps()
+        raise _PublishError("写临时文件失败：%s: %s" % (type(e).__name__, e), True)
+
+    replaced = []
+    try:
+        for tmp, path in tmp_paths:
+            os.replace(tmp, path)
+            replaced.append(path)
+    except Exception as e:
+        # 回滚已替换的目标
+        rollback_fail = []
+        for path in reversed(replaced):
             try:
-                os.unlink(tmp)
-            except OSError:
-                pass
-        raise
-    for tmp, path in tmp_paths:
-        os.replace(tmp, path)
+                old = originals.get(path)
+                if old is None:
+                    if os.path.exists(path):
+                        os.unlink(path)
+                else:
+                    fd2, rtmp = tempfile.mkstemp(prefix=".finish_rb_", suffix=os.path.splitext(path)[1], dir=out_dir)
+                    try:
+                        with os.fdopen(fd2, "wb") as f:
+                            f.write(old)
+                        os.replace(rtmp, path)
+                    except Exception:
+                        try:
+                            os.unlink(rtmp)
+                        except OSError:
+                            pass
+                        raise
+            except Exception as e2:
+                rollback_fail.append("%s: %s" % (os.path.basename(path), e2))
+        cleanup_tmps()
+        if rollback_fail:
+            raise _PublishError("替换 %s 失败（%s: %s），且回滚失败：%s —— 目录可能新旧混杂，请不要把本次目录结果当成有效的一组。"
+                                % (os.path.basename(path), type(e).__name__, e, "；".join(rollback_fail)), False)
+        raise _PublishError("替换 %s 失败（%s: %s）；已回滚到本组发布前的状态。" % (os.path.basename(path), type(e).__name__, e), True)
+
+
+RENDER_TARGETS = ("preview_front.png", "preview_back.png", "preview_real.png",
+                  "preview_zones.png", "preview_zones_back.png", "zones.json", "finish.json")
+
+
+def _same_file(a, b):
+    """两个路径是否指向同一文件身份（规范化路径相同，或都已存在且 samefile——覆盖硬链接/大小写别名）。"""
+    if os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b)):
+        return True
+    try:
+        return os.path.exists(a) and os.path.exists(b) and os.path.samefile(a, b)
+    except OSError:
+        return False
+
+
+def _collision_guard(out_dir, design_path, zpath):
+    """输入文件不得与本轮任何写入/清理目标重名（design 位于 out-dir 但名字不同是安全的）。"""
+    targets = [os.path.join(out_dir, n) for n in RENDER_TARGETS]
+    for label, src in (("--design", design_path), ("--zones-file", zpath)):
+        if not src:
+            continue
+        for t in targets:
+            if _same_file(src, t):
+                return _die("%s 与本次渲染的输出/清理目标重名（%s）：请把输入文件放在不会与产物同名的位置，避免被覆盖或删除。"
+                            % (label, os.path.basename(t)), 2)
+    return None
 
 
 def run_render(a):
@@ -1180,6 +1285,11 @@ def run_render(a):
         zones_sha = hashlib.sha256(json.dumps(zones, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
     if finish_id == "flat" and (scheme != "solid" or zpath):
         return _die("--finish flat 只支持 --finish-scheme solid 且不能带 --zones-file（旧平涂不重绘，不能分区）", 2)
+    if os.path.isdir(design_path):
+        return _die("--design 指向的是目录：%s" % design_path, 2)
+    guard = _collision_guard(out_dir, design_path, os.path.abspath(zpath) if zpath else None)
+    if guard:
+        return guard
 
     os.makedirs(out_dir, exist_ok=True)
     t0 = time.time()
@@ -1279,11 +1389,14 @@ def run_render(a):
     report = {}
     zone_maps = {}
     aux = {}
+    solid_stats = {}
     try:
         front = render_side(d, "front", W, H, S, tp, finish_id, mask_hex, rng,
-                            scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
+                            scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux,
+                            solid_stats=solid_stats)
         back = render_side(d, "back", W, H, S, tp, finish_id, mask_hex, rng,
-                           scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
+                           scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux,
+                           solid_stats=solid_stats)
     except Exception as e:
         return _die(str(e) if isinstance(e, ValueError) else "渲染失败：%s: %s" % (type(e).__name__, e), 2)
 
@@ -1312,9 +1425,12 @@ def run_render(a):
                 used_vis.append(f)
     used_alloc = [f for f in METAL_IDS if f in used_alloc]
     used_vis = [f for f in METAL_IDS if f in used_vis]
-    if not used_alloc:
-        used_alloc = [finish_id]
-        used_vis = [finish_id]
+    if not report:
+        # solid 无分区：集合完全由原始像素计数决定（不虚构「必然有一种可见」）
+        assigned_px = sum(v.get("assignedPx", 0) for v in solid_stats.values())
+        visible_px = sum(v.get("visiblePx", 0) for v in solid_stats.values())
+        used_alloc = [finish_id] if assigned_px > 0 else []
+        used_vis = [finish_id] if visible_px > 0 else []
     # 混合判定用「分配集合」（保守）：哪怕第二种工艺恰好被丝印/钻孔遮住，也不把混配说成单一
     mixed_preview = len(used_alloc) > 1
     appearance = "single" if len(used_vis) == 1 else ("mixed" if len(used_vis) > 1 else "none")
@@ -1358,6 +1474,8 @@ def run_render(a):
                 items.append((fname, data))
                 if side_name == "front":
                     outputs["zones"] = _meta_doc(fname, data, zi)
+                else:
+                    outputs["zonesBack"] = _meta_doc(fname, data, zi)
         except Exception as e:
             return _die("混合分区示意图生成失败（不提交半份结果）：%s: %s" % (type(e).__name__, e), 2)
         zone_legend = {f: ZONE_LEGEND[f] for f in METAL_IDS}
@@ -1422,8 +1540,12 @@ def run_render(a):
 
     try:
         _publish_group(out_dir, items, receipt, "finish.json")
+    except _PublishError as e:
+        if e.rolled_back:
+            return _die("发布失败（%s）。旧文件已回滚/清理了临时文件；若你看到此信息说明本次没有提交成功回执。" % e, 2)
+        return _die("发布失败且回滚失败：%s" % e, 2)
     except Exception as e:
-        return _die("写产物失败（旧结果未被本次覆盖）：%s: %s" % (type(e).__name__, e), 2)
+        return _die("发布失败（%s: %s）。目录状态不确定，请不要把本次结果当作有效产物。" % (type(e).__name__, e), 2)
 
     # 发布成功后清掉不属于本次结果的旧分区派生物（mixed → solid / flat 复用同目录时不混入旧文件）
     produced = {name for name, _data in items}

```

### 附件 2：`core/charm.mjs` 的 diff

```diff
diff --git a/core/charm.mjs b/core/charm.mjs
index cfc38fe..34c3981 100644
--- a/core/charm.mjs
+++ b/core/charm.mjs
@@ -31,7 +31,7 @@
 
 import { createHash } from 'node:crypto'
 import {
-  copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync,
+  copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
 } from 'node:fs'
 import { homedir } from 'node:os'
 import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
@@ -1352,38 +1352,60 @@ function adaptGerber(ctx, conf, compat) {
 }
 
 /** 产物清单：存在的给绝对路径，没产出的给 null —— 「空字符串」会被读成「产出但路径为空」。 */
-function collectOutputs(outDir) {
+const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
+
+/**
+ * 读 out-dir 里本轮提交的 finish.json，并校验它与同目录 design.json 的绑定（inputSha256）。
+ * 任何缺失/坏 JSON/类型不对/设计哈希对不上 → null（调用方据此拒收所有渲染派生产物）。
+ */
+function readFinishReceipt(outDir) {
+  try {
+    const fin = JSON.parse(readFileSync(join(outDir, 'finish.json'), 'utf8'))
+    if (!fin || typeof fin !== 'object' || Array.isArray(fin)) return null
+    if (!fin.outputs || typeof fin.outputs !== 'object' || Array.isArray(fin.outputs)) return null
+    if (!SHA256_HEX_RE.test(String(fin.inputSha256 || ''))) return null
+    const designFile = join(outDir, 'design.json')
+    if (!isFile(designFile)) return null
+    const designSha = createHash('sha256').update(readFileSync(designFile)).digest('hex')
+    if (designSha !== String(fin.inputSha256).toLowerCase()) return null
+    return fin
+  } catch { return null }
+}
+
+/**
+ * 只收「本轮 finish.json.outputs 明确列出、文件名/类型/64 位摘要格式都合法、且与磁盘字节哈希一致」的产物。
+ * 主预览与派生产物走同一验证；没有 finish.json（例如上游没跑到 render）时主预览退回存在性检查。
+ */
+export function collectOutputs(outDir) {
   const p = (name) => {
     const f = join(outDir, name)
     return isFile(f) ? f : null
   }
-  // 渲染派生产物（分区图 / zones.json）以本轮提交的 finish.json.outputs 为准：
-  // 目录里残留的旧文件不算本次产物；哈希对不上也不收。
-  let fin = null
-  try { fin = JSON.parse(readFileSync(join(outDir, 'finish.json'), 'utf8')) } catch { fin = null }
-  const derived = (name, key) => {
+  const fin = readFinishReceipt(outDir)
+  const verified = (name, key) => {
     const f = p(name)
-    if (!f || !fin || !fin.outputs || !fin.outputs[key]) return null
+    if (!f || !fin) return null
     const ent = fin.outputs[key]
-    if (ent.file && ent.file !== name) return null
-    if (ent.sha256) {
-      try {
-        const actual = createHash('sha256').update(readFileSync(f)).digest('hex')
-        if (actual !== String(ent.sha256).toLowerCase()) return null
-      } catch { return null }
-    }
-    return f
+    if (!ent || typeof ent !== 'object' || Array.isArray(ent)) return null
+    if (ent.file !== name) return null
+    if (!SHA256_HEX_RE.test(String(ent.sha256 || ''))) return null
+    try {
+      const actual = createHash('sha256').update(readFileSync(f)).digest('hex')
+      return actual === String(ent.sha256).toLowerCase() ? f : null
+    } catch { return null }
   }
+  const main = (name, key) => (fin ? verified(name, key) : p(name))
   return {
     // 预清洗产物：关掉 preprocess 时它不存在 ⇒ null（不是空串，见上面的注释）。
     preprocessedImage: p('preprocessed.png'),
     design: p('design.json'),
-    previewFront: p('preview_front.png'),
-    previewBack: p('preview_back.png'),
-    previewReal: p('preview_real.png'),
-    previewZones: derived('preview_zones.png', 'zones'),
+    previewFront: main('preview_front.png', 'front'),
+    previewBack: main('preview_back.png', 'back'),
+    previewReal: main('preview_real.png', 'real'),
+    previewZones: verified('preview_zones.png', 'zones'),
+    previewZonesBack: verified('preview_zones_back.png', 'zonesBack'),
     finish: p('finish.json'),
-    zonesJson: derived('zones.json', 'zonesJson'),
+    zonesJson: verified('zones.json', 'zonesJson'),
     upstreamPreviews: p('upstream_previews.json'),
     report: p('report.txt'),
     edaPayload: p('eda_payload.json'),
@@ -1666,9 +1688,15 @@ export async function charmOp(args = {}, opt = {}) {
   // 要去换图 / 换参数）还是「这一步根本没起来 / 超时」（⇒ 2，要修环境）的分岔口，
   // 与 design 完全同形 —— 所以不需要第二套退出码语义。
   let preprocessReading = null
+  let upstreamManifestWarning = null
   for (const name of ['preprocess', 'design', 'export', 'gerber', 'render']) {
     const spec = plan.find((s) => s.name === name)
     if (!spec) continue
+    // design 重跑前先撤掉旧清单：本次 design 失败时不会留一份指向旧图的 provenance。
+    if (name === 'design') {
+      try { unlinkSync(join(conf.outDir, 'upstream_previews.json')) } catch { /* 本来就没有 */ }
+    }
+    const designStartedMs = Date.now()
     const { rec, r } = await execStage(ctx, spec)
     if (rec.exitCode !== 0) {
       return { ...stageEnvelope(ctx, rec, r, charmDir), dir: conf.outDir }
@@ -1684,23 +1712,37 @@ export async function charmOp(args = {}, opt = {}) {
        * 上游平涂三图此刻刚由 design 阶段写出，还没有被 render 的拟真渲染覆盖。
        * 记下「当时的 design.json + 三张平涂图」的 sha256（upstream_previews.json），
        * 之后 `--finish flat` 只认清单里哈希一致的三张图，免得把上一轮拟真渲染的图当平涂保留下单。
-       * 写失败不致命（flat 会退化成 legacySource=unverified + 警告），但这里能写就写。
+       *
+       * 清单：同目录临时文件 → rename 原子替换；三张预览必须都在且修改时间不早于本阶段开始
+       * （否则可能是上一轮遗留的旧图，不给它背书）。任何一步失败：撤掉旧清单并记一条 warning，
+       * 让 flat 走 legacySource=unverified / 或明确失败，而不是让旧清单冒充本轮来源。
        */
+      const manifestPath = join(conf.outDir, 'upstream_previews.json')
+      let tmpManifest = null
       try {
         const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
         const previews = {}
         for (const [key, fn] of [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]) {
           const fp = join(conf.outDir, fn)
-          if (!isFile(fp)) throw new Error(`design 阶段缺 ${fn}`)
+          if (!isFile(fp)) throw new Error(`design 阶段结束后缺 ${fn}`)
+          if (statSync(fp).mtimeMs < designStartedMs - 2000) throw new Error(`${fn} 的修改时间早于本次 design 阶段，可能是上一轮遗留文件`)
           previews[key] = { file: fn, sha256: shaOf(fp) }
         }
-        writeFileSync(join(conf.outDir, 'upstream_previews.json'), JSON.stringify({
+        tmpManifest = join(conf.outDir, `.upstream_previews.${process.pid}.tmp`)
+        writeFileSync(tmpManifest, JSON.stringify({
           schema: 'charm-upstream-previews/1',
           designSha256: shaOf(join(conf.outDir, 'design.json')),
           previews,
           writtenAt: new Date().toISOString(),
         }, null, 2) + '\n')
-      } catch { /* flat 会报 legacySource=unverified；不阻断主流程 */ }
+        renameSync(tmpManifest, manifestPath)
+        tmpManifest = null
+      } catch (e) {
+        upstreamManifestWarning = `上游平涂来源清单（upstream_previews.json）没能写出：${e.message}。之后 --finish flat 将无法证明保留的是上游平涂（会标 legacySource=unverified，校验不了旧清单）`
+        try { unlinkSync(manifestPath) } catch { /* 已不存在 */ }
+      } finally {
+        if (tmpManifest) { try { unlinkSync(tmpManifest) } catch { /* ignore */ } }
+      }
     }
   }
 
@@ -1832,6 +1874,7 @@ export async function charmOp(args = {}, opt = {}) {
   const reportTab = parseReportTab(conf.outDir)
   const tabWarn = reportTab ? tabWarning(reportTab) : null
   if (tabWarn) warnings.push(tabWarn)
+  if (upstreamManifestWarning) warnings.push({ code: 'UPSTREAM_MANIFEST', message: upstreamManifestWarning })
 
   /*
    * 挂环的**结构化**记录：要么是钉住的坐标，要么是让上游自选的模式。

```

### 附件 3：`core/render/finish_zones.py` 的 diff

```diff
diff --git a/core/render/finish_zones.py b/core/render/finish_zones.py
index 4a4d388..27c7e50 100644
--- a/core/render/finish_zones.py
+++ b/core/render/finish_zones.py
@@ -9,6 +9,7 @@
 策略 ``component-adjacency`` v2.2.0（按**连通金属块**给一个工艺，不在一条线上切碎）：
 
 1. **挂环 → HASL 喷锡**：整块金属基本落在挂孔焊盘半径 + ``tab_ring_extra_mm`` 圆内。
+   （角色是视觉启发式，不声称焊环受力/电气功能。）
 2. **宽金属区域 → HASL 喷锡**：该块最大内切圆直径 ``thick`` ≥ ``pad_min_mm``（默认 1.2mm），
    且紧凑度 ``fill = 4A/(π·thick²)`` ≤ ``pad_max_fill``（默认 3.0，圆盘≈1、矩形焊盘≈1.3–2.6、
    长粗线≈4L/(πw)），且宽区域占比 ``wideShare`` ≥ ``wide_share_min``（默认 0.35；宽区域 =
@@ -18,7 +19,9 @@
    wideShare 很小，都不命中。
 3. **主轮廓 → ENIG 沉金**（可用 ``rules["main"]`` 改）：面积最大且 ≥ ``main_min_mm2`` 的连通块；
    若最大块已经是挂环/宽金属，则不再另设主轮廓（``mainComponent: null``）。
-4. **其余细线按「贴着哪种可见图层」分工**（金属块外扩 ``ring_mm`` 的环内计数，**可见层优先序
+4. **其余细线按「贴着哪种可见图层」分工**（把不属任何金属、且**最近金属块就是本块**的背景像素里、
+   距离 ≤ ``ring_mm`` 的那些称为本块的「环内像素」，统计其中可见图层数；这是对「每块外扩环」的
+   Voronoi 近似：同一背景像素若同时在两块金属的环内，只计给更近的那块，不重复计数。**可见层优先序
    silk > copper > pale**：被白油盖住的 copper 不算深底；平票按 ``TIE_BREAK``）：
    - 白油丝印 ``silk``（脸、毛、蕾丝等白色区）→ ENIG 沉金；
    - 无铜浅色阻焊 ``pale``（浅蓝高光块）→ OSP 裸铜（暖铜在浅底上做点缀）；
@@ -191,6 +194,7 @@ def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=No
     finish_lut = np.full(n + 1, -1, dtype=np.int8)
     role_lut = np.full(n + 1, -1, dtype=np.int8)
     comp_rows = []
+    comp_diag = []
     for i in idxs:
         k = i - 1
         if ring_hit[k]:
@@ -213,6 +217,9 @@ def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=No
         finish_lut[i] = idx_of[fid]
         role_lut[i] = _ROLE_INDEX[role]
         comp_rows.append((i, float(areas[k]), float(thick_max[k]), role, fid))
+        comp_diag.append({"index": int(i), "areaMm2": round(float(areas[k]), 3), "role": role, "finish": fid,
+                          "thickMm": round(float(thick_max[k]), 3), "fill": round(float(fill[k]), 3),
+                          "wideShare": round(float(wide_share[k]), 3)})
     labels = finish_lut[cc]
     role_map = role_lut[cc]
 
@@ -239,5 +246,7 @@ def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=No
         "goldComponents": int(n),
         "mainComponent": ({"index": int(main[0]), "areaMm2": round(main[1], 3), "finish": main[4]} if main else None),
         "zones": zones,
+        # 逐块原始指标（未舍入值见 thickMm/fill/wideShare 的展示精度）：用于诊断「为什么这块是这个角色」
+        "componentStats": comp_diag,
     })
     return (labels, report, role_map) if return_roles else (labels, report)

```

### 附件 4：`core/render/test_finish_zones.py` 的 diff（新增/改写的测试）

```diff
diff --git a/core/render/test_finish_zones.py b/core/render/test_finish_zones.py
index c2d0db3..b19f9d5 100644
--- a/core/render/test_finish_zones.py
+++ b/core/render/test_finish_zones.py
@@ -31,7 +31,7 @@ sys.path.insert(0, str(HERE))
 import finish_zones  # noqa: E402
 import finish_render  # noqa: E402
 
-RENDER_VERSION = "1.3.0"
+RENDER_VERSION = "1.4.0"
 
 
 def run_render(args, timeout=240):
@@ -147,6 +147,22 @@ class ZonesPolicyTest(unittest.TestCase):
         g3[((xx - 100) ** 2 + (yy - 100) ** 2) <= 12 * 12] = 1.0
         labels, rep = finish_zones.assign(g3, z, z, z, S)
         self.assertEqual(rep["zones"][0]["roles"][0]["role"], "pad")
+        # wideShare 的独立门槛：半径 7px 圆点（直径 1.4mm）接两条 2px 细线（横 50px、竖 110px）。
+        # thick=1.414mm≥1.2，fill=2.795≤3.0，但宽区域占比只有 0.339<0.35 → 默认不是 pad（落 main）；
+        # 把 wide_share_min 设为 0 后只剩 thick+fill 两条件 → 变成 pad。删掉 wideShare 条件时这条会失败。
+        g4 = np.zeros((H, W), np.float32)
+        g4[((xx - 80) ** 2 + (yy - 80) ** 2) <= 7 * 7] = 1.0
+        g4[79:81, 80:130] = 1.0
+        g4[80:190, 79:81] = 1.0
+        _, rep_def = finish_zones.assign(g4, z, z, z, S)
+        st = rep_def["componentStats"][0]
+        self.assertGreaterEqual(st["thickMm"], 1.2)
+        self.assertLessEqual(st["fill"], 3.0)
+        self.assertLess(st["wideShare"], 0.35)
+        self.assertEqual(st["role"], "main", "wideShare<0.35 时不应判 pad")
+        _, rep_open = finish_zones.assign(g4, z, z, z, S, wide_share_min=0.0)
+        self.assertEqual(rep_open["componentStats"][0]["role"], "pad", "只剩 thick+fill 两条件时应判 pad（证明 wideShare 是独立门槛）")
+        self.assertEqual(rep_open["componentStats"][0]["finish"], "hasl")
 
     def test_05_empty_gold_report_schema_consistent(self):
         H = W = 40
@@ -404,10 +420,11 @@ class ZonesPolicyTest(unittest.TestCase):
         names = ("preview_front.png", "preview_back.png", "preview_real.png")
 
         def prep(d, with_manifest=True, tamper=False):
+            from PIL import Image
             d.mkdir()
             shutil.copyfile(FIXTURE, d / "design.json")
-            for n in names:
-                shutil.copyfile(FIXTURE, d / n)  # 内容无所谓：清单里的哈希与实际文件一致即可
+            for i, n in enumerate(names):
+                Image.new("RGB", (48, 32), (240, 240, 236 - i * 10)).save(d / n, format="PNG")  # 真 PNG，可解码
             if with_manifest:
                 prev = {k: {"file": n, "sha256": sha_of(d / n)} for k, n in zip(("front", "back", "real"), names)}
                 if tamper:
@@ -469,19 +486,54 @@ class ZonesPolicyTest(unittest.TestCase):
             self.assertEqual(r.returncode, 2, payload)
 
     def test_18_board_local_coordinate_system_and_holes(self):
-        """coordinateSystem=board-local：原点平移到板框左下角；带 holes 的多边形洞内不覆盖。"""
-        zf = self.tmp / "local.json"
-        # 全部覆盖（board-local 0..40, 0..30）
-        zf.write_text(json.dumps({"zones": [{"finish": "tin", "coordinateSystem": "board-local",
-                                             "polygons": [{"ext": rect(-1, -1, 41, 31), "holes": []}]}]}), encoding="utf-8")
-        out = self.tmp / "local"
-        out.mkdir()
-        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
-                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
-        self.assertEqual(r.returncode, 0, r.stderr)
-        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
-        self.assertEqual(rec["finishesUsed"], ["tin"])
-        self.assertEqual(rec["zones"]["front"]["explicitZones"][0]["coordinateSystem"], "board-local")
+        """board-local → design 平移方向：整板平移到 (10,20) 后，局部多边形应与等价的 design 多边形给相同标签；
+        非空 holes 内的金属不被覆盖；区域外保持基准工艺。"""
+        # 20x10 小板整体平移 (+10,+20)：board 10..30 × 20..30，金块 11..29 × 21..29
+        dx, dy = 10.0, 20.0
+        def shift(rect_, dx_=dx, dy_=dy):
+            return [[x + dx_, y + dy_] for x, y in rect_]
+        d = {"name": "mini-shifted", "scale": 1, "layers": 2, "size": [20, 10], "mask_hex": "#2c4e8a", "finish": "enig",
+             "gold_front_only": False, "board": [{"ext": shift(rect(0, 0, 20, 10)), "holes": []}],
+             "gold": [{"ext": shift(rect(1, 1, 19, 9)), "holes": []}],
+             "copper": [], "pale": [], "silk": [], "tab": None}
+        # board-local：外框 [4,2]-[16,8]（→ design [14,22]-[26,28]），洞 [8,4]-[12,6]（→ design [18,24]-[22,26]）
+        zonelocal = [{"finish": "tin", "name": "local", "coordinateSystem": "board-local",
+                      "polygons": [{"ext": rect(4, 2, 16, 8), "holes": [rect(8, 4, 12, 6)]}]}]
+        zonedesign = [{"finish": "tin", "name": "design", "coordinateSystem": "design",
+                       "polygons": [{"ext": shift(rect(4, 2, 16, 8)), "holes": [shift(rect(8, 4, 12, 6))]}]}]
+        S = 10.0
+        minx, maxx, miny, maxy = 10.0, 30.0, 20.0, 30.0
+        W = int(round((maxx - minx + 4.0) * S)); H = int(round((maxy - miny + 4.0) * S))
+        def tp(x, y):
+            return ((x - minx + 2.0) * S, (maxy - y + 2.0) * S)
+        def run(zones):
+            zmap = {}
+            finish_render.render_side(d, "front", W, H, S, tp, "enig", "#2c4e8a",
+                                      np.random.default_rng(1), scheme="solid", zones=zones, report={},
+                                      zone_maps=zmap)
+            return zmap["front"]
+        lab_local = run(zonelocal)
+        lab_design = run(zonedesign)
+        np.testing.assert_array_equal(lab_local, lab_design, "board-local 与等价 design 坐标分区应完全一致")
+        tin = finish_render.METAL_IDS.index("tin")
+        enig = finish_render.METAL_IDS.index("enig")
+        def at(labels, x, y):
+            px, py = tp(x, y)
+            return int(labels[int(round(py)), int(round(px))])
+        # 在区域内、不在洞里：design (15,23)（local (5,3)）
+        self.assertEqual(at(lab_local, 15.0, 23.0), tin, "区域内的金属应分给 tin")
+        # 洞里：design (20,25)（local (10,5)）
+        self.assertEqual(at(lab_local, 20.0, 25.0), enig, "holes 内的金属不应被覆盖，应保持 base enig")
+        # 洞边界外一点：design (16,25)（local (6,5)）
+        self.assertEqual(at(lab_local, 16.0, 25.0), tin)
+        # 区域外的金属：design (12,25)（local (2,5)）
+        self.assertEqual(at(lab_local, 12.0, 25.0), enig, "区域外的金属应保持 base enig")
+        # 区域外右侧：design (28,25)（local (18,5)）
+        self.assertEqual(at(lab_local, 28.0, 25.0), enig)
+        # 旧错误方向（-_bx[0], -_bx[2]）会把区域移到 design (-4..8, 2..8)：区域内采样点将全是 enig
+        wrong = finish_render._shift_polys(zonelocal[0]["polygons"], -dx, -dy)
+        lab_wrong = run([{"finish": "tin", "name": "local", "coordinateSystem": "design", "polygons": wrong}])
+        self.assertEqual(at(lab_wrong, 15.0, 23.0), enig, "对照：平移方向反了时区域不会命中")
 
     def test_19_watermark_failure_never_publishes_unmarked(self):
         """字体不可用且 ASCII 也失败：混合渲染退 2、不写任何图、不提交回执、不残留临时文件。"""
@@ -499,34 +551,63 @@ class ZonesPolicyTest(unittest.TestCase):
         self.assertEqual(rc, 2)
         self.assertEqual(list(out.iterdir()), [], "失败时不应发布任何产物或临时文件")
 
-    def test_20_watermark_ascii_fallback_and_bbox(self):
-        from PIL import Image
+    def test_20_watermark_meta_bbox_and_ascii_fallback(self):
+        """水印不依赖宿主机是否装了中文字体：三条路径都显式 mock。"""
+        from PIL import Image, ImageFont
         img = Image.new("RGB", (616, 476), (200, 200, 200))
-        out, meta = finish_render._add_watermark(img)
-        self.assertTrue(meta["applied"])
-        self.assertEqual(meta["required"], True)
+        real_load = finish_render._load_font
+
+        def fake_font(px, cjk=True, paths=None):
+            if cjk:
+                return ImageFont.load_default(size=max(6, int(px))), True
+            return real_load(px, False, paths)
+
+        # 路径 1：CJK 可用（mock 成任意可用字体）→ 中文文案、language zh-CN、像素真的变了
+        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
+            out, meta = finish_render._add_watermark(img)
+        self.assertTrue(meta["applied"] and meta["required"])
         self.assertEqual(meta["language"], "zh-CN")
-        self.assertIn("MIXED-FINISH PREVIEW", meta["text"])
+        self.assertEqual(meta["text"], finish_render.WATERMARK_TEXT)
         x0, y0, x1, y1 = meta["bbox"]
         self.assertTrue(0 <= x0 < x1 <= 616 and 0 <= y0 < y1 <= 476)
         self.assertNotEqual(out.tobytes(), img.tobytes(), "水印应真的改了像素")
-        # 小图（如 preview_real 211x281）自动折行
+        self.assertGreaterEqual(meta["lines"], 1)
+        # 小图（如 preview_real 151x117）缩字号/折行后仍能放下
         small = Image.new("RGB", (151, 117), (247, 246, 242))
-        out_s, meta_s = finish_render._add_watermark(small)
+        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
+            out_s, meta_s = finish_render._add_watermark(small)
         self.assertTrue(meta_s["applied"])
-        self.assertGreaterEqual(meta_s["lines"], 1)
-        # 中文不可用 → ASCII 文案 + language=en
-        real_load = finish_render._load_font
-        def fake_load(size, cjk=True, paths=None):
+        self.assertLessEqual(meta_s["bbox"][2], 151)
+        self.assertLessEqual(meta_s["bbox"][3], 117)
+        self.assertNotEqual(out_s.tobytes(), small.tobytes())
+
+        # 路径 2：CJK 不可用 → ASCII 文案 + language en；non-cjk 用真实加载器（或内置默认字体）
+        def no_cjk(px, cjk=True, paths=None):
             if cjk:
                 return None, False
-            return real_load(size, False, paths)
-        with mock.patch.object(finish_render, "_load_font", side_effect=fake_load):
+            return real_load(px, False, paths)
+        with mock.patch.object(finish_render, "_load_font", side_effect=no_cjk):
             out_a, meta_a = finish_render._add_watermark(img)
         self.assertEqual(meta_a["language"], "en")
+        self.assertEqual(meta_a["text"], finish_render.WATERMARK_TEXT_ASCII)
         self.assertIn("NOT FABRICABLE ON JLC STANDARD", meta_a["text"])
         self.assertNotEqual(out_a.tobytes(), img.tobytes())
 
+        # 路径 3：全部字体不可用 → 抛异常（不返回原图）——由 test_19 以 _FONT_OVERRIDE 注入验证
+        with mock.patch.object(finish_render, "_FONT_OVERRIDE", (False, None)):
+            with self.assertRaises(RuntimeError):
+                finish_render._add_watermark(img)
+
+        # 宽矮画幅：初始字号下 padding 过大，但缩到小字号后应放得下（布局循环与最终绘制用同一套 pad/gap）
+        wide = Image.new("RGB", (900, 96), (250, 250, 250))
+        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
+            out_w, meta_w = finish_render._add_watermark(wide)
+        self.assertTrue(meta_w["applied"])
+        self.assertLessEqual(meta_w["bbox"][3], 96)
+        self.assertLessEqual(meta_w["bbox"][2], 900)
+        self.assertNotEqual(out_w.tobytes(), wide.tobytes())
+
+
     def test_21_material_boundary_has_no_geometric_groove(self):
         """连续金属被显式分区切成 ENIG|HASL：材质标签不得制造几何沟槽（逐工艺连续候选表面）。
 
@@ -587,6 +668,141 @@ class ZonesPolicyTest(unittest.TestCase):
         gx = np.gradient(finish_render._gauss(concat, 0.6), axis=1)
         self.assertGreater(float(np.abs(gx).max()), 1e-5, "对照应显示拼接求导的阶跃坡度")
 
+    # ── Round 2 采纳项：发布回滚 / 输入保护 / 零金属 / 微小可见 / Voronoi ──
+    def _solid_args(self, out, design=FIXTURE, extra=()):
+        return argparse.Namespace(design=str(design), out_dir=str(out), finish="enig", finish_scheme="solid",
+                                  finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
+                                  ppmm=14.0, render_ppmm=14.0, quiet=True, **dict(extra))
+
+    def test_22_publish_rollback_on_replace_failure(self):
+        """已有有效旧结果：替换第 2 个文件失败（或回执失败）→ 回滚到旧字节，不残留临时文件，退 2。"""
+        out = self.tmp / "rollback"
+        out.mkdir()
+        self.assertEqual(self._mixed(out).returncode, 0)
+        old_bytes = {n: (out / n).read_bytes() for n in
+                     ("finish.json", "preview_front.png", "preview_back.png", "preview_real.png",
+                      "preview_zones.png", "preview_zones_back.png", "zones.json")}
+        ns = argparse.Namespace(design=str(FIXTURE), out_dir=str(out), finish="hasl", finish_scheme="mixed",
+                                finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
+                                ppmm=14.0, render_ppmm=14.0, quiet=True)
+        real_replace = os.replace
+        for fail_at in (2, 7):  # 7 = 最后提交的回执（items 顺序：front,back,real,zones,zones_back,zones.json,finish.json）
+            calls = {"n": 0}
+            def flaky(src, dst, _fail=fail_at, _calls=calls):
+                if os.path.dirname(os.path.abspath(dst)) == str(out):
+                    _calls["n"] += 1
+                    if _calls["n"] == _fail:
+                        raise PermissionError("injected replace failure")
+                return real_replace(src, dst)
+            with mock.patch.object(finish_render.os, "replace", side_effect=flaky):
+                rc = finish_render.run_render(ns)
+            self.assertEqual(rc, 2, "替换失败应退 2（fail_at=%d）" % fail_at)
+            for n, b in old_bytes.items():
+                self.assertEqual((out / n).read_bytes(), b, "替换失败（fail_at=%d）后 %s 应回滚到旧字节" % (fail_at, n))
+            leftovers = [x.name for x in out.iterdir() if x.name.startswith(".finish_") or x.name.startswith(".upstream_")]
+            self.assertEqual(leftovers, [], "不应残留临时文件")
+            self.assertGreaterEqual(calls["n"], fail_at)
+
+    def test_23_input_output_collision_rejected_before_any_write(self):
+        """输入与写入/清理目标重名：退 2，且输入字节不被改动。"""
+        out = self.tmp / "collide"
+        out.mkdir()
+        # 1) --zones-file OUT/zones.json
+        zf = out / "zones.json"
+        zdata = json.dumps({"zones": [{"finish": "tin", "polygons": [rect(0, 0, 40, 30)]}]}).encode()
+        zf.write_bytes(zdata)
+        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
+                        "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
+        self.assertEqual(r.returncode, 2)
+        self.assertIn("重名", r.stderr)
+        self.assertEqual(zf.read_bytes(), zdata, "zones 输入文件不应被覆盖")
+        self.assertFalse((out / "finish.json").exists())
+        zf.unlink()
+        # 2) --design OUT/finish.json
+        d1 = out / "finish.json"
+        shutil.copyfile(FIXTURE, d1)
+        b1 = d1.read_bytes()
+        r = run_render(["--design", d1, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
+        self.assertEqual(r.returncode, 2)
+        self.assertEqual(d1.read_bytes(), b1)
+        d1.unlink()
+        # 3) --design OUT/zones.json（solid 会被尾部清理删掉的那类目标）
+        d2 = out / "zones.json"
+        shutil.copyfile(FIXTURE, d2)
+        b2 = d2.read_bytes()
+        r = run_render(["--design", d2, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
+        self.assertEqual(r.returncode, 2)
+        self.assertEqual(d2.read_bytes(), b2)
+        self.assertFalse((out / "finish.json").exists())
+        d2.unlink()
+        # 对照：design 位于 out-dir 但文件名不同（OUT/design.json）是安全且应允许的
+        d3 = out / "design.json"
+        shutil.copyfile(FIXTURE, d3)
+        r = run_render(["--design", d3, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
+        self.assertEqual(r.returncode, 0, r.stderr)
+        self.assertTrue((out / "finish.json").is_file())
+
+    def test_24_zero_metal_and_fully_hidden_solid_sets(self):
+        """solid：空金属 → 集合为空、appearance none；全被丝印遮住 → 分配 [enig] 但可见集合为空。"""
+        # 空金
+        d0 = mini_design(rect(1, 1, 19, 9)); d0["gold"] = []
+        f0 = self.tmp / "zero-metal.json"; f0.write_text(json.dumps(d0), encoding="utf-8")
+        o0 = self.tmp / "zero-metal"
+        self.assertEqual(finish_render.run_render(self._solid_args(o0, f0)), 0)
+        r0 = json.loads((o0 / "finish.json").read_text(encoding="utf-8"))
+        self.assertEqual(r0["finishesUsed"], [])
+        self.assertEqual(r0["visibleFinishesUsed"], [])
+        self.assertIsNone(r0["effectiveFinish"])
+        self.assertEqual(r0["appearance"], "none")
+        self.assertIsNone(r0["watermark"])
+        self.assertFalse(r0["annotation"]["required"])
+        self.assertEqual(r0["baseFinish"], "enig")
+        # 金全部被白油盖住
+        d1 = mini_design(rect(1, 1, 19, 9), silk_rect=rect(1, 1, 19, 9))
+        f1 = self.tmp / "hidden-metal.json"; f1.write_text(json.dumps(d1), encoding="utf-8")
+        o1 = self.tmp / "hidden-metal"
+        self.assertEqual(finish_render.run_render(self._solid_args(o1, f1)), 0)
+        r1 = json.loads((o1 / "finish.json").read_text(encoding="utf-8"))
+        self.assertEqual(r1["finishesUsed"], ["enig"], "金属几何仍分配到 enig")
+        self.assertEqual(r1["visibleFinishesUsed"], [], "但画面没有可见金属")
+        self.assertEqual(r1["effectiveFinish"], "enig")
+        self.assertEqual(r1["appearance"], "none")
+        self.assertIsNone(r1["watermark"])
+
+    def test_25_tiny_visible_area_still_counts(self):
+        """可见集合由整数像素数决定，不受面积舍入影响：S=56 时 1 像素 ≈0.000319mm² → 显示 0.000 仍应计入。"""
+        H = W = 8
+        labels = np.full((H, W), -1, dtype=np.int8)
+        labels[2:6, 2:6] = finish_render.METAL_IDS.index("enig")
+        labels[2, 2] = finish_render.METAL_IDS.index("osp")
+        vis = np.zeros((H, W), bool)
+        vis[2, 2] = True
+        rep = finish_render._effective_report(labels, None, 56.0, None, None, vis)
+        osp = next(z for z in rep["zones"] if z["finish"] == "osp")
+        self.assertEqual(osp["visibleAreaMm2"], 0.0, "0.000319 舍入为 0.000")
+        self.assertIn("osp", rep["visibleFinishesUsed"], "但该像素可见 → OSP 必须计入可见集合")
+        self.assertEqual(rep["visibleFinishesUsed"], ["osp"])
+        self.assertEqual(rep["finishesUsed"], ["enig", "osp"])
+
+    def test_26_voronoi_ring_semantics(self):
+        """邻接环用「最近金属块」归属：两条细线之间的 1px 丝印只计给更近的右线；左线落 base。"""
+        H = W = 100
+        g = np.zeros((H, W), np.float32)
+        s = np.zeros((H, W), np.float32)
+        g[10:30, 10:12] = 1.0
+        g[10:30, 13:15] = 1.0
+        s[10:30, 12:13] = 1.0
+        labels, rep = finish_zones.assign(g, s, np.zeros_like(g), np.zeros_like(g), 10.0)
+        stats = {c["index"]: c for c in rep["componentStats"]}
+        roles = sorted(c["role"] for c in stats.values())
+        self.assertEqual(roles, ["base", "silk"], "丝印只计给更近的右线；左线无可计邻接层 → base")
+        self.assertEqual(labels[20, 10], finish_zones.FINISH_IDS.index("enig"))
+        self.assertEqual(labels[20, 14], finish_zones.FINISH_IDS.index("enig"))
+        # 固定阈值字段也进了 componentStats，便于诊断
+        for c in stats.values():
+            for k in ("thickMm", "fill", "wideShare"):
+                self.assertIn(k, c)
+
 
 if __name__ == "__main__":
     unittest.main(verbosity=2)

```

### 附件 5：`test/finish-render.test.mjs` 的 diff

```diff
diff --git a/test/finish-render.test.mjs b/test/finish-render.test.mjs
index d0dc981..b3f8e5f 100644
--- a/test/finish-render.test.mjs
+++ b/test/finish-render.test.mjs
@@ -231,7 +231,7 @@ test('mixed 渲染：水印/回执口径/zones.json schema 2/派生物清理', (
     '--ppmm', '14', '--render-ppmm', '14', '--quiet'])
   assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
   const rec = JSON.parse(readFileSync(join(out, 'finish.json'), 'utf8'))
-  assert.equal(rec.version, '1.3.0')
+  assert.equal(rec.version, '1.4.0')
   assert.equal(rec.scheme, 'auto')
   assert.equal(rec.policy, 'hypothetical')
   assert.equal(rec.feasibility, 'not_fabricable_jlc_standard')
@@ -293,3 +293,78 @@ test('charm --dry-run --finish-scheme mixed 的计划把 scheme/policy 传给渲
   assert.ok(renderCmd.includes('--finish-scheme mixed'), renderCmd)
   assert.ok(renderCmd.includes('--finish-policy hypothetical'), renderCmd)
 })
+
+// ── v1.4.0：charm.collectOutputs 严格校验（只收本轮回执列出、文件名/摘要合法且哈希一致的产物） ──
+import { collectOutputs } from '../core/charm.mjs'
+
+test('collectOutputs：缺摘要/错文件名/坏 JSON/设计哈希不符/旧回执都不会收集派生产物', () => {
+  const out = join(TMP, 'collect')
+  rmSync(out, { recursive: true, force: true })
+  mkdirSync(out, { recursive: true })
+  const designBytes = readFileSync(FIXTURE)
+  writeFileSync(join(out, 'design.json'), designBytes)
+  const designSha = sha256(designBytes)
+  const mk = (name, bytes) => { writeFileSync(join(out, name), bytes); return sha256(bytes) }
+  const hFront = mk('preview_front.png', Buffer.from('front'))
+  const hBack = mk('preview_back.png', Buffer.from('back'))
+  const hReal = mk('preview_real.png', Buffer.from('real'))
+  const hZones = mk('preview_zones.png', Buffer.from('zones'))
+  const hZonesBack = mk('preview_zones_back.png', Buffer.from('zones-back'))
+  const hZjson = mk('zones.json', Buffer.from('{"schema":"finish-zones/2"}'))
+  const baseOutputs = () => ({
+    front: { file: 'preview_front.png', sha256: hFront },
+    back: { file: 'preview_back.png', sha256: hBack },
+    real: { file: 'preview_real.png', sha256: hReal },
+    zones: { file: 'preview_zones.png', sha256: hZones },
+    zonesBack: { file: 'preview_zones_back.png', sha256: hZonesBack },
+    zonesJson: { file: 'zones.json', sha256: hZjson },
+  })
+  const writeRec = (outputs, extra = {}) => writeFileSync(join(out, 'finish.json'), JSON.stringify({
+    inputSha256: designSha, version: '1.4.0', outputs, ...extra,
+  }))
+  // 1) 完整合法回执：全部收集
+  writeRec(baseOutputs())
+  let o = collectOutputs(out)
+  assert.ok(o.previewFront && o.previewBack && o.previewReal, 'main previews collected when hashes match')
+  assert.equal(o.previewZones, join(out, 'preview_zones.png'))
+  assert.equal(o.previewZonesBack, join(out, 'preview_zones_back.png'))
+  assert.equal(o.zonesJson, join(out, 'zones.json'))
+  // 2) 空对象条目（缺 file/sha256）：拒收（旧实现会放行）
+  const o2 = baseOutputs(); o2.zones = {}; o2.zonesJson = {}; delete o2.zonesBack
+  writeRec(o2)
+  o = collectOutputs(out)
+  assert.equal(o.previewZones, null, '{} 条目必须拒收')
+  assert.equal(o.zonesJson, null)
+  assert.equal(o.previewZonesBack, null, '缺失的条目必须拒收')
+  // 3) 错文件名 / 非 64 hex 摘要 / 摘要不匹配
+  const o3 = baseOutputs(); o3.zones = { file: 'other.png', sha256: hZones }; o3.zonesJson = { file: 'zones.json', sha256: 'abc' }
+  writeRec(o3)
+  o = collectOutputs(out)
+  assert.equal(o.previewZones, null, 'file 名不一致必须拒收')
+  assert.equal(o.zonesJson, null, '非 64 位 hex 摘要必须拒收')
+  const o4 = baseOutputs(); o4.zonesBack.sha256 = '0'.repeat(64)
+  writeRec(o4)
+  o = collectOutputs(out)
+  assert.equal(o.previewZonesBack, null, '哈希不符必须拒收')
+  // 4) 主预览同样按回执哈希校验
+  const o5 = baseOutputs(); o5.front.sha256 = 'f'.repeat(64)
+  writeRec(o5)
+  o = collectOutputs(out)
+  assert.equal(o.previewFront, null, '主预览哈希不符也必须拒收')
+  // 5) 设计哈希不符（旧回执被复用到新 design）：派生产物全部拒收
+  writeRec(baseOutputs(), { inputSha256: 'e'.repeat(64) })
+  o = collectOutputs(out)
+  assert.equal(o.previewZones, null)
+  assert.equal(o.zonesJson, null)
+  // 6) 坏 JSON：派生产物 null（主预览退回存在性）
+  writeFileSync(join(out, 'finish.json'), '{ not json')
+  o = collectOutputs(out)
+  assert.equal(o.previewZones, null)
+  assert.equal(o.zonesJson, null)
+  assert.ok(o.previewFront, 'no receipt → main previews fall back to existence')
+  // 7) 回执缺失
+  rmSync(join(out, 'finish.json'))
+  o = collectOutputs(out)
+  assert.equal(o.previewZones, null)
+  assert.equal(o.zonesJson, null)
+})

```

### 附件 6：`docs/finish-rendering.md` §11 的 diff（只需关注 §11）

```diff
diff --git a/docs/finish-rendering.md b/docs/finish-rendering.md
index 0f0e674..7deabef 100644
--- a/docs/finish-rendering.md
+++ b/docs/finish-rendering.md
@@ -92,7 +92,7 @@ node cli/pcb.mjs describe charm                                    # 参数真
 | 字段 | 含义 |
 |---|---|
 | `finish` | 请求的基准/兜底工艺 id（= `baseFinish`；`flat` 时为 `"flat"`）。v1.3 起混合时**不是**画面实际工艺，实际集合看 `finishesUsed` / `visibleFinishesUsed` / `effectiveFinish`（§11.1） |
-| `renderer` / `version` | 渲染器标识与版本（`finish_render.py` / 版本号） |
+| `renderer` / `version` | 渲染器标识与版本（`finish_render.py` / v1.4.0） |
 | `seed` | 确定性种子（sha256 hex，算法见 §6） |
 | `maskColor` | 本次渲染用的阻焊色（规范化 `#rrggbb`） |
 | `ppmm` / `renderPpmm` | 预览像素密度（默认 14）/ 内部渲染密度（默认 28，即 2× 超采样） |
@@ -100,13 +100,13 @@ node cli/pcb.mjs describe charm                                    # 参数真
 | `outputs.front` / `.back` / `.real` | `{file, sha256, width, height}`，逐文件与磁盘实测一致 |
 | `vendorDesignFinish` | 上游 `design.json` 里记的 `finish`（`enig` / `osp`；见 §7） |
 | `scheme` / `policy` / `feasibility` | v1.3.0：`solid`（初始单工艺，可被 zones 覆盖）或 `auto`（自动分区）；策略 `hypothetical` / `jlc-standard`；`feasibility` 混合示意为 `not_fabricable_jlc_standard`、单工艺为 `single_finish_preview`、flat 为 `legacy_flat_preserved` |
-| `finishesUsed` / `visibleFinishesUsed` / `appearance` / `effectiveFinish` | v1.3.0：最终**分配**的工艺集合（含被丝印/钻孔遮住的部分）/ **可见**工艺集合 / 按可见集合的 `single`/`mixed`/`none` / 仅一种时为该工艺否则 `null` |
-| `baseFinish` / `previewRepresentation` / `finishPolicyConformance` / `manufacturerCapability` / `heightModel` | v1.3.0：基准工艺 / `single-finish-preview` 或 `mixed-preview`（flat 为 `legacy-preview`）/ 是否满足本项目所选策略（非工厂认证）/ 恒 `unverified` / `solid-single-height` 或 `continuous-candidate-per-finish` |
-| `annotation` / `watermark` | v1.3.0：水印是否必需、是否真的画上、实际文字/语言/位置/行数/bbox/字号（`perFile` 逐图）；`watermark` 为实际文字或 `null` |
+| `finishesUsed` / `visibleFinishesUsed` / `appearance` / `effectiveFinish` | v1.4.0：最终**分配**的工艺集合（含被丝印/钻孔遮住的部分；solid 也按真实像素计数，零金属时为 `[]`）/ **可见**工艺集合（整数像素计数决定，不受面积舍入影响）/ 按可见集合的 `single`/`mixed`/`none` / `finishesUsed` 仅一种时为该工艺否则 `null` |
+| `baseFinish` / `previewRepresentation` / `finishPolicyConformance` / `manufacturerCapability` / `heightModel` | v1.4.0：基准工艺 / `single-finish-preview` 或 `mixed-preview`（flat 为 `legacy-preview`）/ 是否满足本项目所选策略（非工厂认证）/ 恒 `unverified` / `solid-single-height` 或 `continuous-candidate-per-finish` |
+| `annotation` / `watermark` | v1.4.0：水印是否必需、是否真的画上、实际文字/语言/位置/行数/bbox/字号（`perFile` 逐图）；`watermark` 为实际文字或 `null`；混合示意按 `finishesUsed`（分配集合）保守必需 |
 | `materials` / `zoneLegend` | 用到的工艺（含 base）的材质参数 / 分区示意图配色 |
-| `zones.front` / `zones.back` | v1.3.0：每面的分区报告（`policy` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `zones[].finish,areaMm2,visibleAreaMm2,share,components,roles` / `overridden` / `automatic` / `explicitZones` / `mainComponent`；见 §11.4） |
-| `outputs.zones` / `outputs.zonesJson` | v1.3.0：本次确实生成分区图 / `zones.json`（schema `finish-zones/2`）时才出现的元数据（sha256 / 尺寸或字节数） |
-| `legacySource` / `legacyDesignSha256` / `legacyWarning` | v1.3.0 仅 `flat`：来源清单校验结果（`upstream-design-stage` / `unverified`）；是否与清单一致；无清单时的警告 |
+| `zones.front` / `zones.back` | v1.4.0：每面的分区报告（`policy` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `zones[].finish,areaMm2,visibleAreaMm2,share,components,roles` / `componentStats[].index,areaMm2,role,finish,thickMm,fill,wideShare` / `overridden` / `automatic` / `explicitZones` / `mainComponent`；见 §11.4） |
+| `outputs.zones` / `outputs.zonesBack` / `outputs.zonesJson` | 本次确实生成分区图（前/背）/ `zones.json`（schema `finish-zones/2`）时才出现的元数据（sha256 / 尺寸或字节数）；`charm.mjs:collectOutputs` 只在本轮回执列出、文件名与条目类型合法、sha256 为 64 位 hex 且与磁盘字节一致、且 `inputSha256` 等于同目录 `design.json` 哈希时才收集（主预览 front/back/real 同样按回执哈希校验） |
+| `legacySource` / `legacyDesignSha256` / `legacyWarning` | v1.4.0 仅 `flat`：来源清单校验结果（`upstream-design-stage` / `unverified`）；是否与清单一致；无清单时的警告 |
 
 `charm.json` 同步扩两处：`args.finish` / `args['mask-color']` 记录请求值；顶层 `finish` 对象带上 `requested`
 （用户选的工艺）与 `finish.json` 的回执字段。`STAGE_OUTPUTS.render` 校验三张预览 + `finish.json` 四个文件齐全。
@@ -194,7 +194,7 @@ echo EXIT:$?        # 期望 0
 - **代码回滚**：`git revert <对应提交>`，或把上表改动文件恢复到改动前版本。仓库里可能同时存在与本次无关的
   未提交改动（`README.md`、`core/ops.mjs` 等文件上都有），回滚时只针对本次相关文件，别整文件覆盖别人的改动。
 
-## 11. 混合表面处理（v1.3.0，仅示意）
+## 11. 混合表面处理（v1.4.0，仅示意）
 
 > 先读查证记录：[docs/research/jlc-finish-mixing.md](research/jlc-finish-mixing.md)。
 > **本文只支持「嘉立创标准打样按整单选一种表面处理，整板统一施工」这一结论**（官方帮助：金手指只在选 ENIG 时镀金、选 HASL 则被锡覆盖；官方问答：工作人员回复做不了局部喷锡保护后再镀金）。所以：
@@ -213,7 +213,7 @@ echo EXIT:$?        # 期望 0
 | `previewRepresentation` | `single-finish-preview` / `mixed-preview` / `legacy-preview` |
 | `finishPolicyConformance` | 本次是否符合所选项目的策略（`hypothetical` 总是 pass；该字段不是工厂认证） |
 | `manufacturerCapability` | 恒为 `unverified`——本工具不核验嘉立创是否开放该工艺 |
-| `feasibility` | 视觉上出现 >1 种金属工艺（按 `finishesUsed` 保守判定）→ `not_fabricable_jlc_standard`；只出现一种 → `single_finish_preview`；flat → `legacy_flat_preserved` |
+| `feasibility` | 分配了 >1 种金属工艺（按 `finishesUsed` 保守判定）→ `not_fabricable_jlc_standard`；分配集合 ≤1 种 → `single_finish_preview`（含零金属 solid：`finishesUsed=[]`、`appearance=none`、`effectiveFinish=null`）；flat → `legacy_flat_preserved` |
 | `heightModel` | solid：`solid-single-height`；混合：`continuous-candidate-per-finish` |
 | `finish` | 兼容字段 = `baseFinish`（**不再是**「本次画面的实际工艺」；看 `finishesUsed` / `effectiveFinish`） |
 
@@ -252,16 +252,18 @@ python core/render/finish_render.py --design D.json --out-dir OUT --finish enig
 | 顺序 | 角色 | 判定 | 默认工艺 | 理由 |
 |---|---|---|---|---|
 | 1 | `ring` 挂环区 | 该块 ≥50% 像素落在挂孔焊盘半径 + 0.35mm 的圆内 | HASL | 挂孔周围那圈金属在视觉上最适合厚锡圆顶；是**视觉选择**，不是声称「焊环必须喷锡」 |
-| 2 | `pad` 宽金属区 | ① 最大内切圆直径 `thick ≥ 1.2mm`；② 紧凑度 `fill = 4A/(π·thick²) ≤ 3.0`；③ 宽区域占比 `wideShare ≥ 0.35`（宽区域 = 以内切半径达标像素为核、向外恢复一个半径的开运算近似）。三条同时成立才算 | HASL | 实心圆盘 / 矩形焊盘上厚锡橘皮最出效果。只有 ① 会把粗长线、粗节点连细线也吞掉；② 挡住长粗线（`fill≈4L/(πw)`），③ 挡住「圆点连长细线」 |
+| 2 | `pad` 紧凑宽金属区 | ① 最大内切圆直径 `thick ≥ 1.2mm`；② 紧凑度 `fill = 4A/(π·thick²) ≤ 3.0`；③ 宽区域占比 `wideShare ≥ 0.35`（宽区域 = 以内切半径达标像素为核、向外恢复一个半径的开运算近似）。三条同时成立才算 | HASL | 实心圆盘 / 近方形紧凑块上厚锡橘皮最出效果。只有 ① 会把粗长线、粗节点连细线也吞掉；② 挡住长粗线（`fill≈4L/(πw)`），③ 挡住「圆点连长细线」。**它不等于「矩形焊盘必命中」**：长矩形（如 1.25×3.6mm，fill≈3.67）、环形（厚度 t 时 fill≈4(Ro+Ri)/t）、C/L/十字形通常过不了 `fill≤3`；它们是 main 或按邻接分工。连续近似下半径≥0.6mm 的圆盘 `wideShare≈1`，两边≥1.2mm 的矩形 ≈ `1−(4−π)r²/(ab)`（1.25×3.6mm 约 0.93）。阈值是视觉启发式初值（在夹具与两张真实图上试出来的），不是 DFM 标准 |
 | 3 | `main` 主轮廓 | 面积最大且 ≥ 2.0mm² 的连通块（若它已经是 ring/pad 则不再另设主轮廓，`mainComponent: null`） | ENIG | boundary 模式的最大块就是角色外轮廓 + 主结构线，给最出彩的沉金 |
-| 4 | `silk` 贴白油细线 | 其余金属块外扩 0.30mm 环内，可见 `silk` 像素最多 | ENIG | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
-| 5 | `pale` 贴浅色阻焊细线 | 环内可见 `pale` 最多 | OSP | 暖铜在浅蓝高光块上做点缀 |
-| 6 | `copper` 贴深色阻焊细线 | 环内可见 `copper` 最多 | HASL | 银白线在深蓝底上对比最强 |
-| 7 | `base` 兜底 | 环内没有任何可见图层（`raw_total == 0`） | `--finish`（默认 enig） | 可预期、可重放 |
+| 4 | `silk` 贴白油细线 | 其余金属块的**环内像素**里可见 `silk` 最多。环内像素 = 不属于任何金属、到最近金属的距离 ≤ `ring_mm`、且**最近金属块就是本块**（Voronoi 归属：同时落在两块金属环内的背景像素只计给更近的那一块，不重复计数——这是对「每块外扩环」的近似，密集并行线稿里会出现「更近的邻块把中间丝印计走」） | ENIG | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
+| 5 | `pale` 贴浅色阻焊细线 | 同一环内像素里可见 `pale` 最多 | OSP | 暖铜在浅蓝高光块上做点缀 |
+| 6 | `copper` 贴深色阻焊细线 | 同一环内像素里可见 `copper` 最多 | HASL | 银白线在深蓝底上对比最强 |
+| 7 | `base` 兜底 | **剩余块**（未被 ring/pad/main 选中）的环内没有任何可见图层（`raw_total == 0`） | `--finish`（默认 enig） | 可预期、可重放。注意最大块即使无邻接也是 `main`，不会落 base |
 
 - **平票顺序显式固定**：`TIE_BREAK = ("silk", "pale", "copper")`，写进回执 `tieBreakOrder`，不依赖字典构造顺序。
 - 每块只有一种工艺；`labels` 与 `role_map` 覆盖同一组金属像素。`roles` 面积为「自动角色图 × 最终工艺标签」的交集（被显式改写的区域保留其自动角色，例如白油下的宽金属被改成 OSP 后记为 `osp × pad`）。
 - 阈值写进 `finish.json.zones.*.thresholds`（`padMinMm` / `padMaxFill` / `wideShareMin` / `ringMm` / `mainMinMm2`）；`S` 或阈值非有限数、负数等直接 `ValueError`（渲染器映射为退 2）。
+- `zones.*.componentStats` 逐块记录 `index/areaMm2/role/finish/thickMm/fill/wideShare`（展示精度 3 位小数，原始值未舍入参与判定）：用于回答「这块为什么是这个角色」，也是跨尺度复核的入口。
+- 跨栅格尺度注意：`thick` 由离散 EDT 估计（n 像素宽的轴对齐条带 `thick=2·ceil(n/2)/S`），1.2mm 阈值在 S=14 与 S=28 之间可能让个别近阈值块翻转角色；视觉启发式不承诺亚像素平移不变。
 - 两面独立计算；背面挂环仍用同一块板的通孔坐标（不镜像）。
 - 想改分工：改 `finish_zones.py` 的 `DEFAULT_RULES` 或用 `--zones-file` 显式覆盖；**没有**要求「每种工艺都必须出现」，一张图只分到 2 种是正常结果。
 
@@ -271,17 +273,23 @@ python core/render/finish_render.py --design D.json --out-dir OUT --finish enig
 |---|---|
 | `preview_front.png` / `preview_back.png` / `preview_real.png` | 拟真预览；混合示意时**三张都**在画面上叠加说明条（`annotation.perFile` 记录实际文字、语言、行数、bbox、字号）。中文字体可用 → `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`（`zh-CN`）；不可用 → ASCII `MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD`（`en`）。小图自动缩字号/折行 |
 | `preview_zones.png` / `preview_zones_back.png` | 分区示意图：金=ENIG、银白=HASL、铜橙=OSP、浅银=沉银、蓝灰=沉锡（`zoneLegend` 给出 RGB），不是拟真图 |
-| `zones.json` | `schema: "finish-zones/2"`；`policy` / `feasibility` / `scheme` / `baseFinish` / `effectiveFinish` / `finishesUsed` / `visibleFinishesUsed` / `appearance` / `policyId` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `annotation` / `sides` |
-| `finish.json` | 渲染回执（见 §5 与 §11.1）；`outputs.zones`（前分区图）、`outputs.zonesJson`（`{file, sha256, bytes}`）只在本次确实生成它们时出现 |
+| `zones.json` | `schema: "finish-zones/2"`；`policy` / `feasibility` / `scheme` / `baseFinish` / `effectiveFinish` / `finishesUsed` / `visibleFinishesUsed` / `appearance` / `policyId` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `annotation` / `sides`（每面含 `componentStats`） |
+| `finish.json` | 渲染回执（见 §5 与 §11.1）；`outputs.zones`（前分区图）、`outputs.zonesBack`（背分区图）、`outputs.zonesJson`（`{file, sha256, bytes}`）只在本次确实生成它们时出现。`charm.mjs:collectOutputs` 对这些键**逐项严格校验**：必须是对象、`file` 等于约定文件名、`sha256` 为 64 位 hex 且与磁盘字节一致，并且 `finish.json.inputSha256` 等于同目录 `design.json` 的 sha256；主预览 `front/back/real` 同样按回执哈希校验（缺回执/坏 JSON 时主预览退回存在性检查） |
 | `upstream_previews.json`（charm 写） | design 阶段刚结束时记下上游平涂三图的 sha256 与 `designSha256`；`flat` 只认与清单一致的三图 |
 
 每面 `zones.front/back` 的内容：
 
-- 自动或自动+显式：`policy: "component-adjacency"`、`policyVersion: "2.2.0"`、`rules`、`thresholds`、`tieBreakOrder`、`roleSemantics`、`goldComponents`、`totalAreaMm2`、`zones[].{finish, areaMm2, share, visibleAreaMm2, components, roles[{role, roleZh, areaMm2}]}`、`finishesUsed`、`visibleFinishesUsed`；`mainComponent` 在显式覆盖后按最终标签重算（被切成多种工艺时 `finish: null` 并给 `split`）。有显式覆盖时 `overridden: true`、`explicitZones` 列出名称/坐标系，并把覆盖前的自动决策原样保存在 `automatic`（不再冒充最终统计）。
+- 自动或自动+显式：`policy: "component-adjacency"`、`policyVersion: "2.2.0"`、`rules`、`thresholds`、`tieBreakOrder`、`roleSemantics`、`goldComponents`、`totalAreaMm2`、`zones[].{finish, areaMm2, share, visibleAreaMm2, components, roles[{role, roleZh, areaMm2}]}`、`componentStats`、`finishesUsed`、`visibleFinishesUsed`；`mainComponent` 在显式覆盖后按最终标签重算（被切成多种工艺时 `finish: null` 并给 `split`）。有显式覆盖时 `overridden: true`、`explicitZones` 列出名称/坐标系，并把覆盖前的自动决策原样保存在 `automatic`（不再冒充最终统计）。
 - 纯显式（`scheme=solid` + `--zones-file`）：`policy: "explicit"`、`policyVersion: "1.3.0"`、`zones[].roles` 为空数组、`overridden: true`、`explicitZones`、`roleSemantics` 说明「纯显式分区没有自动角色」。
 - `components` 是最终标签图里该工艺的 8 连通块数（按最终画面重算，不沿用覆盖前的数字）。
 
-**水印失败不发布**：`_add_watermark` 失败会抛异常；渲染器退 2，不写任何图、不提交回执。整组产物（三张图 + 分区图 + `zones.json` + `finish.json`）先在内存备齐，再全部写到同目录临时文件，最后逐个 `os.replace`，**回执最后提交**。这保证正常失败（字体/磁盘/权限/编码）不会留下「无水印的混合图」或半份新产物；但它不是多文件事务：`os.replace` 阶段若被强行杀进程/断电，仍可能新旧混杂（见 §11.7）。成功切换到 solid/flat 后，旧的 `preview_zones*.png` / `zones.json` 会被清掉；`charm.json.outputs.previewZones/zonesJson` 只按本次 `finish.json.outputs` 且哈希匹配时收集。
+**水印失败不发布**：`_add_watermark` 失败会抛异常；渲染器退 2，不写任何图、不提交回执。整组产物（三张图 + 分区图 + `zones.json` + `finish.json`）先在内存备齐，再全部写到同目录临时文件（**mkstemp 后立刻登记**，写中途失败也能清理），最后逐个 `os.replace`，**回执最后提交**。
+
+**发布失败回滚（v1.4 新增）**：替换前把每个目标的旧字节读进内存（旧时不存在记 None）；任一 `os.replace` 抛 OSError（例如目标被占用）时，把已替换的文件按旧字节恢复、旧时不存在的删除、清理全部临时文件，然后退 2，stderr 说明「已回滚到本组发布前的状态」。若连回滚也失败，stderr 明确说「目录可能新旧混杂，请不要把本次目录结果当成有效的一组」，**不再声称旧结果完好**。仍不覆盖「替换阶段被强杀/断电」——那不会进入 except；见 §11.7。
+
+**输入/输出冲突保护（v1.4 新增）**：`--design` 或 `--zones-file` 若与任何写入/清理目标（三张预览、两张分区图、`zones.json`、`finish.json`）是同一文件身份（规范化路径相同或 `samefile`，涵盖硬链接/大小写别名），在**任何写入或清理之前**退 2，输入字节不被改动。`--design OUT/design.json`（与 out-dir 同目录但文件名不同）是安全的、允许的；`--zones-file OUT/zones.json` 这种同名冲突会被拒绝。成功切换到 solid/flat 后，旧的 `preview_zones*.png` / `zones.json` 会被清掉；`charm.json.outputs.previewZones/zonesJson/previewZonesBack` 只按本次 `finish.json.outputs` 且哈希匹配时收集。
+
+`elapsedMs` 是**发布前**的处理耗时（渲染、水印、分区图、PNG 编码、回执组装），不含 `os.replace` 发布与旧派生物清理。
 
 `--finish flat` 的来源校验：charm 跑过 design 阶段会写 `upstream_previews.json`。`flat` 校验 `designSha256` 与三图 sha256：一致 → `legacySource: "upstream-design-stage"`；不一致 → 退 2（提示这三张图可能已被拟真渲染改写过，要回退就重跑 charm）；没有清单（例如独立调用 python 渲染器）→ 字节原样保留但 `legacySource: "unverified"` 并在 `legacyWarning` 里明说不能证明是上游平涂。无论哪种情况，`flat` 都**不改写**图像字节。
 
@@ -294,6 +302,7 @@ python core/render/finish_render.py --design D.json --out-dir OUT --finish enig
   2. 每种实际出现的工艺用同一个 `d_gold` 生成自己的连续候选高度（HASL 圆顶+团块、ENIG 拉丝等，噪声仍只对该工艺生成、RNG 顺序固定）；
   3. 每种工艺的候选高度各自平滑求法线/AO，再用**该工艺的材质**只对属于它的像素着色（GGX 复杂计算从「每种工艺一次全图」降到「各自像素数」）；阻焊/丝印用共享的几何参考表面。
   - 效果：同一块连续铜/金走线被显式分区切成两半时，颜色/粗糙度在边界切换，但不会因为高度拼接求导多出一条假的几何沟槽或 AO 暗线；真实外边缘的 HASL 圆顶仍在（d_gold 在真实边缘归零）。
+  - 候选工艺只有一种时（例如 solid + zones 全覆成单一工艺）：直接复用已算出的 `_fields(h)`，不重复高斯/梯度着色场（v1.4）。真实噪声下各工艺候选表面的噪声本不相同，颜色边界两侧的法线会有细微差异——那是材质各自的微表面起伏，不是把材质标签当金属边缘造成的阶跃。
   - 这是「连续铜面上的材质与微表面比较」近似，不模拟真实选择性处理交界的镀层台阶、侧蚀或掩膜痕；HASL 的 `0.24mm` 级圆顶是视觉参数，**不是**工厂镀层厚度声明。
 - v1.2 的混合路径是对每种工艺各自的 `EDT(该工艺标签)` 求高度再拼起来统一求导——会在**显式切分**的连续金属内部产生假沟槽；v1.3 已替换。自动分区按整块分配时不触发该问题。
 
@@ -305,43 +314,46 @@ python core/render/finish_render.py --design D.json --out-dir OUT --finish enig
 
 ### 11.7 局限与边界（诚实清单）
 
+- **发布/回滚边界**：正常 OSError（目标被占用/权限）会触发回滚并恢复旧字节（有注入测试：第 2 个替换失败、回执替换失败）；回滚本身失败时错误信息明确说目录可能混杂；强杀/断电仍可能新旧混杂。
 - **混合图不可据此下单**：`feasibility: not_fabricable_jlc_standard` 是保守标记；不要拿 `--finish-scheme mixed` 的图配 `fabcheck orderable=true` 当成可制造证据（Gerber 没变，仍是整板单一工艺的几何）。
 - **`jlc-standard` 过 = 本项目的策略约束过**，不是工厂认证；银/锡等工艺开放情况未核验。
-- **整组发布非事务**：正常失败不覆盖旧结果；但 `os.replace` 序列被强杀/断电时可能新旧混杂（未实现不可变运行目录 + 指针切换）。
+- **整组发布**：正常失败（含替换阶段的 OSError）会回滚到旧字节；但 `os.replace` 序列被强杀/断电时可能新旧混杂（未实现不可变运行目录 + 指针切换）。
 - **水印是叠加在画面底部说明条**（占底部约 2mm 边距 / 小图会折行），不是另加页脚画布；极端宽高比或极小画幅（缩到 6px 仍放不下）会让混合渲染明确失败（退 2），不会静默出无水印图。
-- **分区是视觉启发式**：centerline 等密集粗网格线稿里，`main` 可能是整张网 → 整板几乎全 ENIG（v2.2 实测：舞狮女孩 centerline 模式 ENIG 877.3mm² 含 main 873.5、HASL 23.3 贴深底细线、OSP 12.4 贴浅底细线；v2.0 曾因只看厚度把 98% 判成 HASL pad）。它不是「智能理解语义」，是规则可解释的启发式。
+- **分区是视觉启发式**：`pad` 只认「紧凑宽金属」（圆盘/近方形紧凑块）；长矩形、环形、C/L/十字形、细长带孔焊盘可能不命中而落 main 或按邻接分工。跨栅格尺度下近阈值块可能翻转。centerline 等密集粗网格线稿里，`main` 可能是整张网 → 整板几乎全 ENIG（v2.2 实测：舞狮女孩 centerline 模式 ENIG 877.3mm² 含 main 873.5、HASL 23.3 贴深底细线、OSP 12.4 贴浅底细线；v2.0 曾因只看厚度把 98% 判成 HASL pad）。它不是「智能理解语义」，是规则可解释的启发式。
 - **`preview_zones.png` 是色块示意**，按最终标签着色（不表现丝印遮挡）；拟真图才带水印。
 - **交叉平台**：CJK 字体路径只列了 Windows / 常见 Linux / macOS 的若干位置；找不到时自动 ASCII 文案并记 `language: "en"`。
 
-### 11.8 验证（2026-12-19 本机实测）
+### 11.8 验证（2026-12-19 本机实测，v1.4.0 复跑）
 
 ```bash
-# 单元 + 集成（20 项）：分区策略、回执口径、水印/失败不发布、显式覆盖、flat 来源、清理
+# 单元 + 集成（26 项）：分区策略、回执口径、水印/失败不发布、发布回滚、输入冲突、显式覆盖、flat 来源、清理、holes/board-local
 vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v
 # 旧渲染器单测（11 项，确定性/ΔE/flat/非法参数）仍须全过
 vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_render.py
-node --test test/finish-render.test.mjs          # 7 项（含混合/CLI 参数）
+node --test test/finish-render.test.mjs          # 8 项（含 mixed/CLI 参数/collectOutputs 严格校验）
 node scripts/check-finish-gates.js               # 原闸门 17/17
 node test/charm-gate.mjs && node test/cli-contract.mjs   # 21/21、25/25
 ```
 
 实测（2026-12-19，同一台机器，`vendor/anime-pcb-charm/.venv` 的 python；分母/口径写清）：
 
-- **舞狮女孩 55mm / 2 层 / mask `#2C4E8A` / `--line-mode boundary --gold-dense 0.75 --preprocess=false`**，v1.3.0 `--finish enig --finish-scheme mixed`：总开窗金属 **443.575 mm²**（495 块），`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；ENIG **104.536 mm²**（`main` 98.096 + `silk` 6.44，36 块；可见 103.972）、HASL **300.158 mm²**（`ring` 2.101 + `copper` 298.057，381 块；可见 299.328）、OSP **38.881 mm²**（`pale`，78 块）；`heightModel=continuous-candidate-per-finish`；渲染 elapsed **30.3 s**（渲染器回执 `elapsedMs=30304`，含水印与写盘；同机 v1.2 约 37–39 s 仅是量级参考）。`mainComponent.index=2`。
+- **舞狮女孩 55mm / 2 层 / mask `#2C4E8A` / `--line-mode boundary --gold-dense 0.75 --preprocess=false`**，v1.4.0 `--finish enig --finish-scheme mixed`：总开窗金属 **443.575 mm²**（495 块），`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；ENIG **104.536 mm²**（`main` 98.096 + `silk` 6.44，36 块；可见 103.972）、HASL **300.158 mm²**（`ring` 2.101 + `copper` 298.057，381 块；可见 299.328）、OSP **38.881 mm²**（`pale`，78 块）；`heightModel=continuous-candidate-per-finish`；`elapsedMs=32270`（发布前处理耗时，含逐工艺 `_fields` 与 7 次 PNG 编码；v1.3 同机单次为 30304ms——单次实测有波动，不构成性能承诺）。`mainComponent.index=2`。
 - **同一设计 centerline 线稿**（`--line-mode centerline --gold-dense 0.65`，其余同上）v1.3.0：ENIG **877.286 mm²**（`main` 873.546 + `silk` 3.74，17 块）、HASL **23.344 mm²**（`copper`，82 块）、OSP **12.36 mm²**（`pale`，67 块）；elapsed **28.6 s**。对比 v2.0 曾报 HASL 896.819mm²（`pad` 873.546）——参数/策略改了，见 §11.9。
-- **夹具** `test/fixtures/finish/design.json`（合成几何；v1.3.0，`ppmm=14, renderPpmm=14`）：总开窗 178.735mm²（8 块），`finishesUsed=[hasl,osp]`（benchmark：夹具里贴白油的细线四周是深色/浅色阻焊而非白油，自动策略没有把 ENIG 分给任何块，这是策略结果不是缺工艺）；HASL **151.974 mm²**（`ring` 4.959 + `pad` 147.015，4 块；可见 151.704）、OSP **26.760 mm²**（`pale`，4 块）；`mainComponent: null`（最大块先被判成 pad）；elapsed **1.2 s**。`annotation.perFile.preview_real.png`：`lines: 2, fontPx: 9, language: zh-CN`（小图自动折行）。
-- 旧的 11 项单测与闸门 17/17 在 v1.3.0 下仍全过（ΔE 等读数见闸门日志；`version` 参与种子，所以 PNG 字节与 v1.2/v1.0 不同，属预期）。
+- **夹具** `test/fixtures/finish/design.json`（合成几何；v1.3.0 测值，`ppmm=14, renderPpmm=14`）：总开窗 178.735mm²（8 块），`finishesUsed=[hasl,osp]`；HASL **151.974 mm²**（`ring` 4.959 + `pad` 147.015，4 块；可见 151.704）、OSP **26.760 mm²**（`pale`，4 块）；`mainComponent: null`（最大块先被判成 pad）；elapsed **1.2 s**。`annotation.perFile.preview_real.png`：`lines: 2, fontPx: 9, language: zh-CN`（小图自动折行）。v1.4：舞狮女孩 front `bbox [324,1069,831,1106] fontPx 18 lines 1`；`real` 为 `2 行 fontPx 9`。e2e（v1.4.0）：舞狮女孩 exit 0、8 阶段全 0、`fabcheck.orderable=true`、`warnings=[]`、`outputs` 含 `previewZonesBack`；夹具脸 exit 0、`finishesUsed=[enig,hasl,osp]`（ENIG 6.111 main / HASL 21.195 ring+copper / OSP 0.903 pale）、`elapsedMs=19981`；夹具脸 `--finish flat` exit 0、`legacySource=upstream-design-stage`、`outputs` 无 zones 系列。
+- 旧的 11 项单测与闸门 17/17 在 v1.4.0 下仍全过（ΔE 等读数见闸门日志；`version` 参与种子，所以 PNG 字节与 v1.2/v1.0 不同，属预期）。
 
-### 11.9 变更文件与回滚（v1.1 → v1.3）
+### 11.9 变更文件与回滚（v1.1 → v1.4）
 
 | 文件 | 角色 |
 |---|---|
-| `core/render/finish_zones.py` | 新增 v2.2.0：连通块级角色（挂环/宽金属三条件/主轮廓/可见邻接三分法/平票/兜底）、EDT 邻接、LUT 上色、`return_roles`、阈值校验 |
-| `core/render/finish_render.py` | v1.3.0：mixed 别名、策略校验、水印（中文/ASCII/折行/失败即失败）、整组临时文件发布、`zones.json` schema 2、显式分区先到优先 + 板框局部坐标系 + holes、最终标签统一生成报告/可见统计、连续候选表面高度模型、逐像素着色、flat 来源校验、旧派生物清理 |
-| `core/charm.mjs` / `core/ops.mjs` | `--finish` / `--mask-color` / `--finish-scheme` / `--finish-policy` / `--zones-file`；`upstream_previews.json` 写入；`outputs.previewZones/zonesJson` 按回执校验；CLI 参数表 |
+| `core/render/finish_zones.py` | v2.2.0：连通块级角色（挂环/紧凑宽金属三条件/主轮廓/可见邻接三分法/平票/兜底）、EDT 最近块邻接、LUT 上色、`return_roles`、阈值校验、`componentStats` 逐块诊断 |
+| `core/render/finish_render.py` | v1.4.0：mixed 别名、策略校验、水印（中文/ASCII/折行/统一 pad·gap 布局/失败即失败）、整组临时文件发布 + 替换失败回滚、输入/输出重名拦截、`zones.json` schema 2、显式分区先到优先 + board-local(平移 +minx,+miny) + holes、最终标签统一生成报告/整数计数可见集合（solid 空金属/全遮挡也按真实像素）、连续候选表面高度模型、逐像素着色、单候选复用 fields、flat 来源校验、旧派生物清理、`outputs.zonesBack` |
+| `core/charm.mjs` / `core/ops.mjs` | `--finish` / `--mask-color` / `--finish-scheme` / `--finish-policy` / `--zones-file`；`upstream_previews.json` 原子写入（design 前清旧清单、三图须本轮新鲜、失败撤旧清单并记 `UPSTREAM_MANIFEST` warning）；导出的 `collectOutputs` 严格校验回执条目/哈希/设计绑定；CLI 参数表 |
 | `docs/finish-rendering.md` | §1–§10 v1.0 原理；§11 v1.3 混合示意 |
 | `docs/research/jlc-finish-mixing.md` | 嘉立创查证记录（证据强度分级） |
 | `docs/review/*` | GPT-6.1 Sol × Lead 的迭代记录与决定 |
-| 测试 | `core/render/test_finish_render.py`（11）、`core/render/test_finish_zones.py`（20）、`test/finish-render.test.mjs`（7）、`scripts/check-finish-gates.js` |
+| 测试 | `core/render/test_finish_render.py`（11）、`core/render/test_finish_zones.py`（26）、`test/finish-render.test.mjs`（8）、`scripts/check-finish-gates.js` |
+
+v1.4.0 复跑：`test_finish_zones.py` 26/26 OK（32.2s）、`test_finish_render.py` 11/11 OK（35.4s）、`node --test test/finish-render.test.mjs` 8/8 pass（12.4s）、`check-finish-gates.js` exit 0、`charm-gate.mjs` 21/21、`cli-contract.mjs` 25/25。
 
-回滚：`--finish solid`（默认）回到整板单工艺；`--finish flat` 回到上游平涂（需来源清单）。代码回滚按上表文件逐轮回退；v1.3 的混合算法变更只在 `finish_render.py`，`finish_zones.py` v2.2 可独立替换为旧版（但回执/测试契约按版本对应）。
+回滚：回到整板单工艺用 `--finish <enig|hasl|osp|silver|tin> --finish-scheme solid`（默认即是）；`--finish flat` 回到上游平涂（需来源清单）。代码回滚按上表文件逐轮回退；v1.3 的混合算法变更只在 `finish_render.py`，`finish_zones.py` v2.2 可独立替换为旧版（但回执/测试契约按版本对应）。

```

### 附件 7：`docs/research/jlc-finish-mixing.md` 的 diff

```diff
diff --git a/docs/research/jlc-finish-mixing.md b/docs/research/jlc-finish-mixing.md
index b0831e1..7764df5 100644
--- a/docs/research/jlc-finish-mixing.md
+++ b/docs/research/jlc-finish-mixing.md
@@ -3,10 +3,10 @@
 > 查证日期：2026-12-18（Asia/Shanghai）。证据来自嘉立创 / JLCPCB 官方页面；**本次查证只读到网页文字，没有保存截图**，页面以后可能改版。
 > 重要边界：本文只回答「嘉立创标准打样下，表面处理是不是整板选一种」这一件事。**它不核验**：某个工艺在你的层数 / 厚度 / 颜色 / 加急档位是否开放、价格多少、是否可下单。本仓库的 `fabcheck` 也只做 Gerber/DFM 检查，不核验工厂能力；三者不要混为一谈。
 
-## 1. 结论（限本文证据范围）
+## 1. 结论（限本文证据范围；区分「直接引文」与「项目推论」）
 
-- **嘉立创标准打样的表面处理是在整单上选一种，整板统一施工。** 我们没有找到任何嘉立创官方页面/官方回复说可以在同一块板上按区域分配 ENIG / HASL / OSP。官方帮助与官方问答给出的行为与「整板单一工艺」一致。
-- 具体到用户设想的「金手指镀金、其余喷锡 / OSP」：官方帮助写明金手指只有选 ENIG 才是金，选 HASL 会被锡覆盖；官方问答里工作人员直接回复做不了「先喷锡、金手指保护后再镀金」。生产侧的说法是「N 款合拼作业」，外露铜要么喷锡、要么沉金。
+- **依据本次已查官方页面，本项目保守采用「整板单一表面处理」约束**（项目推论）：没有找到任何嘉立创官方页面/官方回复列举或说明可以在同一块板上按区域分配 ENIG / HASL / OSP。**「未找到官方支持说明」不等于穷尽嘉立创所有服务能力**，也不证明行业里只有一种合法做法；如要确认，请直接向嘉立创客服咨询你的具体设计。
+- **直接引文支持的场景**：官方帮助写明金手指是否镀金取决于整板选的表面处理（选 ENIG 才是金，选 HASL 会被锡覆盖）；2021 年官方问答里工作人员直接回复做不了「先喷锡、金手指保护后再镀金」，并称生产采用「N 款合拼作业」、外露铜要么喷锡要么沉金。这些直接支持「金手指 + 其余喷锡」这类做法在官方口径下不可行；将两者推广到所有工艺组合属于**项目推论**。
 - 因此，在本仓库里：**整板单一 finish 是「符合本项目所依据的标准打样约束」的预览形态；混合 finish 只能当示意**。`--finish-policy jlc-standard` 这个开关检查的是「本项目的单一表面处理约束」，不是「工厂已确认这个工艺可下单」。
 
 ## 2. 官方来源与原文
@@ -23,13 +23,13 @@
 
 ## 3. 逐项核对
 
-| 同一块板上的组合 | 依据嘉立创官方页面 / 回复 | 依据 |
+| 同一块板上的组合 | 本项目依据已查页面采取的判断（推论） | 依据 |
 |---|---|---|
 | 部分 ENIG + 部分 HASL | 官方无此选项；金手指随整板工艺走；官方回复做不了局部保护后单独镀金 | E1、E2 |
 | ENIG + OSP 分区 / HASL + OSP 分区 | 未见任何官方支持说明；表面处理按整单选一种；外露铜要么喷锡要么沉金 | E1、E2、E3（要点） |
 | 金手指镀硬金 + 其余沉金 | 2021 年官方回复称目前不做镀金、做沉金；金手指在 ENIG 下也是沉金 | E2（时效性注意） |
 | 整板一种表面处理 + 图形开窗（有的地方露金属、有的地方被阻焊盖住） | **这是图形，不是混工艺**：整板仍是同一种表面处理 | E1 的行为与该模型一致 |
-| 同一块板两种阻焊颜色 / 两种丝印颜色 | 不在本次查证范围；标准打样下单页按整板一个阻焊色，本仓库 `--mask` 也是整板一色 | 未作为证据引用，仅说明本仓库行为 |
+| 同一块板两种阻焊颜色 / 两种丝印颜色 | 不在本次查证范围（没有查）；本仓库 `--mask` 整板一色只是本仓库行为 | 未作为证据引用 |
 
 ## 4. 对 pcb-auto 的含义（不要把「策略通过」读成「可下单」）
 

```
