# 贡献指南

> 先读 [AGENTS.md](AGENTS.md) —— 那是本仓库的硬约束（三条不许 + 改文件的规矩）。
> 本文件只讲「怎么跑起来、改完怎么验」，不重复约束条文。

## 环境

| 用途 | 需要 |
|---|---|
| 全部接入层（CLI / MCP / 插件 / `fabcheck` / `idea-to-design`） | Node ≥ 22.17，任意系统 |
| `pcb build` / `pcb verify`（完整流水线） | Windows + PowerShell 7（`pwsh`）+ 嘉立创 EDA 桌面端 |
| `pcb census` | Python 3（`PCB_AUTO_PYTHON` 可指定解释器） |
| 视频/图表重出 | ffmpeg（可选，`docs/media/` 已有成片） |

## 三条命令先跑通

```bash
node cli/pcb.mjs list                    # 全部操作（含只读自检 doctor；清单以 OPS 表为准，不记个数）
node cli/pcb.mjs fabcheck examples/d1    # 退出码 0 可下单 / 1 阻断 / 2 调用错误
node cli/pcb.mjs census --settle 180     # 全语料普查（需要 Python）
```

## 改完必须自己验

```bash
npm test                     # 语法/路径/文档/放置/DRC 等全套闸门 + smoke + 插件外壳
node test/concurrency.mjs    # 本次并发加固的回归：峰值≤上限、超时杀孙进程、census 串行化
```

- **不要拿 `complete` 当通过**，也不要把别人的 `STATUS=ok` 当通过：自己重跑。
- 闸门必须**能失败**。新加断言时，先证明它在坏样本上会红。
- 报告数字必须带**分母、settle 窗口、测于何时**（见 AGENTS.md 第 3 条）。

## 改动落在哪

| 目录 | 职责 | 规矩 |
|---|---|---|
| `core/ops.mjs` | **唯一实现**：全部操作（含只读自检 `doctor`；个数见 `OPS` 表，不记死） | 行为只改这里；`cli/` `mcp/` `plugin/` 是薄壳 |
| `scripts/` | 流水线本体（CommonJS） | **禁止**加 `import`/`export`；新 ESM 用 `.mjs` |
| `out/_probe/` | 量具（可复算的测量脚本） | 读不到输入时**不许沉默**；报告要能说明来源 |
| `test/` | 闸门与契约测试 | 退出码 0 过 / 1 发现失败 / 2 环境问题 |
| `docs/media/` | 演示视频、海报 | 入库的是**投放副本**（crf26），母版在 gitignored 的 `video/out*` |

## 并发与长任务

- 所有 `run-all.ps1` 共用一份 EDA session；并发会在 `.pipeline.lock` 上排队。
- `pcb build` 在 spawn 前受 `core/build-semaphore.mjs` 限制（默认 3，`PCB_AUTO_MAX_BUILDS`），
  `pcb census` 默认 1（`PCB_AUTO_MAX_CENSUS`）。**不要**用「多开几个」来提速。
- 超时/取消会杀整棵进程树；此时退出码是 **2（没能测完）**，不是 1（结论为否）。

## 提交 PR

1. 一个文件只有一个写者；改前记 `sha256_12`，改后打印落地行。
2. 只提交**本次相关**的文件；工作区里别人的改动不要顺手带上。
3. PR 描述里写清：改了什么、怎么验的（命令 + 退出码 + 关键读数）、有什么没验到。
4. 安全问题不要开公开 issue，用 GitHub Security Advisory 私下报告。
5. 参与讨论即表示同意 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)（Contributor Covenant 2.1）。
