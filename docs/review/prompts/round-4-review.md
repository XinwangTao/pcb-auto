# Round 4 · 请 GPT-6.1 Sol 做「收敛核验」：你 Round 3 的两条 P1 与两条 P2 已落成 v1.5.0

你是 **GPT-6.1 Sol**。Round 3 你审了 Lead 的 v1.4.0（提交 `a40cb24`，相对 v1.3 `a681f4a` 的 diff）并给出 4 条实质发现 + 回滚诊断错误 + Voronoi 夹具问题，结论是「暂不建议直接收敛；两条 P1 修复并通过负例后可以收敛」。Lead 已实现为 **v1.5.0**（提交 `eff405b`，分支 `feat/finish-mixed-rendering`）。**本轮请你核验收敛**：逐条检查 v1.5 是否真的解决了你 Round 3 的发现、有没有引入新 bug；若仍有真问题请指出；若你认为可以收敛，请明确说「可以收敛」并写出收敛判据的逐项核对。你没有文件系统/执行工具，全部上下文在本 prompt；不要臆造行号。中文作答。

## 你 Round 3 的发现 → Lead 的处置

| 你 # | 处置 | 落点/测试 |
|---|---|---|
| 1 [P1] 无效回执反而放宽主预览校验（坏 JSON/结构错/设计哈希不符/缺 design → `readFinishReceipt` null → `main()` 退回存在性） | 采纳：`readFinishReceipt(outDir)` 返回三态 `{state:'missing'|'invalid'|'valid', reason?, receipt?}`；`collectOutputs(outDir, {allowWithoutReceipt=false, expectedRunId=null})`：`valid` → 主预览与派生产物都按回执条目哈希校验；`invalid` → 主预览与派生产物**全部 null**（即使传 `allowWithoutReceipt:true`）；`missing` → 默认全 null，仅显式 `allowWithoutReceipt:true` 时主预览退回存在性、派生产物仍 null；`expectedRunId` 给出且 ≠ 回执 `runId` → 视为 invalid | Node `collectOutputs：valid 时逐项哈希校验…`、`collectOutputs：invalid（坏 JSON / 结构错 / 设计哈希不符 / 缺 design）与 missing 都不放宽主预览`：坏 JSON、outputs 数组、设计哈希不符、缺 design.json 四种情况三张主预览+三项派生产物全 null（坏 JSON 即使带 allowWithoutReceipt 也全 null）；missing 默认全 null、显式兼容才放主预览且派生产物 null |
| 2 [P1] mtime 窗口仍可为旧拟真图签发 `upstream-design-stage`（只重写 front、保留新近 back/real） | 采纳「独立暂存」的等价做法：`charmOp` 在 design 开始前 `isolateUpstreamPreviews(outDir)` 把旧三图 + 旧清单 `rename` 进隐藏备份目录 `.upstream_old_<pid>_<ts>/`；design 非 0 或缺产物 → `restoreUpstreamPreviews` 把旧图移回（已存在的根目录新图不被覆盖）；成功后 `recordUpstreamManifest(outDir, backup, designStartedMs)` 只从根目录现存三图签清单（缺任一张 → 失败：撤旧清单、不写坏文件、返回 warning；`finally` 丢弃备份）；清单写 `method:"design-stage-isolated"`；mtime 只作 −2s sanity | Node `上游平涂来源：design 前隔离旧三图；只重写 front 的 design 拿不到强来源证明`：隔离后根目录三图+旧清单都不存在；只重写 front → `recordUpstreamManifest` 返回 `{ok:false}`、warning 含「缺 preview_back.png」、不写清单、旧 back 不出现；正常三图重写 → 清单 `method=design-stage-isolated`、哈希逐项匹配、无 `.upstream_*` 残留；mtime 早于阶段开始 → 拒绝。e2e 三条 `method=design-stage-isolated`、`warnings=[]`、`out/` 无 `.upstream_*` 残留 |
| 3 [P2] 「匹配当前设计」≠「属于本轮运行」（同 design 换 finish/seed/zones 旧回执仍被收） | 采纳强语义：charm 构建 render 计划时 `randomUUID()` 生成 `renderRunId`，以 `--run-id` 传给渲染器写进回执 `runId`（flat 与正常回执都写；不进种子、不影响画面；独立调用为 null）；`charmOp` 调 `collectOutputs(outDir, {expectedRunId: renderRunId})`。文档同时把不带 `expectedRunId` 的导出函数契约写成「目录中当前自洽的结果」 | 渲染器 `--run-id`；`charm.mjs` 计划/回执/收集三处；Node runId 不符/缺失 → 全部 null；e2e 回执 `runId` 非空（3eb192c0… / 833c2fd3… / 28945a0d…） |
| 4 [P2] 发布成功后旧派生物清理失败被 `except OSError: pass` 吞掉 | 采纳：清理失败收集到 `cleanup_errors`，新结果仍提交（rc 0，回执有效），但 stderr 打印「警告：新结果已提交（finish.json 是唯一有效凭据），但以下旧派生物清理失败、目录里仍可能残留旧文件：…」 | `test_29`：mixed→solid 注入 `os.unlink(zones.json)` 失败 → rc 0、stderr 含「清理失败/zones.json/finish.json 是唯一有效凭据」、回执不含 `zonesJson`、旧 `zones.json` 仍在而其他旧派生物被清 |
| 回滚诊断错误（你提到的确定 bug） | 采纳：`_PublishError(msg, state)` 四态 `snapshot_failed / tmp_failed / rolled_back / rollback_failed`；`failed_target = basename(path)` 在回滚循环前保存；回滚循环变量改名 `rb_target`；消息写明「替换 <目标> 失败…已按旧字节回滚（共恢复 N 个已替换目标）」；`run_render` 原样带出 `e` 消息 | `test_27` 故障矩阵：空目录替换第 2 个失败 → `rolled_back`、报错含 `b.png` 不含「a.png 失败」、目录空；旧结果回执替换失败 → 旧字节全恢复、报错 `finish.json`；目标为目录 → `snapshot_failed`、0 次 replace、无临时文件；替换 b 失败且回滚 a 也失败 → `rollback_failed`、消息含「替换 b.png 失败」「回滚失败」「a.png」「可能新旧混杂」、a.png 为新内容 b/finish 为旧内容、无临时文件；回执对象不可序列化 → `tmp_failed`、0 次 replace、旧字节不变 |
| Voronoi 夹具（等距不能证最近块） | 采纳：重写为非等距——左线 cols 10..11、右线 cols 14..15、丝印 col 13（到右 1px、到左 2px）→ 右线 silk→ENIG，左线无邻接→base=OSP；断言逐块 role/finish 与两线像素标签 | `test_26` |
| 性能矩阵/跨尺度/字体可读性自动证明 | 按你的建议记为已知局限（§11.7 已列） | 文档 |

Lead 自己顺手修正：`componentStats` 在 v1.4 里出现在带显式覆盖的顶层报告但内容是覆盖前的自动分配 → v1.5：无覆盖时留顶层，有覆盖时只放在 `automatic.componentStats`（最终归属看按最终标签重算的 `zones`）；回滚只恢复字节（不恢复权限/mtime/硬链接身份）——文档写明。

**Lead 复跑（v1.5.0，2026-12-19，worktree）**：`test_finish_zones.py` **29/29 OK**（35.8s）；`test_finish_render.py` **11/11 OK**（35.1s）；`node --test test/finish-render.test.mjs` **10/10 pass**；`check-finish-gates.js` exit 0；`charm-gate.mjs` 21/21；`cli-contract.mjs` 25/25。e2e 舞狮女孩 mixed：exit 0、8 阶段全 0、`fabcheck.orderable=true`、`v1.5.0`、回执 `runId` 非空、`warnings=[]`、`outputs` 含 `previewZonesBack`、`elapsedMs=31577`；分区数字与 v1.4 相同：ENIG 104.536（main 98.096+silk 6.44）/HASL 300.158（ring 2.101+copper 298.057）/OSP 38.881（pale），总 443.575mm²（495 块）。夹具脸 mixed：exit 0、`[enig,hasl,osp]`、`elapsedMs=19315`、`warnings=[]`。夹具脸 flat：exit 0、`legacySource=upstream-design-stage`、`outputs` 无 zones 系列、`warnings=[]`。三条的 `upstream_previews.json` 均 `method=design-stage-isolated`、`previews={front,back,real}`、`out/` 无 `.upstream_*` 残留。

## 你要交付的（严格按此结构，中文）

### A. 对你 Round 3 每条发现的逐项核验（表格或列表）
每条：`你 Round 3 # → 结论（已解决 / 部分解决 / 未解决 / 新问题）→ 依据（引用下方附件中的代码/测试）`。若发现新 bug：`[P0/P1/P2] 文件:函数/行为 → 反例 → 后果 → 建议修法`。重点攻击：
- **三态/runId**：`collectOutputs` 的 `expectedRunId` 仅在 `res.state==='valid'` 时参与——`fin` 已被设 null 后 `res.state` 被改 'invalid'，但后续 `verified()` 只看 `fin` 是否为 null；`main()` 在 `fin` 为 null 时看 `res.state === 'missing' && allowWithoutReceipt`——runId 不符时 `res.state` 被改为 'invalid'，OK？`allowWithoutReceipt` 默认值解构在 `opts=null` 时的行为（`opts || {}` OK）；`readFinishReceipt` 对 `fin.inputSha256` 大写 hex 的 `toLowerCase` 比较；`design.json` 是目录时 `isFile` false → invalid；`finish.json` 是目录时 `isFile` false → missing → 显式兼容下主预览按存在性放行（这算放宽吗？）。
- **runId 与「本轮」**：`renderRunId` 在 `plan` 构建时生成，`charmOp` 里 `spec.runId` 从 plan 里取——若 `--dry-run` 只打印计划不执行，runId 随机但不落盘，无影响；若 render 阶段超时/失败 → 不 collect；`collectOutputs` 用 `expectedRunId: renderRunId`，若 render 阶段被跳过（spec 不存在？render 总是存在）`renderRunId` 为 null → `expectedRunId: null` 会关闭 runId 核对（`expectedRunId !== null && !== undefined` 才比对）——render 阶段被跳过时主预览会退回什么？`render` 阶段校验产物含 `finish.json`，所以成功路径一定有。
- **隔离/恢复**：`isolateUpstreamPreviews` 用 `renameSync` 移图——若旧三图中某张是**目录**或只读，`renameSync` 失败 → `failed` 记录，design 成功后 `recordUpstreamManifest` 检测 `failed.length` → 失败撤清单；但 design 失败时 `restoreUpstreamPreviews` 会把成功移走的移回、失败留在原地的仍在——OK？`restoreUpstreamPreviews` 之后 `discardUpstreamBackup` 删备份里剩余文件——若 restore 中某张 `renameSync(m.to, m.from)` 因 `m.from` 已存在而跳过，随后 `discardUpstreamBackup` 会删掉备份里的旧图——此时根目录已有本轮新图（失败路径下根目录不应有新图，除非 design 部分写了 front 后才失败，此时 front 新图保留、旧 front 被删）→ 旧状态没有完全恢复，文档说「失败/缺产物时移回」是否过强？`recordUpstreamManifest` 的 `finally` 丢弃备份——若 manifest 写失败（磁盘满），旧图备份也被丢弃，根目录留下的是本轮 design 的新图（不是旧图），flat 会 unverified——可接受？`method` 字段是自证的，flat 的 Python 校验并不检查 `method`；旧版清单（无 method）仍能通过 flat 校验吗（向后兼容）？
- **发布状态机**：`_publish_group` 中 `originals` 快照用 `open(path,'rb')` 读目录会抛 `IsADirectoryError`（OSError 子类）→ `snapshot_failed`；但若 `open` 抛 `PermissionError`（文件不可读）也 `snapshot_failed`；回滚循环里 `originals.get(rb_target)` 对「旧时不存在」的项是 None → `os.unlink(rb_target)` 删除本次新建的——若该目标已被别的进程删除，`os.path.exists` false 跳过——OK；`rollback_failed` 时 `cleanup_tmps()` 仍执行；`run_render` 的 `except _PublishError as e: return _die("发布失败，本次没有提交成功回执：%s" % e, 2)`——对 `snapshot_failed` 说「本次没有提交成功回执」正确吗（没替换任何东西，旧回执还在）？对 `rollback_failed` 说「本次没有提交成功回执」可能不准确（回执可能已替换？回执是最后一个，若失败发生在回执替换，回执还是旧的；若失败发生在更早、回执还没动，也还是旧的；若回滚失败，回执可能……只有「回执已成功替换」之后没有更多目标，所以失败必在回执之前或就是回执 → 回执要么旧要么被回滚失败留在新？回执替换成功后循环结束不会失败 → 所以回执总是旧的或不存在，除非回滚失败把已替换的回执……回执是最后一个，在它之前失败时回执尚未替换。OK？请核）。`test_27` 的 (c) 用 `mock.patch.object(finish_render.os, "replace", side_effect=real_replace) as sp` 断言 `sp.call_count == 0`——`_publish_group` 里快照失败前没调用 replace，OK；`test_27` (e) `json.dump({"bad": object()})` 抛 TypeError 在写临时文件阶段 → `tmp_failed`；`tmp_paths` 里已登记的临时文件清理了；OK。
- **测试是否真能杀死错误实现**：`test_27` 的 (d) 中 `flakyD` 对 `a.png` 第 2 次 replace 抛错——第 1 次是发布 a、第 2 次是回滚 a；但回滚循环 `reversed(replaced)` 在「b 失败」时 `replaced=[a]`，回滚 a 是第 2 次 a replace → 抛错 → `rollback_fail` 含 a → `rollback_failed`；消息含「替换 b.png 失败」；OK。`test_28` 用 `np.testing.assert_allclose(r_one, r_solid, rtol=0, atol=1e-6)`——F==1 复用 fields 路径与 solid 路径 `gold_col` 的着色输入是否逐位相同（`nx[m][:,None]` vs solid 的 `_shade_metal(nx,ny,nz,fin,ao)` 全图）——浮点上 `allclose` 能过吗（Lead 实测过了，但你判断这个测试是否真证明「复用」而不是「恰好近似」：如果实现没有复用 fields 而是又算了一遍 `_fields(hc)`，结果也会近似相等 → 测试是否杀不死「没复用」的错误实现？）。
- **文档**：`docs/finish-rendering.md §11` 是否还有与 v1.5 代码不符的句子（例如「来源：三图须本轮新鲜」是否已改口为隔离语义；「发布失败回滚」段落是否已更新为状态机；「missing 兼容」是否写明）；`round-3-decision.md` 有无事实错误。

