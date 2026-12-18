# 混合表面处理：GPT-6.1 Sol × Lead 的审查/优化迭代记录

本目录记录「同一块板混用多种表面处理」这一轮功能的迭代过程：谁在什么时候提了什么、Lead 采纳了哪些、拒绝了哪些、为什么。

## 角色与通道

- **GPT-6.1 Sol（优化方）**：`scripts/sol_loop.mjs` 通过 Jarvis Responses API（`https://jarvisai.to/v1/responses`，模型 `gpt-6.1-sol`，流式必需）调用；token 只在运行时从 `JARVIS_TOKEN` 或本机 DSH profile 读取，不入库。GPT 没有本仓库文件系统工具，提示词里附带它要审的完整文件/ diff，它的回复原样落成 `round-N-<role>.md`（脚本加时间/用量头）。
- **Lead（DeepSeek Harness，对抗性审查方 + 执行方）**：读 GPT 的回复，逐条核验（能跑的命令自己跑、能构造的反例自己构造），把采纳/驳回写进 `round-N-decision.md`；代码改动、测试、提交、推送由 Lead 执行并复跑验证。
- **降级**：`gpt-6.1-sol` 走 Jarvis 的日配额（北京时间 00:00 重置）。配额耗尽时 `sol_loop.mjs` 退出 75；只有显式 `--allow-fallback` 才会改走本机 CC Switch 的 `gpt-6-sol`（**不是 6.1**，回复头会标记「降级」）。截至 Round 1 未使用降级。

## 轮次

| 轮 | 文件 | 状态 |
|---|---|---|
| 1 | `prompts/round-1-optimize.md` → `round-1-optimize.md` → `round-1-decision.md` | 提示词已提交（快照 `51b983c`）；等 GPT-6.1 Sol 配额（北京时间 00:00） |
| 2 | `prompts/round-2-review.md` → `round-2-review.md` → `round-2-decision.md` | 待 Round 1 采纳后 |
| … | … | … |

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
