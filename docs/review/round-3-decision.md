# Round 3 · Lead 对 GPT-6.1 Sol 第二轮对抗性审查的处置（v1.4.0 → v1.5.0）

- GPT-6.1 Sol 回复：`round-3-review.md`（2026-12-19T09:28:54+08:00，Jarvis `gpt-6.1-sol`，通道 `jarvis-responses`，用量 input 33,379 / output 8,443 tokens；审的是 `a40cb24` 相对 `a681f4a` 的 diff）。
- GPT 的结论：「v1.4 的主要修复确有实质进展，但暂不建议直接收敛」；两个 P1（无效回执放宽主预览校验；mtime 启发式仍可能给旧拟真图签发上游平涂来源）+ 一个确定的回滚诊断错误 + 一个没有测到声称语义的 Voronoi 夹具；并列出 Round 4 的 3 个断言。
- Lead 处置：**两条 P1 与两条 P2（#3 运行身份、#4 清理失败）全部采纳**；其余按 GPT 的「记为已知局限」处理。产出 **v1.5.0**（渲染器与 charm）。

## 逐条处置

| GPT # | 严重度 | 问题 | 决定 | 落点与证据 |
|---|---|---|---|---|
| 1 | P1 | `readFinishReceipt` 返回 null 后主预览 `main()` 退回 `p(name)`：坏 JSON / 结构错 / 设计哈希不符 / 缺 design 反而放宽主预览校验 | 采纳：`readFinishReceipt` 改三态 `{state:'missing'|'invalid'|'valid', reason?}`；`collectOutputs(outDir, {allowWithoutReceipt=false, expectedRunId=null})`：`valid` 时主预览与派生产物都走哈希校验；`invalid` 全部 null（即使 `allowWithoutReceipt`）；`missing` 默认全 null，仅显式 `allowWithoutReceipt:true` 时主预览退回存在性；`expectedRunId` 给出且与回执 `runId` 不符 → 视为 invalid | Node `collectOutputs：valid 时逐项哈希校验…`、`collectOutputs：invalid（坏 JSON / 结构错 / 设计哈希不符 / 缺 design）与 missing 都不放宽主预览`：坏 JSON、outputs 数组、设计哈希不符、缺 design 四种情况三张主预览 + 三项派生产物全 null |
| 2 | P1 | mtime 窗口仍可为旧拟真图签发 `upstream-design-stage`（只重写 front、保留新近 back/real） | 采纳「design 独立暂存」的等价做法：`charmOp` 在 design 开始前 `isolateUpstreamPreviews(outDir)` 把旧三图 + 旧清单 `rename` 进隐藏备份目录 `.upstream_old_<pid>_<ts>/`；design 失败/缺产物 → `restoreUpstreamPreviews` 把旧图移回；成功后 `recordUpstreamManifest` 只从根目录现存三图签清单（缺任一张 → 失败撤清单 + `UPSTREAM_MANIFEST` warning），`finally` 里 `discardUpstreamBackup` 丢弃旧图；清单写 `method:"design-stage-isolated"`；mtime 降为 −2s sanity | Node `上游平涂来源：design 前隔离旧三图；只重写 front 的 design 拿不到强来源证明`：隔离后根目录三图 + 旧清单都不存在；只重写 front → `recordUpstreamManifest` 返回 `{ok:false}`、警告含「缺 preview_back.png」、不写清单、旧 back 不出现；正常三图重写 → 清单 `method=design-stage-isolated`、哈希逐项匹配、无 `.upstream_*` 残留；mtime 早于阶段开始 → 拒绝 |
| 3 | P2 | 「匹配当前设计」≠「属于本轮运行」（同 design 换 finish/seed/zones 时旧回执仍被收） | 采纳强语义：charm 在构建 render 计划时 `randomUUID()` 生成 `renderRunId`，以 `--run-id` 传给渲染器写进回执 `runId`（flat 与正常回执都写；不进种子、不影响画面；独立调用为 null）；`charmOp` 调 `collectOutputs(outDir, {expectedRunId: renderRunId})`。文档同时把不带 `expectedRunId` 的导出函数契约写成「目录中当前自洽的结果」 | 渲染器 `--run-id`；`charm.mjs` 计划/回执/收集三处；Node runId 不符/缺失 → 全部 null；e2e 回执 `runId` 非空（见下） |
| 4 | P2 | 发布成功后旧派生物清理失败被 `except OSError: pass` 吞掉，目录可能残留旧 zones 而静默成功 | 采纳：清理失败收集到 `cleanup_errors`，新结果仍提交（rc 0，回执有效），但 stderr 打印「警告：新结果已提交（finish.json 是唯一有效凭据），但以下旧派生物清理失败、目录里仍可能残留旧文件：…」 | `test_29`：mixed → solid 注入 `os.unlink(zones.json)` 失败 → rc 0、stderr 含「清理失败/zones.json/finish.json 是唯一有效凭据」、回执不含 `zonesJson`、旧 `zones.json` 仍在而其他旧派生物被清 |
| 回滚诊断错误（GPT 提到） | — | 回滚循环复用 `path`，报错目标名变成最后一个回滚项；`rolled_back` 语义把「快照失败」也说成「已回滚」 | 采纳：`_PublishError(msg, state)` 四态 `snapshot_failed / tmp_failed / rolled_back / rollback_failed`；`failed_target = basename(path)` 在回滚循环前保存；回滚循环变量改名 `rb_target`；消息写明「替换 <目标> 失败…已按旧字节回滚（共恢复 N 个已替换目标）」；`run_render` 原样带出 `e` 消息 | `test_27` 故障矩阵：空目录替换第 2 个失败 → `rolled_back`、报错含 `b.png` 不含「a.png 失败」、目录空；旧结果回执替换失败 → 旧字节全恢复、报错 `finish.json`；目标为目录 → `snapshot_failed`、0 次 replace、无临时文件；替换 b 失败且回滚 a 也失败 → `rollback_failed`、消息含「替换 b.png 失败」「回滚失败」「a.png」「可能新旧混杂」、a.png 为新内容 b/finish 为旧内容、无临时文件；回执对象不可序列化 → `tmp_failed`、0 次 replace、旧字节不变 |
| Voronoi 夹具（GPT 提到） | — | 旧 test_26 丝印到两线等距（1px 对 1px），不能证明「最近块」语义 | 采纳：重写为非等距——左线 cols 10..11、右线 cols 14..15、丝印 col 13（到右 1px、到左 2px）→ 右线 `silk`→ENIG，左线无邻接→`base`=OSP；断言逐块 role/finish 与两线像素标签 | `test_26` |
| 性能/跨尺度/字体可读性等 | — | GPT 同意记为已知局限 | 不做，文档 §11.7 已列（固定物理分区栅格、性能矩阵、强杀事务、字体渲染可读性自动证明） | §11.7 |