### B. 收敛判定
明确回答：**可以收敛 / 仍需修复（列出必须修的项）**。若可以收敛：逐项核对你在 Round 3 写的收敛判据（「两项 P1 修复并通过负例后可以收敛；不要求解决强杀事务、跨尺度稳定或全面性能基准，但边界必须如实写进文档」），并列出你认为**必须保留为已知局限**的 1–3 条（供最终交付说明）。

### C. 若还有下一轮：你希望核验的 1–2 个断言（若已收敛，写「无」）

---

## 附件（commit `eff405b`，v1.4.0 `a40cb24` → v1.5.0 `eff405b`）

### 附件 1：`core/charm.mjs` 的 diff

```diff
diff --git a/core/charm.mjs b/core/charm.mjs
index 34c3981..20619a7 100644
--- a/core/charm.mjs
+++ b/core/charm.mjs
@@ -29,9 +29,9 @@
  * @module pcb-auto/charm
  */
 
-import { createHash } from 'node:crypto'
+import { createHash, randomUUID } from 'node:crypto'
 import {
-  copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
+  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
 } from 'node:fs'
 import { homedir } from 'node:os'
 import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
@@ -1192,7 +1192,11 @@ function buildStagePlan(conf, charmDir) {
   if (conf.finishScheme && conf.finishScheme !== 'solid') renderArgv.push('--finish-scheme', conf.finishScheme)
   if (conf.zonesFile) renderArgv.push('--zones-file', conf.zonesFile)
   if (conf.finishPolicy) renderArgv.push('--finish-policy', conf.finishPolicy)
-  plan.push({ name: 'render', cmd: 'uv', argv: renderArgv, cwd: charmDir, timeoutMs: T.render })
+  // 本轮运行 token：写进回执 runId；之后 collectOutputs 只收 runId 对得上的回执（证明「本轮运行写的」）。
+  // 不进种子、不影响画面；每次 charm 调用/每次 plan 构建都生成新的。
+  const renderRunId = randomUUID()
+  renderArgv.push('--run-id', renderRunId)
+  plan.push({ name: 'render', cmd: 'uv', argv: renderArgv, cwd: charmDir, timeoutMs: T.render, runId: renderRunId })
 
   if (conf.fabcheck) {
     plan.push({
@@ -1355,33 +1359,56 @@ function adaptGerber(ctx, conf, compat) {
 const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
 
 /**
- * 读 out-dir 里本轮提交的 finish.json，并校验它与同目录 design.json 的绑定（inputSha256）。
- * 任何缺失/坏 JSON/类型不对/设计哈希对不上 → null（调用方据此拒收所有渲染派生产物）。
+ * 读 out-dir 的 finish.json，并校验它与同目录 design.json 的绑定（inputSha256）。
+ * 明确三态，不把「缺失」和「坏了/对不上」混成 null：
+ *   { state: 'missing' }                         —— 文件不存在（例如只跑到上游 design、没有 render）
+ *   { state: 'invalid', reason }                 —— 存在但坏 JSON / 结构不对 / 设计哈希对不上 / design.json 缺
+ *   { state: 'valid', receipt }                  —— 结构合法且绑定当前 design.json
+ * 注意：valid 只证明「这组文件与一份绑定当前 design 字节的回执自洽」，**不**证明它是本轮运行写的；
+ * 本轮身份由 runId（charm 生成、传给渲染器写进回执、收集时核对）建立。
  */
-function readFinishReceipt(outDir) {
+export function readFinishReceipt(outDir) {
+  const fp = join(outDir, 'finish.json')
+  if (!isFile(fp)) return { state: 'missing' }
+  let fin
+  try {
+    fin = JSON.parse(readFileSync(fp, 'utf8'))
+  } catch (e) { return { state: 'invalid', reason: `finish.json 不是合法 JSON：${e.message}` } }
+  if (!fin || typeof fin !== 'object' || Array.isArray(fin)) return { state: 'invalid', reason: 'finish.json 顶层不是对象' }
+  if (!fin.outputs || typeof fin.outputs !== 'object' || Array.isArray(fin.outputs)) return { state: 'invalid', reason: 'finish.json.outputs 不是对象' }
+  if (!SHA256_HEX_RE.test(String(fin.inputSha256 || ''))) return { state: 'invalid', reason: 'finish.json.inputSha256 不是 64 位 hex' }
+  const designFile = join(outDir, 'design.json')
+  if (!isFile(designFile)) return { state: 'invalid', reason: '同目录缺 design.json，无法核对回执绑定' }
   try {
-    const fin = JSON.parse(readFileSync(join(outDir, 'finish.json'), 'utf8'))
-    if (!fin || typeof fin !== 'object' || Array.isArray(fin)) return null
-    if (!fin.outputs || typeof fin.outputs !== 'object' || Array.isArray(fin.outputs)) return null
-    if (!SHA256_HEX_RE.test(String(fin.inputSha256 || ''))) return null
-    const designFile = join(outDir, 'design.json')
-    if (!isFile(designFile)) return null
     const designSha = createHash('sha256').update(readFileSync(designFile)).digest('hex')
-    if (designSha !== String(fin.inputSha256).toLowerCase()) return null
-    return fin
-  } catch { return null }
+    if (designSha !== String(fin.inputSha256).toLowerCase()) return { state: 'invalid', reason: 'design.json 的 sha256 与回执 inputSha256 不一致' }
+  } catch (e) { return { state: 'invalid', reason: `读 design.json 失败：${e.message}` } }
+  return { state: 'valid', receipt: fin }
 }
 
 /**
- * 只收「本轮 finish.json.outputs 明确列出、文件名/类型/64 位摘要格式都合法、且与磁盘字节哈希一致」的产物。
- * 主预览与派生产物走同一验证；没有 finish.json（例如上游没跑到 render）时主预览退回存在性检查。
+ * 收集 out-dir 的产物清单：存在的给绝对路径，没产出的给 null。
+ *
+ * 契约（v1.5 起，窄而明确）：
+ *  - 回执 valid：三张主预览（front/back/real）与分区派生产物（zones/zonesBack/zonesJson）**都**按回执条目校验：
+ *    条目必须是对象、file 必须等于约定文件名、sha256 必须是 64 位 hex 且与磁盘字节一致；缺条目/坏条目一律 null。
+ *  - 回执 invalid（坏 JSON/结构不对/设计哈希不符/缺 design）：主预览与派生产物**全部 null**（校验失败不放宽信任）。
+ *  - 回执 missing：默认也全部 null；仅当调用方显式传 `allowWithoutReceipt: true`（兼容旧 out-dir / 只跑上游的
+ *    调用方）时，主预览退回「存在即可」的 p(name)，派生产物仍为 null。
+ *  - `expectedRunId`：给出时要求回执 `runId` 与之相等，否则视为 invalid（用于证明「本轮运行写的」）。
+ *  - 其余文件（design/preprocess/report/eda/gerber 等）不由渲染回执管辖，仍按存在性给出。
  */
-export function collectOutputs(outDir) {
+export function collectOutputs(outDir, opts = {}) {
+  const { allowWithoutReceipt = false, expectedRunId = null } = opts || {}
   const p = (name) => {
     const f = join(outDir, name)
     return isFile(f) ? f : null
   }
-  const fin = readFinishReceipt(outDir)
+  const res = readFinishReceipt(outDir)
+  let fin = res.state === 'valid' ? res.receipt : null
+  if (fin && expectedRunId !== null && expectedRunId !== undefined) {
+    if (String(fin.runId || '') !== String(expectedRunId)) { fin = null; res.state = 'invalid'; res.reason = '回执 runId 与本轮 token 不一致（不是本轮写的）' }
+  }
   const verified = (name, key) => {
     const f = p(name)
     if (!f || !fin) return null
@@ -1394,7 +1421,11 @@ export function collectOutputs(outDir) {
       return actual === String(ent.sha256).toLowerCase() ? f : null
     } catch { return null }
   }
-  const main = (name, key) => (fin ? verified(name, key) : p(name))
+  const main = (name, key) => {
+    if (fin) return verified(name, key)
+    if (res.state === 'missing' && allowWithoutReceipt) return p(name)
+    return null
+  }
   return {
     // 预清洗产物：关掉 preprocess 时它不存在 ⇒ null（不是空串，见上面的注释）。
     preprocessedImage: p('preprocessed.png'),
@@ -1414,6 +1445,94 @@ export function collectOutputs(outDir) {
   }
 }
 
+/** 上游平涂三图的名字（与 finish_render.py 的 outputs 键一一对应）。 */
+const UPSTREAM_PREVIEWS = [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]
+
+/**
+ * design 阶段开始前把 out-dir 里已有的这三张预览 + 旧来源清单移进隐藏备份目录。
+ * 这样 design 之后还留在根目录的三图只可能是本轮 design 写出的；旧图即便 mtime 很新也不会被当成本轮来源。
+ * 返回 { dir, moved: [{name, from, to}], failed: [name] }。
+ */
+export function isolateUpstreamPreviews(outDir) {
+  const dir = join(outDir, `.upstream_old_${process.pid}_${Date.now()}`)
+  const rec = { dir, moved: [], failed: [] }
+  try { unlinkSync(join(outDir, 'upstream_previews.json')) } catch { /* 本来就没有 */ }
+  for (const [, name] of UPSTREAM_PREVIEWS) {
+    const from = join(outDir, name)
+    if (!isFile(from)) continue
+    try {
+      mkdirSync(dir, { recursive: true })
+      const to = join(dir, name)
+      renameSync(from, to)
+      rec.moved.push({ name, from, to })
+    } catch { rec.failed.push(name) }
+  }
+  return rec
+}
+
+/** 把备份里根目录已不存在的文件移回去（design 失败/缺产物时恢复旧状态）；随后删空备份目录。 */
+export function restoreUpstreamPreviews(outDir, rec) {
+  if (!rec) return
+  for (const m of rec.moved) {
+    try {
+      if (!existsSync(m.from) && existsSync(m.to)) renameSync(m.to, m.from)
+    } catch { /* 恢复失败：保留备份目录里的副本，不删它 */ }
+  }
+  discardUpstreamBackup(rec)
+}
+
+/** 丢弃备份（design 成功后旧平涂三图已过时）；只删备份目录里登记过的文件，成功才删空目录。 */
+export function discardUpstreamBackup(rec) {
+  if (!rec) return
+  let left = 0
+  for (const m of rec.moved) {
+    try { if (existsSync(m.to)) unlinkSync(m.to) } catch { left++ }
+  }
+  if (!left) { try { rmdirSync(rec.dir) } catch { /* 空目录删不掉也无妨 */ } }
+}
+
+/**
+ * design 成功后写 upstream_previews.json（临时文件 + rename 原子替换），并丢弃旧图备份。
+ * 强来源的前提：调用方在 design 前用 isolateUpstreamPreviews 把旧三图移走了，所以这里根目录里存在
+ * 的三图只可能是本轮 design 写出的；mtime 只作 sanity（不早于本阶段开始）。
+ * 返回 { ok: true, manifest } 或 { ok: false, warning }（失败时撤掉旧清单，不写坏文件）。
+ */
+export function recordUpstreamManifest(outDir, designBackup, designStartedMs) {
+  const manifestPath = join(outDir, 'upstream_previews.json')
+  let tmpManifest = null
+  try {
+    if (designBackup && designBackup.failed.length) {
+      throw new Error(`旧 ${designBackup.failed.join('/')} 隔离失败（仍留在根目录），无法证明根目录三图都由本轮 design 写出`)
+    }
+    const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
+    const previews = {}
+    for (const [key, fn] of UPSTREAM_PREVIEWS) {
+      const fp = join(outDir, fn)
+      if (!isFile(fp)) throw new Error(`design 阶段结束后缺 ${fn}（旧图已隔离，说明本轮 design 没有写出它）`)
+      if (statSync(fp).mtimeMs < designStartedMs - 2000) throw new Error(`${fn} 的修改时间早于本次 design 阶段`)
+      previews[key] = { file: fn, sha256: shaOf(fp) }
+    }
+    const manifest = {
+      schema: 'charm-upstream-previews/1',
+      designSha256: shaOf(join(outDir, 'design.json')),
+      previews,
+      writtenAt: new Date().toISOString(),
+      method: 'design-stage-isolated',   // 旧三图在 design 前被移走 → 这里的三图是本轮 design 写出的
+    }
+    tmpManifest = join(outDir, `.upstream_previews.${process.pid}.tmp`)
+    writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2) + '\n')
+    renameSync(tmpManifest, manifestPath)
+    tmpManifest = null
+    return { ok: true, manifest }
+  } catch (e) {
+    try { unlinkSync(manifestPath) } catch { /* 已不存在 */ }
+    return { ok: false, warning: `上游平涂来源清单（upstream_previews.json）没能写出：${e.message}。之后 --finish flat 将无法证明保留的是上游平涂（会标 legacySource=unverified，校验不了旧清单）` }
+  } finally {
+    if (tmpManifest) { try { unlinkSync(tmpManifest) } catch { /* ignore */ } }
+    discardUpstreamBackup(designBackup)   // 旧平涂图已被本轮 design 取代
+  }
+}
+
 // ─────────────────────────────────────────────────────────────────────────────
 // EDA 探活 / JSON 解析
 // ─────────────────────────────────────────────────────────────────────────────
@@ -1689,24 +1808,30 @@ export async function charmOp(args = {}, opt = {}) {
   // 与 design 完全同形 —— 所以不需要第二套退出码语义。
   let preprocessReading = null
   let upstreamManifestWarning = null
+  let renderRunId = null
   for (const name of ['preprocess', 'design', 'export', 'gerber', 'render']) {
     const spec = plan.find((s) => s.name === name)
     if (!spec) continue
-    // design 重跑前先撤掉旧清单：本次 design 失败时不会留一份指向旧图的 provenance。
+    const designStartedMs = Date.now()
+    let designBackup = null
     if (name === 'design') {
-      try { unlinkSync(join(conf.outDir, 'upstream_previews.json')) } catch { /* 本来就没有 */ }
+      // 隔离：旧三图 + 旧清单先移进隐藏备份目录。之后根目录的三图只能来自本轮 design；
+      // design 失败/缺产物时再把旧图移回（见下面两个失败分支）。
+      designBackup = isolateUpstreamPreviews(conf.outDir)
     }
-    const designStartedMs = Date.now()
     const { rec, r } = await execStage(ctx, spec)
     if (rec.exitCode !== 0) {
+      if (designBackup) restoreUpstreamPreviews(conf.outDir, designBackup)
       return { ...stageEnvelope(ctx, rec, r, charmDir), dir: conf.outDir }
     }
     const check = checkStageOutputs(name, conf.outDir)
     if (check.missing.length) {
+      if (designBackup) restoreUpstreamPreviews(conf.outDir, designBackup)
       return missingOutputsEnvelope(ctx, name, conf.outDir, check)
     }
     // 读数只在前一步成功、产物已验之后才取：失败路径的理由在 stderr，不在这些旁注里。
     if (name === 'preprocess') preprocessReading = parsePreprocessReadout(r.out)
+    if (name === 'render' && spec.runId) renderRunId = spec.runId
     if (name === 'design') {
       /*
        * 上游平涂三图此刻刚由 design 阶段写出，还没有被 render 的拟真渲染覆盖。
@@ -1717,32 +1842,8 @@ export async function charmOp(args = {}, opt = {}) {
        * （否则可能是上一轮遗留的旧图，不给它背书）。任何一步失败：撤掉旧清单并记一条 warning，
        * 让 flat 走 legacySource=unverified / 或明确失败，而不是让旧清单冒充本轮来源。
        */
-      const manifestPath = join(conf.outDir, 'upstream_previews.json')
-      let tmpManifest = null
-      try {
-        const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
-        const previews = {}
-        for (const [key, fn] of [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]) {
-          const fp = join(conf.outDir, fn)
-          if (!isFile(fp)) throw new Error(`design 阶段结束后缺 ${fn}`)
-          if (statSync(fp).mtimeMs < designStartedMs - 2000) throw new Error(`${fn} 的修改时间早于本次 design 阶段，可能是上一轮遗留文件`)
-          previews[key] = { file: fn, sha256: shaOf(fp) }
-        }
-        tmpManifest = join(conf.outDir, `.upstream_previews.${process.pid}.tmp`)
-        writeFileSync(tmpManifest, JSON.stringify({
-          schema: 'charm-upstream-previews/1',
-          designSha256: shaOf(join(conf.outDir, 'design.json')),
-          previews,
-          writtenAt: new Date().toISOString(),
-        }, null, 2) + '\n')
-        renameSync(tmpManifest, manifestPath)
-        tmpManifest = null
-      } catch (e) {
-        upstreamManifestWarning = `上游平涂来源清单（upstream_previews.json）没能写出：${e.message}。之后 --finish flat 将无法证明保留的是上游平涂（会标 legacySource=unverified，校验不了旧清单）`
-        try { unlinkSync(manifestPath) } catch { /* 已不存在 */ }
-      } finally {
-        if (tmpManifest) { try { unlinkSync(tmpManifest) } catch { /* ignore */ } }
-      }
+      const dm = recordUpstreamManifest(conf.outDir, designBackup, designStartedMs)
+      if (!dm.ok) upstreamManifestWarning = dm.warning
     }
   }
 
@@ -1858,7 +1959,8 @@ export async function charmOp(args = {}, opt = {}) {
     }
   }
 
-  const outputs = collectOutputs(conf.outDir)
+  // 本轮 token：render 阶段确实以这个 runId 调了渲染器；回执里 runId 对不上（或缺失）→ 主预览/派生产物全部 null
+  const outputs = collectOutputs(conf.outDir, { expectedRunId: renderRunId })
   const at = now()
   const sha = (() => {
     try { return createHash('sha256').update(readFileSync(conf.imagePath)).digest('hex') } catch { return '' }

```

