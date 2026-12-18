# 文档导航与信息归属

按当前问题选入口，不必先读完所有文档。两条规矩：**同一件事只有一个维护位置**；
规范、实现与历史报告冲突时，以维护位置为准 —— 历史材料只说明当时发生过什么。

## 按任务阅读

| 当前任务 | 先读 | 需要更多时 |
|---|---|---|
| 第一次接触项目 | [根 README](../README.md) | [项目故事](PROJECT-STORY.md)、[为什么这么比](WHY.md) |
| 想跑一条命令试试 | [复现](REPRODUCE.md) §1 与会话自检 | [Agent 入口](AGENT-ENTRY.md) |
| 想知道现在到底能不能用 | [能力状态](STATUS.md) | [已知限制](../README.md#已知限制)、[失败与根因](FAILURES.md) |
| 想知道下一步该投哪儿、为什么 | [第一性原理与路线图](FIRST-PRINCIPLES-ROADMAP.md) | [WHY](WHY.md)、[MEASUREMENTS](MEASUREMENTS.md) 的阻断分解 |
| 要改流水线代码 | [AGENTS.md 硬契约](../AGENTS.md) | [架构](ARCHITECTURE.md)、[失败与根因](FAILURES.md) |
| 要发版 | [发布工程](releases/README.md) | [证据包规则](releases/evidence/README.md)、[本版基准](releases/evidence/v1.3.0/baseline.md) |
| 接进自己的 Agent | [Agent 入口](AGENT-ENTRY.md) | [平台支持](SUPPORT.md)、`node install/install.mjs --list` |
| 查失败根因 | [失败与根因](FAILURES.md) | [复现](REPRODUCE.md) §6「已知失败模式」 |
| 查某块板为什么不可下单 | [CLI 参考](cli/README.md) 的 `fabcheck` 一节 | 跑 `node cli/pcb.mjs fabcheck <目录>`；[失败与根因](FAILURES.md) |
| 查 API 逆向结论 | [逆向笔记](REVERSE-NOTES.md) | 离线 [api/](../api/) 与 `scripts/CANVAS-API-RCA.md` |
| 查性能与并发 | [架构](ARCHITECTURE.md) 的调用链与运行时 | [并发保护](../README.md#并发保护进程内闸门--全局锁--杀整棵进程树)、`core/build-semaphore.mjs` |
| 要加/查安装孔 | [安装孔](MOUNTING-HOLES.md) | [CLI 参考](cli/README.md)、`scripts/mounting-holes.mjs`、`test/mounting-holes.test.mjs` |
| 要出 3D 外壳 | [3D 外壳](ENCLOSURE.md) | `scripts/enclosure.mjs`、`scripts/forma/enclosure.template.forma`、`scripts/_enclosure-verify.mjs` |
| 要把一张角色图变成 PCB 挂件 | [挂件（`charm`）](../.agents/skills/pcb-auto/references/CHARM.md) | [根 README](../README.md) 的「第三个入口」、[板类声明](BOARD-MANIFEST.md) 的 `decorative` |
| 想看同一阻焊色在不同表面处理下的拟真预览 | [拟真工艺渲染](finish-rendering.md) | [挂件（`charm`）](../.agents/skills/pcb-auto/references/CHARM.md)、`node cli/pcb.mjs describe charm` |
| 想查嘉立创能否在一块板上混用多种表面处理 | [嘉立创混合工艺查证](research/jlc-finish-mixing.md) | [拟真工艺渲染 §11](finish-rendering.md) 的混合示意与 `--finish-policy` |
| 要查/扩器件库 | [实时器件库](CATALOG-LIVE.md) | [目录](CATALOG.md)、`scripts/catalog-index.js`、`node scripts/_catalog-verify.mjs` |

## 信息只有一个维护位置

| 信息 | 维护位置 | 其他入口怎么引用 |
|---|---|---|
| 能力状态（能不能用、到什么程度） | [STATUS.md](STATUS.md) | 只链接，不复制状态词 |
| 全部实测数字（含分母与 as-of） | [MEASUREMENTS.md](MEASUREMENTS.md) | 引用时带本页 as-of，不抄数值 |
| 功能清单与边界 | [FEATURES.md](FEATURES.md) + [capabilities.json](../capabilities.json) | 指向条目，不另写能力表 |
| 概念定义 | [concepts.md](concepts.md) | 术语首次出现处链接本页 |
| CLI 契约（参数 / 退出码 / 示例） | [cli/README.md](cli/README.md) | 只说「见 CLI 参考」，不复述参数 |
| 失败与根因 | [FAILURES.md](FAILURES.md) | 引用条目号，不改写结论 |
| 平台支持与验证等级 | [SUPPORT.md](SUPPORT.md) | 引用等级，不重排矩阵 |
| 发布证据 | [releases/evidence/](releases/evidence/README.md) | 按版本链接；冻结后不改写 |
| 数字的复算命令 | [MEASUREMENTS.md](MEASUREMENTS.md) 的「复算命令」列 | 只给命令名，不另写一套算法 |
| 器件库的权威来源与回填规则 | [CATALOG-LIVE.md](CATALOG-LIVE.md) | 引用「EDA 是权威」；目录只是薄索引，别抄事实字段 |
| 安装孔的表示方式与规格 | [MOUNTING-HOLES.md](MOUNTING-HOLES.md) | 引用「板级 NPTH」结论，不另写一份孔径表 |
| 外壳几何、开口与自证判据 | [ENCLOSURE.md](ENCLOSURE.md) | 引用本页公式与判据，不重算一遍 |

## 新增文档前先判断

写它服务于**当前用法 / 长期设计 / 自动复现**三者之一吗？

- 是 → 写进 `docs/`，并在「按任务阅读」补一行入口。
- 不是（一次性证据、临时探针、单次运行日志）→ 放 `out/_probe/`，不进 `docs/`。
- 已有同主题的旧页 → **更新旧页优先**；再写一份综合指南必然与旧页漂移。
- 新增数字或状态 → 只写进 [MEASUREMENTS](MEASUREMENTS.md) / [STATUS](STATUS.md)，别在本页复制。