### Lead 自己顺手修正的

- `componentStats` 语义：v1.4 里它出现在带显式覆盖的顶层报告，但内容是覆盖前的自动分配。v1.5：无覆盖时留顶层；有覆盖时只在 `automatic.componentStats`，最终归属看按最终标签重算的 `zones`（`finish_zones.py` 注释 + `_effective_report`）。
- `_publish_group` 回滚只恢复字节（不恢复权限/mtime/硬链接身份）——文档写明。

## Lead 复跑（v1.5.0，2026-12-19，worktree `finish-mixed`）

| 检查 | 结果 |
|---|---|
| `python -m unittest core/render/test_finish_zones.py` | **29/29 OK** |
| `python -m unittest core/render/test_finish_render.py` | **11/11 OK** |
| `node --test test/finish-render.test.mjs` | **10/10 pass** |
| `node scripts/check-finish-gates.js` | exit 0 |
| `node test/charm-gate.mjs` | PASS 21/21 |
| `node test/cli-contract.mjs` | PASS 25/25 |
| e2e 舞狮女孩 mixed | exit 0；8 阶段全 0；`fabcheck.orderable=true`；`v1.5.0`；回执 `runId=3eb192c0…`；`warnings=[]`；`outputs` 含 `previewZonesBack`；`elapsedMs=31577`；分区数字与 v1.4 相同：ENIG 104.536（main 98.096+silk 6.44）/ HASL 300.158（ring 2.101+copper 298.057）/ OSP 38.881（pale），总 443.575mm²（495 块） |
| e2e 夹具脸 mixed | exit 0；8 阶段全 0；`orderable=true`；`v1.5.0`；`runId=833c2fd3…`；`finishesUsed=[enig,hasl,osp]`；`elapsedMs=19315`；`warnings=[]` |
| e2e 夹具脸 flat | exit 0；`v1.5.0`；`runId=28945a0d…`；`legacySource=upstream-design-stage`；`outputs` 无 zones 系列；`warnings=[]` |

三条 e2e 的 `upstream_previews.json` 均为 `method=design-stage-isolated`、`previews={front,back,real}`；`out/` 下无 `.upstream_*` 隐藏目录残留（隔离备份已在 design 成功后丢弃）。

### 实测数字

- `test_finish_zones.py` 29/29 OK（35.8s）；`test_finish_render.py` 11/11 OK（35.1s）；`node --test test/finish-render.test.mjs` 10/10 pass；`check-finish-gates.js` exit 0；`charm-gate.mjs` 21/21；`cli-contract.mjs` 25/25。
- 舞狮女孩 mixed v1.5：总开窗 443.575mm²（495 块）；ENIG 104.536（main 98.096+silk 6.44；可见 103.972）、HASL 300.158（ring 2.101+copper 298.057；可见 299.328）、OSP 38.881（pale；可见 38.881）；front bbox `[324,1069,831,1106]` fontPx 18 lines 1；real lines 2。
- 夹具脸 mixed v1.5：`elapsedMs=19315`、`finishesUsed=[enig,hasl,osp]`（ENIG 6.111 main / HASL 21.195 ring+copper / OSP 0.903 pale）。

## 收敛判断

GPT 在 Round 3 给的收敛判据：两条 P1 修复并通过负例后可以收敛；收敛不要求解决强杀事务、跨尺度稳定或全面性能基准，但边界必须如实写进文档。v1.5 已按此实现并复跑。是否再送 Round 4 由时间/配额决定——若送，问题是「v1.5 的两条 P1 修复（三态回执 + runId；design 前隔离）是否成立、是否引入新问题」。
