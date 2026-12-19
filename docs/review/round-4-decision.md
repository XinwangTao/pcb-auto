# Round 4 · Lead 对 GPT-6.1 Sol 收敛核验的处置（v1.5.0 → v1.6.0）

- GPT-6.1 Sol 回复：`round-4-review.md`（2026-12-19T09:41:44+08:00，Jarvis `gpt-6.1-sol`，通道 `jarvis-responses`，用量 input 29,720 / output 7,054 tokens；审的是 `eff405b` 相对 `a40cb24` 的 diff + §11 全文）。
- GPT 的结论：Round 3 的 6 项发现中，**原 #1 P1、原 #2 P1（来源混用反例）、#3、#4、回滚诊断、Voronoi 夹具均已解决**；但新增 3 个必须修正的边界：R1 恢复失败后仍删唯一备份（确定的逻辑错误）、R2 `finish.json` 是目录时算 `missing`、R3 `expectedRunId + allowWithoutReceipt` 组合可绕过运行身份；文档仍有矛盾与过强承诺。收敛判据里「边界必须如实写入文档」尚未满足。
- Lead 处置：**R1、R2、R3 与文档修正全部采纳**，落成 **v1.6.0**。

## 逐条处置

| GPT # | 严重度 | 问题 | 决定 | 落点与证据 |
|---|---|---|---|---|
| R1 | P2 | `restoreUpstreamPreviews` 在恢复 rename 失败后仍调 `discardUpstreamBackup`，会把备份里最后一份旧字节删掉；恢复不保证「完整恢复旧状态」 | 采纳：重写 `restoreUpstreamPreviews(outDir, rec, deps)`（`deps` 仅供测试注入 rename/exists/rmdir，默认真实 fs）：成功移回项进 `restored`；rename 失败项进 `failed[{name, backup, error}]` 且**旧字节保留在备份、不删**；根目录已有同名新文件（design 部分写出后失败）进 `conflicts[{name, backup, reason}]`，**不覆盖新文件、旧字节保留在备份**；只有全部恢复成功才删空备份目录；存在失败/冲突时保留 `backupDir`。`describeRestore(res)` 生成一行诊断（含每个失败/冲突项的备份绝对路径）；`charmOp` 在 design 退出非 0 / 缺产物两条路径用它写 stderr 警告，并把 `upstreamRestore{restored,failed,conflicts,backupDir,warning}` 放进失败信封。旧来源清单保持撤销，不随文件恢复。**不保证完整恢复旧状态**——docs §11.7 与 `upstream_previews.json` 行已改口 | Node `Round 4 负例：恢复失败/根目录冲突时保留旧备份并可定位，不删除最后一份旧字节`：注入「恢复 back 的 rename 抛 EPERM」+ 根目录已有新 front → `restored=[preview_real.png]`、`failed=[preview_back.png @ backupBack]` 且 `readFileSync(backupBack)` 仍是旧字节、`conflicts=[preview_front.png]` 且旧 front 在备份里、根目录新 front 未被覆盖；`backupDir` 存在且 `describeRestore` 含「preview_back.png 恢复失败」「preview_front.png 冲突」「旧字节保留在」与备份路径；无失败/冲突的对照 → `backupDir=null`、备份目录被移除、诊断为空 |
| R2 | P2 | `readFinishReceipt` 用 `!isFile(fp)` 把「finish.json 是目录」当 `missing`，兼容开关下放行主预览 | 采纳：先判路径是否存在（`existsSync`）：不存在 → `missing`；存在但不是普通文件 → `invalid`（reason「存在但不是普通文件（目录/不可读）」）。`invalid` 即使 `allowWithoutReceipt:true` 也全部 null | Node `Round 4 负例：finish.json 为目录 → invalid；expectedRunId 优先于 allowWithoutReceipt`：目录型 finish.json → `state=invalid`，`allow=false/true` 两档六项渲染产物全 null |
| R3 | P2 | 缺回执 + `allowWithoutReceipt` 时 `main()` 走存在性，绕过 `expectedRunId` | 采纳：`expectedRunId` 非空时优先——`res.state==='missing'` 直接改判 `invalid`（reason「调用方要求本轮 runId，但没有 finish.json」）；`runId` 不符仍 invalid；`allowWithoutReceipt` 不能覆盖。`expectedRunId` 为空串/null/undefined 视同未给出 | 同一 Node 负例：无回执 + `{expectedRunId:'this-run', allowWithoutReceipt:true}` → 六项全 null；对照不给 `expectedRunId` → 主预览按存在性；空串 `expectedRunId` → 视同未给出 |
| 文档 | — | `readFinishReceipt` 注释「missing=文件不存在」与实现不一致；`restore` 承诺过强；§11 可能仍有旧句；确定性说「所有产物逐字节一致」与 `elapsedMs`/`runId` 矛盾；性能矩阵/字体可读性未在 §11.7 明说 | 采纳：§11.7 重写「来源证明的边界」「collectOutputs 的语义」「发布不是强杀/断电安全的整组事务」「分区与显示是视觉启发式」（明写**未完成**全面性能矩阵、**未自动证明**字体渲染可读性）；§11.6 确定性改为「图像与分区内容在测试锁定字段上一致；`finish.json` 整体不逐字节相同（elapsedMs 每次不同、runId 每轮新 UUID）」；§11.4 `finish.json`/`upstream_previews.json` 行改口；`policyVersion` 纯显式改为「`<渲染器版本>`（v1.6.0 起为 `"1.6.0"`）」；`_effective_report` 纯显式 `policyVersion` 取 `VERSION`；`componentStats` 有覆盖时只在 `automatic` | `test_08/09/14` 等；文档见 `docs/finish-rendering.md` §11 |
| 已知局限 | — | GPT 建议最终保留的三条 | 采纳写入 §11.7 与最终回复：① 发布不是强杀/断电安全的整组事务，回滚只恢复字节；② 来源保证依赖受控、无并发写入的编排，旧清单兼容/无清单 unverified 不等价于 v1.5+ 隔离来源证明；③ 分区与显示是视觉启发式，跨尺度近阈值角色可能翻转，性能矩阵与字体可读性未自动证明，混合图不能作为可下单证据 | §11.7 |

