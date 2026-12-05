# 概念表

一个术语一行：定义、容易混淆的邻居、权威出处。**先看邻居那一列** —— 这个仓库里多数误读
来自把两个不同的东西当成同一个（`ok` 与可下单、组数与叶子数、自评与独立校验）。

| 术语 | 一句话定义 | 容易混淆的邻居 | 权威出处 |
|---|---|---|---|
| `_run.json.ok` | 流水线**自评**「这一轮跑完了没有」的布尔 | `fabcheck` 的退出码（能不能下单）；DRC 是否 0 | [AGENTS.md](../AGENTS.md) 第 2 条、`core/ops.mjs` |
| `fabcheck` 退出码 | 「这些产物文件能不能直接下单」的**唯一权威**：0 可 / 1 阻断 / 2 调用错误 | `_run.json.ok`；`verdict: PASS` 文本；DRC 0 | [CLI 参考](cli/README.md)、`scripts/fabcheck.js` |
| settle 窗口 | 目录要静默多少秒才算「已沉淀」，才会进普查分母 | 目录是否存在；文件 mtime | [MEASUREMENTS](MEASUREMENTS.md)、`out/_probe/fab-census.py` |
| 在飞 | 已存在但还在写、未满足 settle 的产物目录 | 沉淀 | [MEASUREMENTS](MEASUREMENTS.md) |
| 沉淀 | 等待时长 ≥ settle 窗口、可进普查分母的产物目录 | 在飞；`out/` 里全部目录 | [MEASUREMENTS](MEASUREMENTS.md) |
| 设计 JSON | `designs/*.json`：位号 + LCSC 号 + `connections` 连接表；坐标单位 mil | 产物目录；`_run.json` | [ARCHITECTURE](ARCHITECTURE.md) §10 |
| 产物目录 | `out/<名>-<时间戳>/`：Gerber / BOM / PnP / Netlist / Board.pdf + `_run.json` | 设计 JSON；EDA 工程 | [REPRODUCE](REPRODUCE.md) §3 |
| invoke 函数体 | `scripts/*.js` 是交给 EDA 的**函数体**（可顶层 `await`），不是 CommonJS 模块 | 普通 Node 脚本；`.mjs` 才是 ESM | [AGENTS.md](../AGENTS.md) 第 1 条 |
| 薄壳 | `cli/` `mcp/` `plugin/` 只做协议转换，业务逻辑全部转发给 `core/ops.mjs` | 「三个入口各有一份实现」 | [AGENTS.md](../AGENTS.md)、[ARCHITECTURE](ARCHITECTURE.md) §2 |
| 单一实现处 | 每个操作只有一处实现（`core/ops.mjs` 的 `OPS` 表），外壳从它生成帮助与工具列表 | 三份实现互相漂移 | [ARCHITECTURE](ARCHITECTURE.md) §3 |
| 三态退出码 0 / 1 / 2 | 0 通过 / 是；1 判定为否（**这是结果，不是错误**）；2 调用错误或没能测量 | 布尔 `ok`；抛异常 | [ARCHITECTURE](ARCHITECTURE.md) §4 |
| 自评 vs 独立校验 | 自评 = 流水线读自己的日志；独立校验 = 只读产物、重新判一遍 | 「都绿就算好」 | [WHY](WHY.md) §2.2、`scripts/verify-artifacts.js` |
| 17 项校验 | README 对独立产物校验的口径（14 项设计↔产物一致性 + 3 项电气自洽） | DRC 违规数；`fabcheck` 阻断数；实际打印的 `passes` 数会随设计变（语料 18–19） | [README](../README.md)「独立校验」、`scripts/verify-artifacts.js` |
| `compact-fit` | 首轮通过且板框填充率 < 0.5 时，按 `sqrt(填充率)×1.15` 缩板框**再跑一遍**择优 | 布局后剪板框（已验证是死路：68 个网络全断） | [架构](ARCHITECTURE.md) §13.1「板框面积优化」、`run-all.ps1` |
| DRC 叶子 | 详细 DRC 树里最末端的一条违规 | DRC 组；`drcPassed` 布尔；`drcLeafCount` | [FAILURES](FAILURES.md) 第 15 条、`scripts/pipeline3.js` |
| keepout | 禁元件 / 禁布线 / 禁覆铜的保留区或净空带 | 覆铜（pour，导体）；板框（outline，物理边界） | [capabilities.json](../capabilities.json) 的 `pcb_primitive_region_keepout` |
| 图元 / 铜区 | Gerber 的绘制指令（`D01` / `D03`）计数与铜多边形数；「零铜」按图元数判 | 文件体积；DRC 0；层数 | `scripts/verify-artifacts.js`、`scripts/fabcheck.js` |
| 危险 / 悲观方向分歧 | 自评 ok 但实际不可下单 = 危险；自评失败但实际可下单 = 悲观 | 总分歧数；「不一致」这个模糊说法 | [MEASUREMENTS](MEASUREMENTS.md)、[WHY](WHY.md) §2.2 |
| 能否下单 = 合取 | 产物可制造性（`fabcheck`）**且** 电气判据（EDA DRC / `verify-drc.js`）同时成立 | 任一单项 PASS | [README](../README.md) 已知限制第 7 条、[NOTICE](../NOTICE.md) §三 |