### 附件 2：`core/render/finish_render.py` 的 diff

```diff
diff --git a/core/render/finish_render.py b/core/render/finish_render.py
index 0beb1ab..e32da72 100644
--- a/core/render/finish_render.py
+++ b/core/render/finish_render.py
@@ -53,7 +53,7 @@ import tempfile
 import time
 from pathlib import Path
 
-VERSION = "1.4.0"
+VERSION = "1.5.0"
 RENDERER = "finish_render.py"
 DEFAULT_MASK = "#2C4E8A"
 BG_SRGB = (247, 246, 242)
@@ -699,6 +699,9 @@ def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
         rep["totalAreaMm2"] = round(total / (S * S), 3)
         rep["zones"] = rows
         rep["overridden"] = bool(zones)
+        # componentStats 是自动阶段的逐块诊断：未被显式覆盖时留在顶层；有覆盖时只放进 automatic（不再代表最终归属）
+        if not zones and "componentStats" in auto_rep:
+            rep["componentStats"] = auto_rep["componentStats"]
         # 主轮廓的最终归属：按角色图里的 main 像素统计（显式覆盖可能把它切给多种工艺）
         mc = auto_rep.get("mainComponent")
         if mc and zones and role_map is not None and roles_mod is not None and hasattr(roles_mod, "_ROLE_INDEX"):
@@ -724,7 +727,8 @@ def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
             rep["explicitZones"] = [{"finish": z["finish"], "name": z["name"],
                                      "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones]
             rep["automatic"] = {"zones": auto_rep.get("zones", []), "mainComponent": auto_rep.get("mainComponent"),
-                                "totalAreaMm2": auto_rep.get("totalAreaMm2")}
+                                "totalAreaMm2": auto_rep.get("totalAreaMm2"),
+                                "componentStats": auto_rep.get("componentStats", [])}
     else:
         rep = {"policy": "explicit", "policyVersion": VERSION, "totalAreaMm2": round(total / (S * S), 3),
                "zones": rows, "overridden": True,
@@ -1115,27 +1119,31 @@ def _json_bytes(obj):
 
 
 class _PublishError(Exception):
-    """发布阶段失败：rolled_back=True 表示已把旧文件全部恢复；False 表示回滚也失败了（目录可能处于混杂状态）。"""
+    """发布阶段失败，区分四种状态：
+    state="snapshot_failed"  —— 读旧文件快照就失败了；未做任何替换，目标原有文件未被本函数改动。
+    state="tmp_failed"       —— 写临时文件失败；未做任何替换，已尝试清理临时文件。
+    state="rolled_back"      —— 替换中失败，已把已替换的目标按旧字节恢复（旧时不存在则删除），临时文件已清理。
+    state="rollback_failed"  —— 替换中失败且回滚也有失败项：目录可能新旧混杂，不能当成有效一组。
+    ``rolled_back`` 是旧属性（= state in ("snapshot_failed","tmp_failed","rolled_back")，即「没有留下本次新提交」）。
+    """
 
-    def __init__(self, msg, rolled_back, detail=""):
+    def __init__(self, msg, state):
         super().__init__(msg)
-        self.rolled_back = rolled_back
-        self.detail = detail
+        self.state = state
+        self.rolled_back = state in ("snapshot_failed", "tmp_failed", "rolled_back")
 
 
 def _publish_group(out_dir, items, commit_obj, commit_name):
     """整组发布：产物与回执先全部写到同目录临时文件，再逐个 os.replace，回执最后提交。
 
-    替换失败时**回滚**：发布前把每个目标文件的旧字节读进内存（不存在记 None）；替换中途失败就把已替换的文件
-    按旧字节恢复（旧时不存在的删除），并清理所有残留临时文件。回滚成功抛 _PublishError(rolled_back=True)，
-    回滚本身失败抛 rolled_back=False（调用方必须明确告知目录可能混杂，不能声称旧结果完好）。
-    仍不覆盖「替换阶段被强杀/断电」——那不会进入 except；文档 §11.7 写明该边界。
+    替换失败时**回滚旧字节**：发布前把每个目标文件的旧字节读进内存（不存在记 None）；替换中途失败就把已替换的
+    文件按旧字节恢复（旧时不存在的删除），并清理所有残留临时文件。只恢复**字节**，不恢复权限/mtime/硬链接身份。
+    ``os.replace`` 阶段被强杀/断电不会进入 except —— 文档 §11.7 写明该边界。
     """
     targets = [(os.path.join(out_dir, name), data) for name, data in items]
     cpath = os.path.join(out_dir, commit_name)
-    targets.append((cpath, None))  # 回执最后提交；内容单独序列化
+    targets.append((cpath, None))
 
-    # 旧文件快照（用于回滚）
     originals = {}
     for path, _d in targets:
         try:
@@ -1144,7 +1152,8 @@ def _publish_group(out_dir, items, commit_obj, commit_name):
         except FileNotFoundError:
             originals[path] = None
         except OSError as e:
-            raise _PublishError("读不到旧文件 %s，无法保证失败可回滚：%s" % (os.path.basename(path), e), True)
+            raise _PublishError("读不到旧文件 %s 的快照：%s。未做任何替换，目标原有文件未被本次改动。" % (os.path.basename(path), e),
+                                "snapshot_failed")
 
     tmp_paths = []  # (tmp, target)
     def cleanup_tmps():
@@ -1157,7 +1166,7 @@ def _publish_group(out_dir, items, commit_obj, commit_name):
     try:
         for path, data in targets[:-1]:
             fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=os.path.splitext(path)[1], dir=out_dir)
-            tmp_paths.append((tmp, path))  # 创建后立刻登记：写入中途失败也能被清理
+            tmp_paths.append((tmp, path))  # 创建后立刻登记
             with os.fdopen(fd, "wb") as f:
                 f.write(data)
         fd, ctmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=out_dir)
@@ -1167,7 +1176,7 @@ def _publish_group(out_dir, items, commit_obj, commit_name):
             f.write("\n")
     except Exception as e:
         cleanup_tmps()
-        raise _PublishError("写临时文件失败：%s: %s" % (type(e).__name__, e), True)
+        raise _PublishError("写临时文件失败（%s: %s）。未做任何替换，已清理临时文件。" % (type(e).__name__, e), "tmp_failed")
 
     replaced = []
     try:
@@ -1175,20 +1184,21 @@ def _publish_group(out_dir, items, commit_obj, commit_name):
             os.replace(tmp, path)
             replaced.append(path)
     except Exception as e:
-        # 回滚已替换的目标
+        failed_target = os.path.basename(path)  # 先存下来：回滚循环会改写 path
+        failed_detail = "%s: %s" % (type(e).__name__, e)
         rollback_fail = []
-        for path in reversed(replaced):
+        for rb_target in reversed(replaced):  # 不再复用 path
             try:
-                old = originals.get(path)
+                old = originals.get(rb_target)
                 if old is None:
-                    if os.path.exists(path):
-                        os.unlink(path)
+                    if os.path.exists(rb_target):
+                        os.unlink(rb_target)
                 else:
-                    fd2, rtmp = tempfile.mkstemp(prefix=".finish_rb_", suffix=os.path.splitext(path)[1], dir=out_dir)
+                    fd2, rtmp = tempfile.mkstemp(prefix=".finish_rb_", suffix=os.path.splitext(rb_target)[1], dir=out_dir)
                     try:
                         with os.fdopen(fd2, "wb") as f:
                             f.write(old)
-                        os.replace(rtmp, path)
+                        os.replace(rtmp, rb_target)
                     except Exception:
                         try:
                             os.unlink(rtmp)
@@ -1196,12 +1206,13 @@ def _publish_group(out_dir, items, commit_obj, commit_name):
                             pass
                         raise
             except Exception as e2:
-                rollback_fail.append("%s: %s" % (os.path.basename(path), e2))
+                rollback_fail.append("%s（%s: %s）" % (os.path.basename(rb_target), type(e2).__name__, e2))
         cleanup_tmps()
         if rollback_fail:
-            raise _PublishError("替换 %s 失败（%s: %s），且回滚失败：%s —— 目录可能新旧混杂，请不要把本次目录结果当成有效的一组。"
-                                % (os.path.basename(path), type(e).__name__, e, "；".join(rollback_fail)), False)
-        raise _PublishError("替换 %s 失败（%s: %s）；已回滚到本组发布前的状态。" % (os.path.basename(path), type(e).__name__, e), True)
+            raise _PublishError("替换 %s 失败（%s），且回滚失败：%s —— 目录可能新旧混杂，请不要把本次目录结果当成有效的一组。"
+                                % (failed_target, failed_detail, "；".join(rollback_fail)), "rollback_failed")
+        raise _PublishError("替换 %s 失败（%s）；已按旧字节回滚（共恢复 %d 个已替换目标）并清理临时文件。"
+                            % (failed_target, failed_detail, len(replaced)), "rolled_back")
 
 
 RENDER_TARGETS = ("preview_front.png", "preview_back.png", "preview_real.png",
@@ -1348,6 +1359,7 @@ def run_render(a):
             "baseFinish": "flat", "effectiveFinish": "flat", "finishesUsed": ["flat"],
             "visibleFinishesUsed": ["flat"], "appearance": "flat", "watermark": None,
             "annotation": {"required": False, "applied": False},
+            "runId": (str(getattr(a, "run_id", "") or "") or None),
             "elapsedMs": int(round((time.time() - t0) * 1000)),
         }
         _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
@@ -1507,6 +1519,8 @@ def run_render(a):
         "watermark": (annotation["text"] if mixed_preview else None),
         "annotation": annotation,
         "zones": report,
+        # runId 由调用方（charm）给的本轮随机 token，仅用于「这份回执是不是本轮写的」；不进种子、不影响画面
+        "runId": (str(getattr(a, "run_id", "") or "") or None),
         "legacy": False,
     }
     if zone_legend is not None:
@@ -1541,20 +1555,27 @@ def run_render(a):
     try:
         _publish_group(out_dir, items, receipt, "finish.json")
     except _PublishError as e:
-        if e.rolled_back:
-            return _die("发布失败（%s）。旧文件已回滚/清理了临时文件；若你看到此信息说明本次没有提交成功回执。" % e, 2)
-        return _die("发布失败且回滚失败：%s" % e, 2)
+        # e 的消息本身已写明状态（未替换 / 已按旧字节回滚 / 回滚失败可能混杂），原样带出
+        return _die("发布失败，本次没有提交成功回执：%s" % e, 2)
     except Exception as e:
         return _die("发布失败（%s: %s）。目录状态不确定，请不要把本次结果当作有效产物。" % (type(e).__name__, e), 2)
 
-    # 发布成功后清掉不属于本次结果的旧分区派生物（mixed → solid / flat 复用同目录时不混入旧文件）
+    # 发布成功后清掉不属于本次结果的旧分区派生物（mixed → solid / flat 复用同目录时不混入旧文件）。
+    # 这是 best-effort：新回执/新图已提交，清理失败不影响新回执自洽（collectOutputs 只认回执里哈希一致的文件），
+    # 但目录里仍可能留旧文件 → 必须可见地警告，不能静默成功。
     produced = {name for name, _data in items}
+    cleanup_errors = []
     for n in DERIVED_FILES:
         if n not in produced:
             try:
                 os.unlink(os.path.join(out_dir, n))
-            except OSError:
+            except FileNotFoundError:
                 pass
+            except OSError as e:
+                cleanup_errors.append("%s（%s）" % (n, e))
+    if cleanup_errors:
+        sys.stderr.write("[finish_render] 警告：新结果已提交（finish.json 是唯一有效凭据），但以下旧派生物清理失败、目录里仍可能残留旧文件：%s。"
+                         "请手动删除或忽略它们；它们不属于本次回执的 outputs。\n" % "；".join(cleanup_errors))
     if not a.quiet:
         extra = ("  scheme=%s policy=%s used=%s visible=%s feasibility=%s"
                  % (scheme, policy, ",".join(used_alloc), ",".join(used_vis), receipt["feasibility"])) if report else ""
@@ -1581,6 +1602,7 @@ def main(argv=None):
     ap.add_argument("--seed", default=None, help="额外确定性盐（可选）")
     ap.add_argument("--ppmm", type=float, default=PPMM, help="输出像素密度 px/mm（默认 14）")
     ap.add_argument("--render-ppmm", type=float, default=RENDER_PPMM, help="超采样渲染密度 px/mm（默认 28）")
+    ap.add_argument("--run-id", dest="run_id", default=None, help="调用方（charm）给的本轮随机 token，只写进回执用于核对「是不是本轮写的」；不进种子、不影响画面")
     ap.add_argument("--quiet", action="store_true")
     a = ap.parse_args(argv)
 

```