### 顺手修正

- `_effective_report` 纯显式分支的 `policyVersion` 原写死 `"1.3.0"`，改为 `VERSION`（v1.6.0 起为 `"1.6.0"`）。
- `test_28` 改名为 `test_28_single_candidate_matches_solid` 并在 docstring 写明「只证明数值等价，不证明 `_fields` 只算一次（重复计算同样会过）；复用优化本身是代码审查项」。
- `test_14` 增加断言：有显式覆盖时顶层无 `componentStats`、`automatic.componentStats` 非空。

## Lead 复跑（v1.6.0，2026-12-19，worktree `finish-mixed`）

| 检查 | 结果 |
|---|---|
| `python -m unittest core/render/test_finish_zones.py` | **29/29 OK**（33.9 s；含新断言：无覆盖时 `componentStats` 在顶层、纯显式 `policyVersion=="1.6.0"`） |
| `python -m unittest core/render/test_finish_render.py` | **11/11 OK** |
| `node --test test/finish-render.test.mjs` | **12/12 pass**（含「Round 4 负例」两新增用例） |
| `node scripts/check-finish-gates.js` | exit 0 |
| `node test/charm-gate.mjs` | PASS 21/21 |
| `node test/cli-contract.mjs` | PASS 25/25 |
| e2e（舞狮女孩 mixed / 夹具脸 mixed / 舞狮女孩整板 ENIG / 夹具脸 flat） | 见下方 |

### e2e 实测（v1.6.0）

- 舞狮女孩 mixed：exit 0、8 阶段全 0、`fabcheck.orderable=true`、`version=1.6.0`、`runId=71c90399…`、`warnings=[]`、`outputs` 含 `previewZonesBack`、`elapsedMs=31447`；ENIG 104.536（main 98.096+silk 6.44）/HASL 300.158（ring 2.101+copper 298.057）/OSP 38.881（pale），总 443.575mm²（495 块），与 v1.4/v1.5 相同。
- 夹具脸 mixed：exit 0、8 阶段全 0、`orderable=true`、`runId=71ff5d2e…`、`finishesUsed=[enig,hasl,osp]`、`elapsedMs=19315`、`warnings=[]`。
- 舞狮女孩整板 ENIG（`--finish enig`）：exit 0、8 阶段全 0、`orderable=true`、`finishesUsed=visibleFinishesUsed=[enig]`、`effectiveFinish=enig`、`elapsedMs=25646`、`warnings=[]`、`outputs` 无 zones 系列。
- 夹具脸 flat：exit 0、`runId=908844ba…`、`legacySource=upstream-design-stage`、`outputs` 无 zones 系列、`warnings=[]`、`elapsedMs=16`。
- 四条 e2e 的 `upstream_previews.json` 均为 `method=design-stage-isolated`、`previews={front,back,real}`；`out/` 下无 `.upstream_*` 残留。

## 收敛结论

GPT Round 3 的收敛判据：「两项 P1 修复并通过负例后可以收敛；不要求解决强杀事务、跨尺度稳定或全面性能基准，但边界必须如实写进文档」。v1.6 后：两条 P1 已解决并通过负例（Round 3 原反例 + R1/R2/R3 边界新增负例）；边界已按 Round 4 意见如实写入 §11.7。Lead 判定：**已收敛**，剩余为文档已列明的已知局限。
