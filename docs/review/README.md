# 混合表面处理：GPT-6.1 Sol × Lead 的审查/优化迭代记录

本目录记录「同一块板混用多种表面处理」这一轮功能的迭代过程：谁在什么时候提了什么、Lead 采纳了哪些、拒绝了哪些、为什么。

## 角色与通道

- **GPT-6.1 Sol（优化方）**：`scripts/sol_loop.mjs` 通过 Jarvis Responses API（`https://jarvisai.to/v1/responses`，模型 `gpt-6.1-sol`，流式必需）调用；token 只在运行时从 `JARVIS_TOKEN` 或本机 DSH profile 读取，不入库。GPT 没有本仓库文件系统工具，提示词里附带它要审的完整文件/ diff，它的回复原样落成 `round-N-<role>.md`（脚本加时间/用量头）。
- **Lead（DeepSeek Harness，对抗性审查方 + 执行方）**：读 GPT 的回复，逐条核验（能跑的命令自己跑、能构造的反例自己构造），把采纳/驳回写进 `round-N-decision.md`；代码改动、测试、提交、推送由 Lead 执行并复跑验证。
- **降级**：`gpt-6.1-sol` 走 Jarvis 的日配额（北京时间 00:00 重置）。配额耗尽时 `sol_loop.mjs` 退出 75；只有显式 `--allow-fallback` 才会改走本机 CC Switch 的 `gpt-6-sol`（**不是 6.1**，回复头会标记「降级」）。截至 Round 1 未使用降级。

## 轮次

| 轮 | 文件 | 状态 / 结果 |
|---|---|---|
| 1 | `prompts/round-1-optimize.md` → `round-1-optimize.md` → `round-1-decision.md` | ✅ GPT-6.1 Sol 2026-12-19T00:04+08（`jarvis-responses`，input 40182 / output 14612）；13 条发现 + 5 项优化全部采纳/部分采纳 → **v1.3.0 / 分区策略 v2.2.0**（提交 `a681f4a`） |
| 2 | `prompts/round-2-review.md` → `round-2-review.md` → `round-2-decision.md` | ✅ GPT-6.1 Sol 2026-12-19T09:09+08（input 51655 / output 14680）；12 条发现全部采纳/部分采纳 → **v1.4.0**（提交 `a40cb24`）：发布失败回滚、输入冲突保护、board-local 方向、三态收集（v1.4 为两态，Round 3 再收紧）、零金属/全遮挡统计、水印统一布局 |
| 3 | `prompts/round-3-review.md` → `round-3-review.md` → `round-3-decision.md` | ✅ GPT-6.1 Sol 2026-12-19T09:28+08（input 33379 / output 8443）；结论「暂不建议收敛」：2 条 P1（无效回执放宽主预览、mtime 仍可给旧图签强来源）+ 回滚诊断/Voronoi 夹具 → **v1.5.0**（提交 `eff405b`）：三态回执 + `expectedRunId`、design 前隔离旧三图、发布状态机四态、清理失败警告 |
| 4 | `prompts/round-4-review.md` → `round-4-review.md` → `round-4-decision.md` | ✅ GPT-6.1 Sol 2026-12-19T09:41+08（input 29720 / output 7054）；确认两条 P1 已解决，新提 R1（恢复失败仍删备份）/R2（目录型回执算 missing）/R3（runId 被兼容开关绕过）+ 文档矛盾 → **v1.6.0**（提交 `af9d71b`）：恢复失败/冲突保留备份并诊断、非普通文件回执 invalid、runId 优先于兼容开关、§11.7 重写。Lead 判定**已收敛**（GPT 未再发第 5 轮确认；其 Round 3 收敛判据「两项 P1 修复 + 负例 + 边界如实入文档」在 v1.6 后满足） |
| — | `docs/finish-rendering.md` §11 | v1.6.0 口径 + 三张最终对比图（`docs/media/`）；四轮全部走 Jarvis `gpt-6.1-sol`，**未使用降级通道** |

## 复跑

```bash
# 干跑：只打印将发什么、发到哪
node scripts/sol_loop.mjs --round 2 --role review --prompt-file docs/review/prompts/round-2-review.md --out docs/review/round-2-review.md --dry-run
# 真跑：配额用完时退出 75（不加 --wait-until-reset 就立刻返回）
node scripts/sol_loop.mjs --round 2 --role review --prompt-file docs/review/prompts/round-2-review.md --out docs/review/round-2-review.md
# 等北京时间 00:00 配额重置后自动重试（最多 2 次等待）
node scripts/sol_loop.mjs --round 2 --role review --prompt-file docs/review/prompts/round-2-review.md --out docs/review/round-2-review.md --wait-until-reset
```

## 诚实性约定

- GPT 的回复是**建议**，不是事实：每条都要 Lead 核验（跑命令/写反例）。采纳的改动必须在 `round-N-decision.md` 里对应到具体提交与测试结果；驳回的写清理由。
- 迭代记录只写可复核的事实（命令、退出码、文件路径、提交哈希、时间），不写「应该没问题」。
- 每一轮的功能改动只提交到 `feat/finish-mixed-rendering`（及后续 `feat/mixed-finish-rN`）分支，不动 `main`；工作区里与本次无关的未提交改动不进入任何提交。