### 附件 3：`core/render/finish_zones.py` 的 diff

```diff
diff --git a/core/render/finish_zones.py b/core/render/finish_zones.py
index 27c7e50..decbbaa 100644
--- a/core/render/finish_zones.py
+++ b/core/render/finish_zones.py
@@ -246,7 +246,9 @@ def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=No
         "goldComponents": int(n),
         "mainComponent": ({"index": int(main[0]), "areaMm2": round(main[1], 3), "finish": main[4]} if main else None),
         "zones": zones,
-        # 逐块原始指标（未舍入值见 thickMm/fill/wideShare 的展示精度）：用于诊断「为什么这块是这个角色」
+        # 逐块展示指标（thickMm/fill/wideShare 保留 3 位小数，仅作诊断；角色判定用的是未舍入的原始值）。
+        # 注意：这是**自动分配阶段**的决策（受显式覆盖前的自动标签/角色决定）；被 --zones-file 改写后的最终归属见
+        # _effective_report 按最终标签重算的 zones；覆盖时本字段只保留在报告的 automatic 里。
         "componentStats": comp_diag,
     })
     return (labels, report, role_map) if return_roles else (labels, report)

```

### 附件 4：`core/render/test_finish_zones.py` 的 diff

```diff
diff --git a/core/render/test_finish_zones.py b/core/render/test_finish_zones.py
index b19f9d5..422bf06 100644
--- a/core/render/test_finish_zones.py
+++ b/core/render/test_finish_zones.py
@@ -31,7 +31,7 @@ sys.path.insert(0, str(HERE))
 import finish_zones  # noqa: E402
 import finish_render  # noqa: E402
 
-RENDER_VERSION = "1.4.0"
+RENDER_VERSION = "1.5.0"
 
 
 def run_render(args, timeout=240):
@@ -226,6 +226,7 @@ class ZonesPolicyTest(unittest.TestCase):
         self.assertEqual(rec["previewRepresentation"], "mixed-preview")
         self.assertEqual(rec["appearance"], "mixed")
         self.assertEqual(rec["heightModel"], "continuous-candidate-per-finish")
+        self.assertIsNone(rec.get("runId"), "未传 --run-id 时回执 runId 为 null（不进种子）")
         self.assertGreaterEqual(len(rec["finishesUsed"]), 2)
         self.assertIn("hasl", rec["finishesUsed"])
         self.assertTrue(set(rec["visibleFinishesUsed"]).issubset(set(rec["finishesUsed"])))
@@ -785,24 +786,165 @@ class ZonesPolicyTest(unittest.TestCase):
         self.assertEqual(rep["finishesUsed"], ["enig", "osp"])
 
     def test_26_voronoi_ring_semantics(self):
-        """邻接环用「最近金属块」归属：两条细线之间的 1px 丝印只计给更近的右线；左线落 base。"""
+        """邻接环用「最近金属块」归属（非等距）：左线 cols 10..11，右线 cols 14..15，中间丝印 col 13。
+        丝印到右线 1px、到左线 2px → 只计给更近的右线：右线=silk→ENIG；左线无邻接→base=OSP。"""
         H = W = 100
         g = np.zeros((H, W), np.float32)
         s = np.zeros((H, W), np.float32)
-        g[10:30, 10:12] = 1.0
-        g[10:30, 13:15] = 1.0
-        s[10:30, 12:13] = 1.0
-        labels, rep = finish_zones.assign(g, s, np.zeros_like(g), np.zeros_like(g), 10.0)
+        g[10:30, 10:12] = 1.0      # 左线：2px 宽
+        g[10:30, 14:16] = 1.0      # 右线：2px 宽，离丝印更近
+        s[10:30, 13:14] = 1.0      # 丝印：1px，到左线 2px，到右线 1px
+        labels, rep = finish_zones.assign(g, s, np.zeros_like(g), np.zeros_like(g), 10.0, base="osp")
         stats = {c["index"]: c for c in rep["componentStats"]}
-        roles = sorted(c["role"] for c in stats.values())
-        self.assertEqual(roles, ["base", "silk"], "丝印只计给更近的右线；左线无可计邻接层 → base")
-        self.assertEqual(labels[20, 10], finish_zones.FINISH_IDS.index("enig"))
-        self.assertEqual(labels[20, 14], finish_zones.FINISH_IDS.index("enig"))
-        # 固定阈值字段也进了 componentStats，便于诊断
+        # ndi.label 行优先：index 1 = 先遇到的左线（top-left），index 2 = 右线
+        self.assertEqual(stats[1]["role"], "base", "左线离丝印更远（2px）→ 没有丝印计入 → base")
+        self.assertEqual(stats[1]["finish"], "osp")
+        self.assertEqual(stats[2]["role"], "silk", "右线离丝印更近（1px）→ silk")
+        self.assertEqual(stats[2]["finish"], "enig")
+        self.assertEqual(labels[20, 10], finish_zones.FINISH_IDS.index("osp"), "左线最终工艺 = base=osp")
+        self.assertEqual(labels[20, 11], finish_zones.FINISH_IDS.index("osp"))
+        self.assertEqual(labels[20, 14], finish_zones.FINISH_IDS.index("enig"), "右线最终工艺 = silk→enig")
+        self.assertEqual(labels[20, 15], finish_zones.FINISH_IDS.index("enig"))
+        used = {z["finish"] for z in rep["zones"]}
+        self.assertEqual(used, {"enig", "osp"})
         for c in stats.values():
             for k in ("thickMm", "fill", "wideShare"):
                 self.assertIn(k, c)
 
+    # ── Round 3 采纳项：发布状态机 / 单候选等价 / 清理失败警告 ──
+    def test_27_publish_state_machine_matrix(self):
+        """直接给 _publish_group 做故障矩阵：状态、失败目标名、字节/存在性、临时文件清理。"""
+        from finish_render import _publish_group, _PublishError
+        real_replace = os.replace
+
+        def run_ok():
+            pass
+        # (a) 空目录，替换第 2 个目标失败 → rolled_back；先前新建的目标被删除；报错目标是 b.png 不是 a.png
+        oa = self.tmp / "pubA"; oa.mkdir()
+        def flakyB(src, dst):
+            if os.path.basename(dst) == "b.png":
+                raise PermissionError("injected b")
+            return real_replace(src, dst)
+        with mock.patch.object(finish_render.os, "replace", side_effect=flakyB):
+            with self.assertRaises(_PublishError) as cm:
+                _publish_group(str(oa), [("a.png", b"A"), ("b.png", b"B")], {"ok": True}, "finish.json")
+        self.assertEqual(cm.exception.state, "rolled_back")
+        self.assertTrue(cm.exception.rolled_back)
+        self.assertIn("b.png", str(cm.exception))
+        self.assertNotIn("a.png 失败", str(cm.exception))
+        self.assertEqual(sorted(x.name for x in oa.iterdir()), [], "空目录回滚后不应留下任何文件")
+
+        # (b) 旧结果存在，回执（最后一项）替换失败 → rolled_back；全部旧字节恢复；报错目标 finish.json
+        ob = self.tmp / "pubB"; ob.mkdir()
+        (ob / "a.png").write_bytes(b"oldA"); (ob / "b.png").write_bytes(b"oldB"); (ob / "finish.json").write_bytes(b"oldF")
+        def flakyC(src, dst):
+            if os.path.basename(dst) == "finish.json" and os.path.basename(src).startswith(".finish_tmp_"):
+                raise PermissionError("injected receipt")
+            return real_replace(src, dst)
+        with mock.patch.object(finish_render.os, "replace", side_effect=flakyC):
+            with self.assertRaises(_PublishError) as cm:
+                _publish_group(str(ob), [("a.png", b"newA"), ("b.png", b"newB")], {"ok": True}, "finish.json")
+        self.assertEqual(cm.exception.state, "rolled_back")
+        self.assertIn("finish.json", str(cm.exception))
+        self.assertEqual((ob / "a.png").read_bytes(), b"oldA")
+        self.assertEqual((ob / "b.png").read_bytes(), b"oldB")
+        self.assertEqual((ob / "finish.json").read_bytes(), b"oldF")
+        self.assertEqual(sorted(x.name for x in ob.iterdir()), ["a.png", "b.png", "finish.json"])
+
+        # (c) 快照读取失败（目标 b.png 是目录）→ snapshot_failed；未做任何替换、未创建临时文件
+        oc = self.tmp / "pubC"; oc.mkdir()
+        (oc / "b.png").mkdir()
+        with mock.patch.object(finish_render.os, "replace", side_effect=real_replace) as sp:
+            with self.assertRaises(_PublishError) as cm:
+                _publish_group(str(oc), [("a.png", b"A"), ("b.png", b"B")], {"ok": True}, "finish.json")
+        self.assertEqual(cm.exception.state, "snapshot_failed")
+        self.assertEqual(sp.call_count, 0, "快照失败时不应发生任何 os.replace")
+        self.assertEqual([x.name for x in oc.iterdir()], ["b.png"], "只保留原有目录，不新建 a.png/finish.json/临时文件")
+
+        # (d) 替换 b.png 失败、回滚 a.png 也失败 → rollback_failed；报错目标 b.png 且列出回滚失败项 a.png；目录可能混杂
+        od = self.tmp / "pubD"; od.mkdir()
+        (od / "a.png").write_bytes(b"oldA"); (od / "b.png").write_bytes(b"oldB"); (od / "finish.json").write_bytes(b"oldF")
+        counts = {"a": 0}
+        def flakyD(src, dst):
+            base = os.path.basename(dst)
+            if base == "b.png":
+                raise PermissionError("injected b")
+            if base == "a.png":
+                counts["a"] += 1
+                if counts["a"] >= 2:  # 第 1 次是正常发布，第 2 次是回滚
+                    raise PermissionError("injected rollback a")
+            return real_replace(src, dst)
+        with mock.patch.object(finish_render.os, "replace", side_effect=flakyD):
+            with self.assertRaises(_PublishError) as cm:
+                _publish_group(str(od), [("a.png", b"newA"), ("b.png", b"newB")], {"ok": True}, "finish.json")
+        self.assertEqual(cm.exception.state, "rollback_failed")
+        self.assertFalse(cm.exception.rolled_back)
+        msg = str(cm.exception)
+        self.assertIn("替换 b.png 失败", msg)
+        self.assertIn("回滚失败", msg)
+        self.assertIn("a.png", msg)
+        self.assertIn("可能新旧混杂", msg)
+        self.assertEqual((od / "a.png").read_bytes(), b"newA", "回滚失败的 a.png 停在新内容（所以必须报可能混杂）")
+        self.assertEqual((od / "b.png").read_bytes(), b"oldB")
+        self.assertEqual((od / "finish.json").read_bytes(), b"oldF")
+        self.assertEqual(sorted(x.name for x in od.iterdir()), ["a.png", "b.png", "finish.json"], "临时文件已清理")
+
+        # (e) 写临时文件失败（回执对象不可 JSON 序列化）→ tmp_failed；未做任何替换；旧字节不变、无临时文件
+        oe = self.tmp / "pubE"; oe.mkdir()
+        (oe / "a.png").write_bytes(b"oldA"); (oe / "b.png").write_bytes(b"oldB"); (oe / "finish.json").write_bytes(b"oldF")
+        with mock.patch.object(finish_render.os, "replace", side_effect=real_replace) as sp:
+            with self.assertRaises(_PublishError) as cm:
+                _publish_group(str(oe), [("a.png", b"newA"), ("b.png", b"newB")], {"bad": object()}, "finish.json")
+        self.assertEqual(cm.exception.state, "tmp_failed")
+        self.assertEqual(sp.call_count, 0)
+        self.assertEqual((oe / "a.png").read_bytes(), b"oldA")
+        self.assertEqual((oe / "finish.json").read_bytes(), b"oldF")
+        self.assertEqual(sorted(x.name for x in oe.iterdir()), ["a.png", "b.png", "finish.json"])
+
+    def test_28_single_candidate_reuses_fields_and_equals_solid(self):
+        """F==1（solid + zones 全覆成同一种工艺）与无 zones 的 solid 用同一 rng 种子：高度场/法线/着色应完全一致。"""
+        d = mini_design(rect(1, 1, 19, 9))
+        S = 10.0
+        W, H = 240, 140
+        def tp(x, y):
+            return ((x + 2.0) * S, (10.0 - y + 2.0) * S)
+        r_solid = finish_render.render_side(d, "front", W, H, S, tp, "tin", "#2c4e8a",
+                                            np.random.default_rng(7), scheme="solid", report={})
+        zones = [{"finish": "tin", "name": "all", "coordinateSystem": "design",
+                  "polygons": [rect(-1, -1, 21, 11)]}]
+        r_one = finish_render.render_side(d, "front", W, H, S, tp, "tin", "#2c4e8a",
+                                          np.random.default_rng(7), scheme="solid", zones=zones, report={})
+        np.testing.assert_allclose(r_one, r_solid, rtol=0, atol=1e-6,
+                                   err_msg="单候选混合路径应复用/等价于 solid 的高度场与着色")
+
+    def test_29_cleanup_failure_is_warned_not_silent(self):
+        """mixed → solid 时旧 zones.json 删除失败：新结果仍提交（rc 0），但 stderr 明确警告，旧文件仍在，回执不引用它。"""
+        import contextlib, io as _io
+        out = self.tmp / "cleanwarn"
+        self.assertEqual(self._mixed(out).returncode, 0)
+        ns = argparse.Namespace(design=str(FIXTURE), out_dir=str(out), finish="hasl", finish_scheme="solid",
+                                finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
+                                ppmm=14.0, render_ppmm=14.0, quiet=True)
+        real_unlink = os.unlink
+        def flaky_unlink(p, *a, **k):
+            if os.path.basename(str(p)) == "zones.json":
+                raise PermissionError("injected unlink failure")
+            return real_unlink(p, *a, **k)
+        err = _io.StringIO()
+        with mock.patch.object(finish_render.os, "unlink", side_effect=flaky_unlink):
+            with contextlib.redirect_stderr(err):
+                rc = finish_render.run_render(ns)
+        self.assertEqual(rc, 0, "新结果已提交，清理旧派生物属于 best-effort")
+        text = err.getvalue()
+        self.assertIn("清理失败", text)
+        self.assertIn("zones.json", text)
+        self.assertIn("finish.json 是唯一有效凭据", text)
+        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
+        self.assertEqual(rec["finishesUsed"], ["hasl"])
+        self.assertNotIn("zonesJson", rec["outputs"])
+        self.assertTrue((out / "zones.json").exists(), "注入的 unlink 失败使旧 zones.json 仍在（目录卫生问题）")
+        self.assertFalse((out / "preview_zones.png").exists(), "其他旧派生物仍被清掉")
+
 
 if __name__ == "__main__":
     unittest.main(verbosity=2)

```

### 附件 5：`test/finish-render.test.mjs` 的 diff

```diff
diff --git a/test/finish-render.test.mjs b/test/finish-render.test.mjs
index b3f8e5f..d599597 100644
--- a/test/finish-render.test.mjs
+++ b/test/finish-render.test.mjs
@@ -19,7 +19,7 @@ import test from 'node:test'
 import assert from 'node:assert/strict'
 import { spawnSync } from 'node:child_process'
 import { createHash } from 'node:crypto'
-import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
+import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
 import { dirname, join, resolve } from 'node:path'
 import { fileURLToPath } from 'node:url'
 
@@ -231,7 +231,7 @@ test('mixed 渲染：水印/回执口径/zones.json schema 2/派生物清理', (
     '--ppmm', '14', '--render-ppmm', '14', '--quiet'])
   assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
   const rec = JSON.parse(readFileSync(join(out, 'finish.json'), 'utf8'))
-  assert.equal(rec.version, '1.4.0')
+  assert.equal(rec.version, '1.5.0')
   assert.equal(rec.scheme, 'auto')
   assert.equal(rec.policy, 'hypothetical')
   assert.equal(rec.feasibility, 'not_fabricable_jlc_standard')
@@ -294,11 +294,10 @@ test('charm --dry-run --finish-scheme mixed 的计划把 scheme/policy 传给渲
   assert.ok(renderCmd.includes('--finish-policy hypothetical'), renderCmd)
 })
 
-// ── v1.4.0：charm.collectOutputs 严格校验（只收本轮回执列出、文件名/摘要合法且哈希一致的产物） ──
-import { collectOutputs } from '../core/charm.mjs'
+// ── v1.5.0：charm.collectOutputs 三态校验 + runId；design 前隔离旧平涂三图 ──
+import { collectOutputs, readFinishReceipt, isolateUpstreamPreviews, recordUpstreamManifest, restoreUpstreamPreviews } from '../core/charm.mjs'
 
-test('collectOutputs：缺摘要/错文件名/坏 JSON/设计哈希不符/旧回执都不会收集派生产物', () => {
-  const out = join(TMP, 'collect')
+function collectFixture(out) {
   rmSync(out, { recursive: true, force: true })
   mkdirSync(out, { recursive: true })
   const designBytes = readFileSync(FIXTURE)
@@ -320,51 +319,152 @@ test('collectOutputs：缺摘要/错文件名/坏 JSON/设计哈希不符/旧回
     zonesJson: { file: 'zones.json', sha256: hZjson },
   })
   const writeRec = (outputs, extra = {}) => writeFileSync(join(out, 'finish.json'), JSON.stringify({
-    inputSha256: designSha, version: '1.4.0', outputs, ...extra,
+    inputSha256: designSha, version: '1.5.0', outputs, runId: 'run-token-123', ...extra,
   }))
+  return { out, designSha, hFront, hBack, hReal, hZones, hZonesBack, hZjson, baseOutputs, writeRec }
+}
+
+test('collectOutputs：valid 时逐项哈希校验，缺条目/错文件名/坏摘要/哈希不符/runId 不符都拒收', () => {
+  const f = collectFixture(join(TMP, 'collect'))
+  const { out, baseOutputs, writeRec } = f
   // 1) 完整合法回执：全部收集
   writeRec(baseOutputs())
-  let o = collectOutputs(out)
-  assert.ok(o.previewFront && o.previewBack && o.previewReal, 'main previews collected when hashes match')
+  assert.equal(readFinishReceipt(out).state, 'valid')
+  let o = collectOutputs(out, { expectedRunId: 'run-token-123' })
+  assert.ok(o.previewFront && o.previewBack && o.previewReal)
   assert.equal(o.previewZones, join(out, 'preview_zones.png'))
   assert.equal(o.previewZonesBack, join(out, 'preview_zones_back.png'))
   assert.equal(o.zonesJson, join(out, 'zones.json'))
-  // 2) 空对象条目（缺 file/sha256）：拒收（旧实现会放行）
+  // 2) 空对象条目 / 缺失条目：拒收
   const o2 = baseOutputs(); o2.zones = {}; o2.zonesJson = {}; delete o2.zonesBack
   writeRec(o2)
-  o = collectOutputs(out)
+  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
   assert.equal(o.previewZones, null, '{} 条目必须拒收')
   assert.equal(o.zonesJson, null)
   assert.equal(o.previewZonesBack, null, '缺失的条目必须拒收')
-  // 3) 错文件名 / 非 64 hex 摘要 / 摘要不匹配
-  const o3 = baseOutputs(); o3.zones = { file: 'other.png', sha256: hZones }; o3.zonesJson = { file: 'zones.json', sha256: 'abc' }
+  // 3) 错文件名 / 非 64 hex / 哈希不符
+  const o3 = baseOutputs(); o3.zones = { file: 'other.png', sha256: f.hZones }; o3.zonesJson = { file: 'zones.json', sha256: 'abc' }
   writeRec(o3)
-  o = collectOutputs(out)
-  assert.equal(o.previewZones, null, 'file 名不一致必须拒收')
-  assert.equal(o.zonesJson, null, '非 64 位 hex 摘要必须拒收')
-  const o4 = baseOutputs(); o4.zonesBack.sha256 = '0'.repeat(64)
-  writeRec(o4)
-  o = collectOutputs(out)
-  assert.equal(o.previewZonesBack, null, '哈希不符必须拒收')
-  // 4) 主预览同样按回执哈希校验
-  const o5 = baseOutputs(); o5.front.sha256 = 'f'.repeat(64)
-  writeRec(o5)
-  o = collectOutputs(out)
-  assert.equal(o.previewFront, null, '主预览哈希不符也必须拒收')
-  // 5) 设计哈希不符（旧回执被复用到新 design）：派生产物全部拒收
-  writeRec(baseOutputs(), { inputSha256: 'e'.repeat(64) })
-  o = collectOutputs(out)
+  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
   assert.equal(o.previewZones, null)
   assert.equal(o.zonesJson, null)
-  // 6) 坏 JSON：派生产物 null（主预览退回存在性）
-  writeFileSync(join(out, 'finish.json'), '{ not json')
+  const o4 = baseOutputs(); o4.zonesBack.sha256 = '0'.repeat(64); o4.front.sha256 = 'f'.repeat(64)
+  writeRec(o4)
+  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
+  assert.equal(o.previewZonesBack, null, '派生物哈希不符拒收')
+  assert.equal(o.previewFront, null, '主预览哈希不符也拒收')
+  // 4) runId 不符 / 缺失：全部主预览与派生产物拒收
+  writeRec(baseOutputs())
+  o = collectOutputs(out, { expectedRunId: 'another-run' })
+  assert.equal(o.previewFront, null); assert.equal(o.previewBack, null); assert.equal(o.previewReal, null)
+  assert.equal(o.previewZones, null); assert.equal(o.zonesJson, null)
+  const o5 = baseOutputs(); writeRec(o5, { runId: null })
+  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
+  assert.equal(o.previewFront, null, '缺 runId 不能通过本轮身份核对')
+  // 不带 expectedRunId 时 runId 不参与（窄契约）
   o = collectOutputs(out)
-  assert.equal(o.previewZones, null)
-  assert.equal(o.zonesJson, null)
-  assert.ok(o.previewFront, 'no receipt → main previews fall back to existence')
-  // 7) 回执缺失
+  assert.ok(o.previewFront)
+})
+
+test('collectOutputs：invalid（坏 JSON / 结构错 / 设计哈希不符 / 缺 design）与 missing 都不放宽主预览', () => {
+  const f = collectFixture(join(TMP, 'collect-invalid'))
+  const { out, baseOutputs, writeRec } = f
+  const expectAllNull = (o, why) => {
+    for (const k of ['previewFront', 'previewBack', 'previewReal', 'previewZones', 'previewZonesBack', 'zonesJson']) {
+      assert.equal(o[k], null, `${why}：${k} 必须为 null`)
+    }
+  }
+  // 坏 JSON
+  writeFileSync(join(out, 'finish.json'), '{ not json')
+  assert.equal(readFinishReceipt(out).state, 'invalid')
+  expectAllNull(collectOutputs(out, { allowWithoutReceipt: true }), '坏 JSON（即使允许无回执兼容）')
+  // 结构错
+  writeFileSync(join(out, 'finish.json'), JSON.stringify({ inputSha256: f.designSha, outputs: [] }))
+  assert.equal(readFinishReceipt(out).state, 'invalid')
+  expectAllNull(collectOutputs(out), 'outputs 不是对象')
+  // 设计哈希不符
+  writeRec(baseOutputs(), { inputSha256: 'e'.repeat(64) })
+  assert.equal(readFinishReceipt(out).state, 'invalid')
+  expectAllNull(collectOutputs(out), '设计哈希不符')
+  // 缺 design.json
+  writeRec(baseOutputs())
+  rmSync(join(out, 'design.json'))
+  assert.equal(readFinishReceipt(out).state, 'invalid')
+  expectAllNull(collectOutputs(out), '缺 design.json')
+  // 缺回执（missing）：默认拒收；只有显式 allowWithoutReceipt 才放主预览（且派生产物仍 null）
+  writeFileSync(join(out, 'design.json'), readFileSync(FIXTURE))
   rmSync(join(out, 'finish.json'))
-  o = collectOutputs(out)
-  assert.equal(o.previewZones, null)
-  assert.equal(o.zonesJson, null)
+  assert.equal(readFinishReceipt(out).state, 'missing')
+  expectAllNull(collectOutputs(out), 'missing 默认不放行')
+  const legacy = collectOutputs(out, { allowWithoutReceipt: true })
+  assert.ok(legacy.previewFront && legacy.previewBack && legacy.previewReal, '显式兼容模式主预览按存在性')
+  assert.equal(legacy.previewZones, null)
+  assert.equal(legacy.zonesJson, null)
+})
+
+test('上游平涂来源：design 前隔离旧三图；只重写 front 的 design 拿不到强来源证明', () => {
+  const out = join(TMP, 'provenance-neg')
+  rmSync(out, { recursive: true, force: true })
+  mkdirSync(out, { recursive: true })
+  writeFileSync(join(out, 'design.json'), readFileSync(FIXTURE))
+  const png = (tag) => Buffer.concat([Buffer.from('PNG-FAKE-'), Buffer.from(tag)])
+  for (const [tag, name] of [['oldF', 'preview_front.png'], ['oldB', 'preview_back.png'], ['oldR', 'preview_real.png']]) {
+    writeFileSync(join(out, name), png(tag))
+  }
+  writeFileSync(join(out, 'upstream_previews.json'), JSON.stringify({ schema: 'charm-upstream-previews/1', stale: true }))
+  const started = Date.now()
+  // 模拟 design 前隔离
+  const backup = isolateUpstreamPreviews(out)
+  assert.equal(backup.failed.length, 0)
+  assert.deepEqual(backup.moved.map((m) => m.name).sort(), ['preview_back.png', 'preview_front.png', 'preview_real.png'])
+  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png', 'upstream_previews.json']) {
+    assert.ok(!existsSync(join(out, name)), `${name} 应已被移走/删除`)
+  }
+  // 模拟上游 design 只重写了 front（back/real 没写；即便旧图 mtime 很新也不该被拿来背书）
+  writeFileSync(join(out, 'preview_front.png'), png('newF'))
+  const dm = recordUpstreamManifest(out, backup, started)
+  assert.equal(dm.ok, false, 'back/real 缺失 → 不应签发来源清单')
+  assert.match(dm.warning, /缺 preview_back\.png/)
+  assert.ok(!existsSync(join(out, 'upstream_previews.json')), '失败时不能留下旧清单')
+  assert.ok(!existsSync(join(out, 'preview_back.png')), '失败后根目录不应出现被误用的旧 back')
+  assert.ok(existsSync(join(out, 'preview_front.png')))
+
+  // 失败回滚路径：design 阶段失败时旧三图应被移回
+  const backup2 = isolateUpstreamPreviews(out)
+  assert.ok(!existsSync(join(out, 'preview_front.png')))
+  restoreUpstreamPreviews(out, backup2)
+  assert.equal(readFileSync(join(out, 'preview_front.png')).toString(), 'PNG-FAKE-newF', '已存在的根目录新图不被旧图覆盖')
+  // 旧 back 在第一次 recordUpstreamManifest 的 finally 里已随备份丢弃；这里只验证 restore 对存在文件的保护
+
+  // 正常路径：design 重写三图 → 清单写出，备份目录被清掉
+  const out2 = join(TMP, 'provenance-pos')
+  rmSync(out2, { recursive: true, force: true })
+  mkdirSync(out2, { recursive: true })
+  writeFileSync(join(out2, 'design.json'), readFileSync(FIXTURE))
+  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out2, name), png('old-' + name))
+  const started2 = Date.now()
+  const backup3 = isolateUpstreamPreviews(out2)
+  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out2, name), png('new-' + name))
+  const dm2 = recordUpstreamManifest(out2, backup3, started2)
+  assert.equal(dm2.ok, true, '三图都由本轮（隔离后）写出 → 签清单')
+  const man = JSON.parse(readFileSync(join(out2, 'upstream_previews.json'), 'utf8'))
+  assert.equal(man.method, 'design-stage-isolated')
+  assert.equal(man.designSha256, sha256(readFileSync(join(out2, 'design.json'))))
+  for (const [key, name] of [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]) {
+    assert.equal(man.previews[key].file, name)
+    assert.equal(man.previews[key].sha256, sha256(readFileSync(join(out2, name))))
+  }
+  const leftovers = readdirSync(out2).filter((n) => n.startsWith('.upstream_'))
+  assert.deepEqual(leftovers, [], '备份目录与临时清单都应清理干净')
+  // 若残留旧图 mtime 早于 designStarted（离群），也拒绝背书
+  const out3 = join(TMP, 'provenance-oldmtime')
+  rmSync(out3, { recursive: true, force: true })
+  mkdirSync(out3, { recursive: true })
+  writeFileSync(join(out3, 'design.json'), readFileSync(FIXTURE))
+  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out3, name), png('x'))
+  const old = new Date(Date.now() - 3600_000)
+  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) utimesSync(join(out3, name), old, old)
+  const dm3 = recordUpstreamManifest(out3, null, Date.now())
+  assert.equal(dm3.ok, false, 'mtime 早于阶段开始 → 拒绝')
+  assert.match(dm3.warning, /修改时间早于/)
 })

```

### 附件 6：`docs/finish-rendering.md` §11 当前全文（v1.5 快照）

```markdown
## 11. 混合表面处理（v1.5.0，仅示意）

> 先读查证记录：[docs/research/jlc-finish-mixing.md](research/jlc-finish-mixing.md)。
> **本文只支持「嘉立创标准打样按整单选一种表面处理，整板统一施工」这一结论**（官方帮助：金手指只在选 ENIG 时镀金、选 HASL 则被锡覆盖；官方问答：工作人员回复做不了局部喷锡保护后再镀金）。所以：
> - 混合工艺在本仓库里**只作「假如能混」的观感示意**，不是可下单能力；
> - `--finish-policy jlc-standard` 是**本项目的单一表面处理约束检查**，通过它 ≠ 工厂确认该工艺可下单；`fabcheck` 只管 Gerber/DFM；工厂档位/层数/价格以下单页为准。

### 11.1 先说口径：三个「工艺」别混

| 回执字段 | 含义 |
|---|---|
| `baseFinish` | 请求的基准 / 兜底工艺（`--finish`）；`finish` 字段为兼容保留，等于它 |
| `finishesUsed` | 最终**分配**给金属几何的工艺集合（含被丝印或钻孔遮住的部分） |
| `visibleFinishesUsed` | 最终拟真画面里**实际可见**的金属工艺集合 |
| `effectiveFinish` | 仅在 `finishesUsed` 恰好一种时等于该工艺；多种或零种为 `null` |
| `appearance` | 按可见集合：`single` / `mixed` / `none` |
| `previewRepresentation` | `single-finish-preview` / `mixed-preview` / `legacy-preview` |
| `finishPolicyConformance` | 本次是否符合所选项目的策略（`hypothetical` 总是 pass；该字段不是工厂认证） |
| `manufacturerCapability` | 恒为 `unverified`——本工具不核验嘉立创是否开放该工艺 |
| `feasibility` | 分配了 >1 种金属工艺（按 `finishesUsed` 保守判定）→ `not_fabricable_jlc_standard`；分配集合 ≤1 种 → `single_finish_preview`（含零金属 solid：`finishesUsed=[]`、`appearance=none`、`effectiveFinish=null`）；flat → `legacy_flat_preserved` |
| `heightModel` | solid：`solid-single-height`；混合：`continuous-candidate-per-finish` |
| `finish` | 兼容字段 = `baseFinish`（**不再是**「本次画面的实际工艺」；看 `finishesUsed` / `effectiveFinish`） |
| `runId` | v1.5：调用方（charm）生成的本轮随机 token（`--run-id`），只写进回执用于「这份回执是不是本轮写的」；不进种子、不影响画面；独立调用渲染器时为 `null` |

**水印/不可制造判定按 `finishesUsed`（分配集合）保守触发**：哪怕第二种工艺全被丝印/钻孔遮住，画面只有一种金属观感，仍算「混合示意」并打说明条、标 `not_fabricable_jlc_standard`——避免把藏起来的混配说成单工艺。反过来，`--finish-scheme solid --zones-file` 把全部金属覆盖成单一工艺（或自动分区只用到一种）时，是单工艺预览：不水印、`feasibility=single_finish_preview`、`appearance=single`。

### 11.2 用法

```bash
# 混合示意：自动分区（mixed 是 auto 的别名；--finish 此时是基准/兜底工艺）
node cli/pcb.mjs charm out/lion-girl-cutout.png --width 55 --layers 2 --mask "#2C4E8A" \
  --line-mode boundary --gold-dense 0.75 --preprocess=false \
  --finish enig --finish-scheme mixed --out out/charm-lion-girl-mixed

# 显式分区（mm；默认 design.json 原始坐标系，x 向右 y 向上；旧版本说的「原点=板框左下角」是错的）
# zones.json: {"zones":[{"finish":"hasl","name":"pads","coordinateSystem":"design","polygons":[[[x,y],...]]}]}
# 也支持 {"ext":[[x,y],...],"holes":[[[x,y],...]]} 带洞多边形；coordinateSystem 可设 "board-local"（原点=板框左下角）
node cli/pcb.mjs charm art.png --out OUT --finish-scheme solid --zones-file my-zones.json

# 策略拒绝（退 2 / BAD_ARGS）
node cli/pcb.mjs charm art.png --finish-scheme mixed --finish-policy jlc-standard --dry-run
python core/render/finish_render.py --design D.json --out-dir OUT --finish enig \
  --finish-scheme mixed --finish-policy jlc-standard
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `--finish-scheme` | `solid`（默认）/ `auto` / `mixed` | `solid` 只做基准分配（可再被 `--zones-file` 覆盖）；`auto` / `mixed` 等价，用 `finish_zones.py` 逐块自动分区 |
| `--finish-policy` | `hypothetical`（默认）/ `jlc-standard` | `jlc-standard` 只接受 `solid` 且无 `--zones-file`；否则渲染器退 2、charm 参数阶段 `BAD_ARGS` |
| `--zones-file` | JSON 路径 | `{zones:[{finish, name?, coordinateSystem?, polygons:[...]}]}`；**先出现的优先**；只作用于开窗金属（gold）层；可与 `auto` 叠加（第一个显式分区覆盖自动结果，后续只吃未被认领的金属） |
| `--finish` | 六种之一 | 基准/兜底工艺；`flat` 只能配 `solid` 且不能带 `--zones-file` |

### 11.3 通用分区策略（`core/render/finish_zones.py`，`component-adjacency` v2.2.0）

输入只有 `design.json` 的几何栅格（`gold` / `silk` / `copper` / `pale` / `tab`）与**可见、互斥**的邻接图层（与渲染优先级一致：白油盖住有铜区、有铜区盖住无铜浅色区），不看原图颜色、不写死坐标；按**连通金属块**整块分配一种工艺（不在一条线上切碎，避免椒盐）。**角色是视觉启发式**（贴着哪个可见图层、是不是宽金属区、是不是挂环区），不是 DFM 的焊盘/受力识别，也不代表电气功能。

| 顺序 | 角色 | 判定 | 默认工艺 | 理由 |
|---|---|---|---|---|
| 1 | `ring` 挂环区 | 该块 ≥50% 像素落在挂孔焊盘半径 + 0.35mm 的圆内 | HASL | 挂孔周围那圈金属在视觉上最适合厚锡圆顶；是**视觉选择**，不是声称「焊环必须喷锡」 |
| 2 | `pad` 紧凑宽金属区 | ① 最大内切圆直径 `thick ≥ 1.2mm`；② 紧凑度 `fill = 4A/(π·thick²) ≤ 3.0`；③ 宽区域占比 `wideShare ≥ 0.35`（宽区域 = 以内切半径达标像素为核、向外恢复一个半径的开运算近似）。三条同时成立才算 | HASL | 实心圆盘 / 近方形紧凑块上厚锡橘皮最出效果。只有 ① 会把粗长线、粗节点连细线也吞掉；② 挡住长粗线（`fill≈4L/(πw)`），③ 挡住「圆点连长细线」。**它不等于「矩形焊盘必命中」**：长矩形（如 1.25×3.6mm，fill≈3.67）、环形（厚度 t 时 fill≈4(Ro+Ri)/t）、C/L/十字形通常过不了 `fill≤3`；它们是 main 或按邻接分工。连续近似下半径≥0.6mm 的圆盘 `wideShare≈1`，两边≥1.2mm 的矩形 ≈ `1−(4−π)r²/(ab)`（1.25×3.6mm 约 0.93）。阈值是视觉启发式初值（在夹具与两张真实图上试出来的），不是 DFM 标准 |
| 3 | `main` 主轮廓 | 面积最大且 ≥ 2.0mm² 的连通块（若它已经是 ring/pad 则不再另设主轮廓，`mainComponent: null`） | ENIG | boundary 模式的最大块就是角色外轮廓 + 主结构线，给最出彩的沉金 |
| 4 | `silk` 贴白油细线 | 其余金属块的**环内像素**里可见 `silk` 最多。环内像素 = 不属于任何金属、到最近金属的距离 ≤ `ring_mm`、且**最近金属块就是本块**（Voronoi 归属：同时落在两块金属环内的背景像素只计给更近的那一块，不重复计数——这是对「每块外扩环」的近似，密集并行线稿里会出现「更近的邻块把中间丝印计走」） | ENIG | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
| 5 | `pale` 贴浅色阻焊细线 | 同一环内像素里可见 `pale` 最多 | OSP | 暖铜在浅蓝高光块上做点缀 |
| 6 | `copper` 贴深色阻焊细线 | 同一环内像素里可见 `copper` 最多 | HASL | 银白线在深蓝底上对比最强 |
| 7 | `base` 兜底 | **剩余块**（未被 ring/pad/main 选中）的环内没有任何可见图层（`raw_total == 0`） | `--finish`（默认 enig） | 可预期、可重放。注意最大块即使无邻接也是 `main`，不会落 base |

- **平票顺序显式固定**：`TIE_BREAK = ("silk", "pale", "copper")`，写进回执 `tieBreakOrder`，不依赖字典构造顺序。
- 每块只有一种工艺；`labels` 与 `role_map` 覆盖同一组金属像素。`roles` 面积为「自动角色图 × 最终工艺标签」的交集（被显式改写的区域保留其自动角色，例如白油下的宽金属被改成 OSP 后记为 `osp × pad`）。
- 阈值写进 `finish.json.zones.*.thresholds`（`padMinMm` / `padMaxFill` / `wideShareMin` / `ringMm` / `mainMinMm2`）；`S` 或阈值非有限数、负数等直接 `ValueError`（渲染器映射为退 2）。
- `zones.*.componentStats` 逐块记录 `index/areaMm2/role/finish/thickMm/fill/wideShare`（展示精度 3 位小数，原始值未舍入参与判定）：用于回答「这块为什么是这个角色」，也是跨尺度复核的入口。它是**自动分配阶段**的逐块诊断：未被显式覆盖时在顶层；有 `--zones-file` 覆盖时只保留在 `automatic.componentStats`，最终归属看按最终标签重算的 `zones`。
- 跨栅格尺度注意：`thick` 由离散 EDT 估计（n 像素宽的轴对齐条带 `thick=2·ceil(n/2)/S`），1.2mm 阈值在 S=14 与 S=28 之间可能让个别近阈值块翻转角色；视觉启发式不承诺亚像素平移不变。
- 两面独立计算；背面挂环仍用同一块板的通孔坐标（不镜像）。
- 想改分工：改 `finish_zones.py` 的 `DEFAULT_RULES` 或用 `--zones-file` 显式覆盖；**没有**要求「每种工艺都必须出现」，一张图只分到 2 种是正常结果。

### 11.4 产物与回执（v1.3.0）

| 文件 | 说明 |
|---|---|
| `preview_front.png` / `preview_back.png` / `preview_real.png` | 拟真预览；混合示意时**三张都**在画面上叠加说明条（`annotation.perFile` 记录实际文字、语言、行数、bbox、字号）。中文字体可用 → `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`（`zh-CN`）；不可用 → ASCII `MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD`（`en`）。小图自动缩字号/折行 |
| `preview_zones.png` / `preview_zones_back.png` | 分区示意图：金=ENIG、银白=HASL、铜橙=OSP、浅银=沉银、蓝灰=沉锡（`zoneLegend` 给出 RGB），不是拟真图 |
| `zones.json` | `schema: "finish-zones/2"`；`policy` / `feasibility` / `scheme` / `baseFinish` / `effectiveFinish` / `finishesUsed` / `visibleFinishesUsed` / `appearance` / `policyId` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `annotation` / `sides`（每面含 `componentStats`） |
| `finish.json` | 渲染回执（见 §5 与 §11.1）；`outputs.zones`（前分区图）、`outputs.zonesBack`（背分区图）、`outputs.zonesJson`（`{file, sha256, bytes}`）只在本次确实生成它们时出现。`charm.mjs:collectOutputs` 对这些键**逐项严格校验**：必须是对象、`file` 等于约定文件名、`sha256` 为 64 位 hex 且与磁盘字节一致，并且 `finish.json.inputSha256` 等于同目录 `design.json` 的 sha256；主预览 `front/back/real` 同样按回执哈希校验（缺回执/坏 JSON 时主预览退回存在性检查） |
| `upstream_previews.json`（charm 写） | design 阶段刚结束时记下上游平涂三图的 sha256 与 `designSha256`，并带 `method:"design-stage-isolated"`；`flat` 只认与清单一致的三图。**强来源的前提**：charm 在 design 开始前把旧三图 + 旧清单移进隐藏备份目录 `.upstream_old_<pid>_<ts>/`（design 失败/缺产物时移回；成功后丢弃备份），所以根目录里存在的三图只可能是本轮 design 写出的；mtime 只作 sanity。独立调用 Python 渲染器没有清单 → `legacySource:"unverified"` |

每面 `zones.front/back` 的内容：

- 自动或自动+显式：`policy: "component-adjacency"`、`policyVersion: "2.2.0"`、`rules`、`thresholds`、`tieBreakOrder`、`roleSemantics`、`goldComponents`、`totalAreaMm2`、`zones[].{finish, areaMm2, share, visibleAreaMm2, components, roles[{role, roleZh, areaMm2}]}`、`componentStats`、`finishesUsed`、`visibleFinishesUsed`；`mainComponent` 在显式覆盖后按最终标签重算（被切成多种工艺时 `finish: null` 并给 `split`）。有显式覆盖时 `overridden: true`、`explicitZones` 列出名称/坐标系，并把覆盖前的自动决策原样保存在 `automatic`（不再冒充最终统计）。
- 纯显式（`scheme=solid` + `--zones-file`）：`policy: "explicit"`、`policyVersion: "1.3.0"`、`zones[].roles` 为空数组、`overridden: true`、`explicitZones`、`roleSemantics` 说明「纯显式分区没有自动角色」。
- `components` 是最终标签图里该工艺的 8 连通块数（按最终画面重算，不沿用覆盖前的数字）。

**水印失败不发布**：`_add_watermark` 失败会抛异常；渲染器退 2，不写任何图、不提交回执。整组产物（三张图 + 分区图 + `zones.json` + `finish.json`）先在内存备齐，再全部写到同目录临时文件（**mkstemp 后立刻登记**，写中途失败也能清理），最后逐个 `os.replace`，**回执最后提交**。

**发布失败状态机（v1.5）**：替换前把每个目标的旧字节读进内存（旧时不存在记 None）；替换中任一 `os.replace` 抛 OSError 时，把已替换的文件按旧字节恢复、旧时不存在的删除、清理全部临时文件。错误信息里保留**真正失败的目标名**，并区分四种状态：

| state | 含义 | 目录状态 |
|---|---|---|
| `snapshot_failed` | 读某个旧文件的快照就失败（例如目标是个目录） | 未做任何替换，原有文件未被本函数改动 |
| `tmp_failed` | 写临时文件失败（磁盘满/不可序列化） | 未做任何替换，临时文件已清理 |
| `rolled_back` | 替换中失败，已按旧字节恢复（共恢复 N 个） | 旧字节全部恢复，临时文件已清理 |
| `rollback_failed` | 替换中失败且回滚也有失败项 | **目录可能新旧混杂，不要当成有效一组**；错误里列出失败目标与回滚失败项 |

回滚只恢复**字节**，不恢复权限/mtime/硬链接身份。`os.replace` 阶段被强杀/断电不会进入 except——见 §11.7。

**清理失败是可见警告（v1.5）**：新结果提交成功后，旧派生物（本次未产出的 `preview_zones*.png` / `zones.json`）的删除是 best-effort；某个 `unlink` 失败时新回执仍有效（`finish.json` 是唯一凭据，`collectOutputs` 只认回执里哈希一致的文件），但 stderr 会打印「警告：新结果已提交…但以下旧派生物清理失败、目录里仍可能残留旧文件：…」，不再静默成功。

**输入/输出冲突保护（v1.4）**：`--design` 或 `--zones-file` 若与任何写入/清理目标（三张预览、两张分区图、`zones.json`、`finish.json`）是同一文件身份（规范化路径相同或 `samefile`，涵盖硬链接/大小写别名），在**任何写入或清理之前**退 2，输入字节不被改动。`--design OUT/design.json`（与 out-dir 同目录但文件名不同）是安全的、允许的；`--zones-file OUT/zones.json` 这种同名冲突会被拒绝。成功切换到 solid/flat 后，旧的 `preview_zones*.png` / `zones.json` 会被清掉（失败则按上段警告）；`charm.json.outputs` 的渲染产物按下面的严格契约收集。

`elapsedMs` 是**发布前**的处理耗时（渲染、水印、分区图、PNG 编码、回执组装），不含 `os.replace` 发布与旧派生物清理。

**charm 侧收集契约（v1.5，`core/charm.mjs` 导出的 `collectOutputs(outDir, opts)`）**：

- `readFinishReceipt(outDir)` 三态：`missing`（没有 `finish.json`）/ `invalid`（坏 JSON、结构不对、`inputSha256` 不是 64 hex、同目录缺 `design.json` 或设计哈希对不上）/ `valid`。
- `valid`：三张主预览（front/back/real）与派生产物（zones/zonesBack/zonesJson）**都**按回执条目校验——条目必须是对象、`file` 等于约定文件名、`sha256` 为 64 位 hex 且等于磁盘字节；任一不满足 → 该产物为 `null`。
- `invalid`：主预览与派生产物**全部 `null`**（校验失败不放宽信任，不会因为回执坏了就退回存在性检查）。
- `missing`：默认也全部 `null`；仅当调用方显式传 `{ allowWithoutReceipt: true }`（兼容旧 out-dir / 只跑上游的调用方）时主预览退回存在性检查，派生产物仍为 `null`。
- `{ expectedRunId }`：给出时要求回执 `runId` 与之相等，否则视为 invalid。`charmOp` 把 render 阶段生成的 `runId` 传下去，所以正常 charm 成功路径证明的是「**本轮运行**写的回执」；直接调用 `collectOutputs(dir)` 不带 `expectedRunId` 时证明的是「**目录中当前自洽**的结果」，不是运行身份。
- 其余文件（design/preprocess/report/eda/gerber 等）不由渲染回执管辖，仍按存在性给出。

`--finish flat` 的来源校验：charm 跑过 design 阶段会写 `upstream_previews.json`。`flat` 校验 `designSha256` 与三图 sha256：一致 → `legacySource: "upstream-design-stage"`；不一致 → 退 2（提示这三张图可能已被拟真渲染改写过，要回退就重跑 charm）；没有清单（例如独立调用 python 渲染器）→ 字节原样保留但 `legacySource: "unverified"` 并在 `legacyWarning` 里明说不能证明是上游平涂。无论哪种情况，`flat` 都**不改写**图像字节。

### 11.5 渲染高度模型（混合路径）

- `solid` 路径（含 `scheme=solid` + `--zones-file`？否——带 zones 走混合路径）：
  - 无 zones 的 solid：与 v1.0 同一算法、同一 RNG 调用顺序，只对整块 gold 求一次高度；`heightModel: "solid-single-height"`。
- 混合路径：`heightModel: "continuous-candidate-per-finish"`。
  1. 金属边界只由完整金属几何（`gold > 0.5`）决定：`d_gold = EDT(gold)`，**不把材质标签当金属边缘**；
  2. 每种实际出现的工艺用同一个 `d_gold` 生成自己的连续候选高度（HASL 圆顶+团块、ENIG 拉丝等，噪声仍只对该工艺生成、RNG 顺序固定）；
  3. 每种工艺的候选高度各自平滑求法线/AO，再用**该工艺的材质**只对属于它的像素着色（GGX 复杂计算从「每种工艺一次全图」降到「各自像素数」）；阻焊/丝印用共享的几何参考表面。
  - 效果：同一块连续铜/金走线被显式分区切成两半时，颜色/粗糙度在边界切换，但不会因为高度拼接求导多出一条假的几何沟槽或 AO 暗线；真实外边缘的 HASL 圆顶仍在（d_gold 在真实边缘归零）。
  - 候选工艺只有一种时（例如 solid + zones 全覆成单一工艺）：直接复用已算出的 `_fields(h)`，不重复高斯/梯度着色场（v1.4）。真实噪声下各工艺候选表面的噪声本不相同，颜色边界两侧的法线会有细微差异——那是材质各自的微表面起伏，不是把材质标签当金属边缘造成的阶跃。
  - 这是「连续铜面上的材质与微表面比较」近似，不模拟真实选择性处理交界的镀层台阶、侧蚀或掩膜痕；HASL 的 `0.24mm` 级圆顶是视觉参数，**不是**工厂镀层厚度声明。
- v1.2 的混合路径是对每种工艺各自的 `EDT(该工艺标签)` 求高度再拼起来统一求导——会在**显式切分**的连续金属内部产生假沟槽；v1.3 已替换。自动分区按整块分配时不触发该问题。

### 11.6 确定性

- `seed = sha256(design.json 字节 + "|" + finish + "|" + VERSION + "|" + maskHex [+ "|" + salt])`；混合或带 zones 时 `salt = "<--seed 或空>|<scheme>|<zones 规范化 sha256>"`。噪声全由该种子驱动的 `numpy.random.default_rng` 产生。
- 同机、同环境、同版本、同输入与参数：两次运行**所有产物**（含 `zones.json`、`zones.png`）逐字节一致（有测试锁）。`VERSION` 进种子，所以改版本号会改变 solid 的噪声种子（与 v1.0/v1.2 非逐字节相同，但算法一致）；跨 numpy/Pillow 版本不作字节保证。
- `elapsedMs` 不进确定性对比。

### 11.7 局限与边界（诚实清单）

- **发布/回滚边界**：正常 OSError（目标被占用/权限）会触发回滚并恢复旧字节（有注入测试：第 2 个替换失败、回执替换失败）；回滚本身失败时错误信息明确说目录可能混杂；强杀/断电仍可能新旧混杂。
- **混合图不可据此下单**：`feasibility: not_fabricable_jlc_standard` 是保守标记；不要拿 `--finish-scheme mixed` 的图配 `fabcheck orderable=true` 当成可制造证据（Gerber 没变，仍是整板单一工艺的几何）。
- **`jlc-standard` 过 = 本项目的策略约束过**，不是工厂认证；银/锡等工艺开放情况未核验。
- **整组发布**：正常失败（含替换阶段的 OSError）会回滚到旧字节（有状态机测试）；但 `os.replace` 序列被强杀/断电时可能新旧混杂（未实现不可变运行目录 + 指针切换）；回滚只恢复字节，不恢复权限/mtime/硬链接身份。
- **来源证明的边界**：强来源（`legacySource:"upstream-design-stage"`）依赖 charm 在 design 前把旧三图移进隐藏备份目录；design 失败/缺产物会移回，但进程若在 design 中途被杀，旧三图会留在 `.upstream_old_*` 隐藏目录里（根目录缺图 → flat 会退 2，不会误用）。mtime 检查是 −2s 容差的 sanity，不是安全边界。
- **collectOutputs 的语义**：带 `expectedRunId` 才是「本轮运行」；不带时只证明「与当前 design 字节自洽」。主预览在 `missing` 且显式 `allowWithoutReceipt` 时才退回存在性检查。
- **componentStats** 是自动阶段诊断：有显式覆盖时只在 `automatic.componentStats`，不要拿它当最终归属。
- **水印是叠加在画面底部说明条**（占底部约 2mm 边距 / 小图会折行），不是另加页脚画布；极端宽高比或极小画幅（缩到 6px 仍放不下）会让混合渲染明确失败（退 2），不会静默出无水印图。
- **分区是视觉启发式**：`pad` 只认「紧凑宽金属」（圆盘/近方形紧凑块）；长矩形、环形、C/L/十字形、细长带孔焊盘可能不命中而落 main 或按邻接分工。跨栅格尺度下近阈值块可能翻转。centerline 等密集粗网格线稿里，`main` 可能是整张网 → 整板几乎全 ENIG（v2.2 实测：舞狮女孩 centerline 模式 ENIG 877.3mm² 含 main 873.5、HASL 23.3 贴深底细线、OSP 12.4 贴浅底细线；v2.0 曾因只看厚度把 98% 判成 HASL pad）。它不是「智能理解语义」，是规则可解释的启发式。
- **`preview_zones.png` 是色块示意**，按最终标签着色（不表现丝印遮挡）；拟真图才带水印。
- **交叉平台**：CJK 字体路径只列了 Windows / 常见 Linux / macOS 的若干位置；找不到时自动 ASCII 文案并记 `language: "en"`。

### 11.8 验证（2026-12-19 本机实测，v1.5.0 复跑）

```bash
# 单元 + 集成（29 项）：分区策略、回执口径、水印/失败不发布、发布状态机、输入冲突、显式覆盖、flat 来源、清理、holes/board-local、单候选等价
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v
# 旧渲染器单测（11 项，确定性/ΔE/flat/非法参数）仍须全过
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_render.py
node --test test/finish-render.test.mjs          # 10 项（含 mixed/CLI 参数/collectOutputs 三态/runId/来源隔离）
node scripts/check-finish-gates.js               # 原闸门 17/17
node test/charm-gate.mjs && node test/cli-contract.mjs   # 21/21、25/25
```

实测（2026-12-19，同一台机器，`vendor/anime-pcb-charm/.venv` 的 python；分母/口径写清）：

- **舞狮女孩 55mm / 2 层 / mask `#2C4E8A` / `--line-mode boundary --gold-dense 0.75 --preprocess=false`**，v1.5.0 `--finish enig --finish-scheme mixed`：总开窗金属 **443.575 mm²**（495 块），`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；ENIG **104.536 mm²**（`main` 98.096 + `silk` 6.44，36 块；可见 103.972）、HASL **300.158 mm²**（`ring` 2.101 + `copper` 298.057，381 块；可见 299.328）、OSP **38.881 mm²**（`pale`，78 块）；`heightModel=continuous-candidate-per-finish`；`elapsedMs` 见 `out/charm-lion-girl-mixed/finish.json`（发布前处理耗时；单次实测有波动，不构成性能承诺）。`mainComponent.index=2`。
- **同一设计 centerline 线稿**（`--line-mode centerline --gold-dense 0.65`，其余同上）v1.3.0：ENIG **877.286 mm²**（`main` 873.546 + `silk` 3.74，17 块）、HASL **23.344 mm²**（`copper`，82 块）、OSP **12.36 mm²**（`pale`，67 块）；elapsed **28.6 s**。对比 v2.0 曾报 HASL 896.819mm²（`pad` 873.546）——参数/策略改了，见 §11.9。
- **夹具** `test/fixtures/finish/design.json`（合成几何；v1.3.0 测值，`ppmm=14, renderPpmm=14`）：总开窗 178.735mm²（8 块），`finishesUsed=[hasl,osp]`；HASL **151.974 mm²**（`ring` 4.959 + `pad` 147.015，4 块；可见 151.704）、OSP **26.760 mm²**（`pale`，4 块）；`mainComponent: null`（最大块先被判成 pad）；elapsed **1.2 s**。`annotation.perFile.preview_real.png`：`lines: 2, fontPx: 9, language: zh-CN`（小图自动折行）。v1.4：舞狮女孩 front `bbox [324,1069,831,1106] fontPx 18 lines 1`；`real` 为 `2 行 fontPx 9`。
- e2e（**v1.5.0** 复跑，2026-12-19）：舞狮女孩 mixed exit 0、8 阶段全 0、`fabcheck.orderable=true`、`version=1.5.0`、回执 `runId` 非空、`warnings=[]`、`outputs` 含 `previewZones/previewZonesBack/zonesJson/upstreamPreviews`、`elapsedMs=31577`；分区数字与 v1.4 相同（见上）。夹具脸 mixed exit 0、8 阶段全 0、`finishesUsed=[enig,hasl,osp]`、`elapsedMs=19315`、`warnings=[]`。夹具脸 flat exit 0、`legacySource=upstream-design-stage`、`outputs` 无 zones 系列、`warnings=[]`。三条的 `upstream_previews.json` 均为 `method=design-stage-isolated`、`previews={front,back,real}`，`out/` 下无 `.upstream_*` 残留。
- 旧的 11 项单测与闸门 17/17 在 v1.5.0 下仍全过（ΔE 等读数见闸门日志；`version` 参与种子，所以 PNG 字节与 v1.2/v1.0 不同，属预期）。

### 11.9 变更文件与回滚（v1.1 → v1.5）

| 文件 | 角色 |
|---|---|
| `core/render/finish_zones.py` | v2.2.0：连通块级角色（挂环/紧凑宽金属三条件/主轮廓/可见邻接三分法/平票/兜底）、EDT 最近块邻接、LUT 上色、`return_roles`、阈值校验、`componentStats` 逐块诊断 |
| `core/render/finish_render.py` | v1.5.0：mixed 别名、策略校验、水印（中文/ASCII/折行/统一 pad·gap 布局/失败即失败）、整组临时文件发布 + 替换失败回滚、输入/输出重名拦截、`zones.json` schema 2、显式分区先到优先 + board-local(平移 +minx,+miny) + holes、最终标签统一生成报告/整数计数可见集合（solid 空金属/全遮挡也按真实像素）、连续候选表面高度模型、逐像素着色、单候选复用 fields、flat 来源校验、旧派生物清理、`outputs.zonesBack`、`--run-id`/回执 `runId`、发布状态机（snapshot_failed/tmp_failed/rolled_back/rollback_failed + 失败目标名）、清理失败 stderr 警告 |
| `core/charm.mjs` / `core/ops.mjs` | `--finish` / `--mask-color` / `--finish-scheme` / `--finish-policy` / `--zones-file`；`upstream_previews.json` 原子写入 + **design 前隔离旧三图**（`isolateUpstreamPreviews`/`recordUpstreamManifest`/`restoreUpstreamPreviews`，失败撤旧清单并记 `UPSTREAM_MANIFEST` warning）；导出的 `collectOutputs` 三态回执 + `expectedRunId` + `allowWithoutReceipt`；`--run-id` 透传；CLI 参数表 |
| `docs/finish-rendering.md` | §1–§10 v1.0 原理；§11 v1.3 混合示意 |
| `docs/research/jlc-finish-mixing.md` | 嘉立创查证记录（证据强度分级） |
| `docs/review/*` | GPT-6.1 Sol × Lead 的迭代记录与决定 |
| 测试 | `core/render/test_finish_render.py`（11）、`core/render/test_finish_zones.py`（29）、`test/finish-render.test.mjs`（10）、`scripts/check-finish-gates.js` |

v1.5.0 复跑：`test_finish_zones.py` 29/29 OK（35.8s）、`test_finish_render.py` 11/11 OK（35.1s）、`node --test test/finish-render.test.mjs` 10/10 pass、`check-finish-gates.js` exit 0、`charm-gate.mjs` 21/21、`cli-contract.mjs` 25/25。

回滚：回到整板单工艺用 `--finish <enig|hasl|osp|silver|tin> --finish-scheme solid`（默认即是）；`--finish flat` 回到上游平涂（需来源清单）。代码回滚按上表文件逐轮回退；v1.3 的混合算法变更只在 `finish_render.py`，`finish_zones.py` v2.2 可独立替换为旧版（但回执/测试契约按版本对应）。

```
