# NOTICE · 覆盖范围与免责声明

本文件是 [LICENSE](LICENSE)（MIT）的**补充说明**，回答两个问题：
MIT 覆盖的是哪些东西，以及哪些结论**不能**从本仓库推出来。

---

## 一、没有一块板被真正制造过

这是本项目最大的硬伤，写在这里而不是藏在正文里：

**本仓库所有「可打样 / 可下单 / DRC 0 违规」的结论，都是文件层面的判断。**
没有任何一块板被送到 PCB 厂、被铣出来、被贴片、被通电、被测量过。

因此本仓库**不主张**：

- 这些设计焊出来一定能工作；
- 元件之间的电气特性（容差、阻抗、温漂、EMI）已被验证；
- 任何一块板通过了功能测试、安规认证或可靠性试验。

能主张的只有一句：**在给定的 EDA 版本与给定的判据下，这些产物文件通过了这些检查。**
判据挂在仓库里，可以自己重跑（见 README 的「独立校验」；闸门总数与各闸门读数只在 [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md) 维护，本文不复制数字）。

想把这句话推翻很简单 —— 造一块出来测。在那之前，它是真的。

---

## 二、MIT 覆盖什么，不覆盖什么

**覆盖**：本仓库里的源代码、脚本、文档、设计 JSON、测试与判据 —— 按 [LICENSE](LICENSE) 的 MIT 条款使用。

**不覆盖 / 不由本项目授权**：

| 东西 | 归属 |
|---|---|
| 嘉立创 EDA Pro（`lceda-pro.exe`） | 嘉立创 / 立创商城，按其自身许可使用。本仓库**不附带**它 |
| `api/` 下的接口参考（584 类型 / 793 方法） | 由本仓库逆向整理，**仅作文档用途**；接口与其实现的著作权归原厂 |
| 元件库数据、封装、datasheet 链接 | 立创商城 / 各原厂 |
| 器件商品编号（如 `C14663`）与第三方商标 | 各自权利人 |
| 用户自己产出的板子与 Gerber | 用户自己的，本项目不主张任何权利 |

---

## 三、使用风险

1. **打样前请人工复核。** 工具链会给出 `fabcheck` 的分级结论与提醒（如 `low-trust part`、
   `valueCodeMismatch`），这些是**建议复核**的信号，不是判决。
2. **电气间距 / 短路 / 网表连通性不由 `fabcheck` 负责。** 那三件事由 EDA 自己的 DRC 与
   独立复核 `scripts/verify-drc.js` 负责；`fabcheck` 只判产物可制造性。
   它的输出里永远带一条 `scope.electrical` 说明这一点 —— **它的 `PASS` 不是「没有短路」**。
3. **结果不可完全复现。** 同一个设计文件、同一份代码，多次运行可能得到不同的 DRC 结论
   （实测四次：3 次 0 叶子、1 次 7 叶子，工程 UUID 每次不同）。报一次结果时必须同时报这件事。
4. **只支持嘉立创 EDA Pro 4.1.111。** 其他版本未验证，接口可能已变。

---

## 四、第三方组件

**Node 侧**：运行时零依赖（只用 Node 内置模块）。仅在跑测试闸门时需要：

- `acorn` / `eslint-scope`（`devDependencies`）—— 解析 `scripts/*.js` 的真实执行形式；
- 可选：Python（部分量具）、PowerShell 7（`run-all.ps1` 与多数闸门）、ffmpeg（视频流水线）。

它们的许可证由各自上游提供，本仓库不重新分发。

**Python 侧：`vendor/kicad-happy/` 是本仓库**唯一**内置（重新分发）的第三方代码。**

- 上游：<https://github.com/aklofas/kicad-happy>，作者 Andrew Klofas（`Copyright (c) 2025 Andrew Klofas`）。
- 许可证：MIT，原文逐字保存在 [`vendor/kicad-happy/LICENSE`](vendor/kicad-happy/LICENSE)（与上游一致，未改写、未追加条款）。
- 版本：**v3.0.2**，commit `6b9767e19979cdef91631573753b1547efdbeab9`（`main` 与该 tag 同一提交）。
  出处、抓取时刻、包含/排除清单、以及逐文件 sha256 清单在 [`vendor/kicad-happy/UPSTREAM.json`](vendor/kicad-happy/UPSTREAM.json) 与 `vendor/kicad-happy/MANIFEST.sha256`，
  由 [`test/vendor-drift.mjs`](test/vendor-drift.mjs) 钉住：改一个字节、或漏掉一个文件，闸门就红。
- 被改动的部分：**只删不改** —— 去掉了上游的编辑器适配层（`.claude-plugin/`、`.codex-plugin/`、`.cursor/`、`.opencode/`、`action/`、`tools/`）
  与符号链接目录 `.agents/`（Windows 上解包会失败），以及上游自带的测试脚本。**没有一行算法/规则被本仓库改写**；
  `core/kicad-runner.mjs` 只是在外面套了一层「进程探测 + 归一化 + 只读」的调用壳。
- 它自带的能力边界归上游：上游 README 明确写了「Nothing on this page was measured on a bench」类似口径，
  我们在 [docs/STATUS.md](docs/STATUS.md) 与 `capabilities.json` 里也把它标成 `pilot`，不是 `verified`。
- 再分发本仓库时，`vendor/kicad-happy/LICENSE` 必须随包保留 —— 这是 MIT 的唯一硬要求。

**Python 侧的外部工具（不随包装）**：SPICE 模拟器（ngspice / LTspice / Xyce）是**可选**的；
没有它时 `review` 把 `spice` stage 记成 `skipped` 并写 reason，**不会**假装跑过。

**可选第三方组件：`anime-pcb-charm`（GPL-3.0）—— 不随本仓库分发。**

- 上游：<https://gitee.com/xuelianer1218/anime-pcb-charm>，作者挽洲。
- 许可证：**GPL-3.0**。这与上面的 kicad-happy（MIT）是**两种不同的许可**，不要混用一句话概括。
- 它在哪：**不在本仓库里**，也不在 npm / Release 包里。把 GPL 代码提交进 MIT 仓库会让许可边界失真，
  所以 `vendor/anime-pcb-charm/` 写在 `.gitignore` 里，由使用者自己装。
- 怎么装：`node cli/pcb.mjs charm art.png --install`（从 Gitee clone 到 `vendor/anime-pcb-charm/`
  并 `uv sync`），或手工 clone 到 `~/.dsh/skills/anime-pcb-charm/`（同样可用 `--charm-dir` /
  `PCB_CHARM_DIR` 指到别处）。
- 集成层：`core/charm.mjs` 是 MIT，**只以子进程方式调用**该技能，不链接、不复制它的代码。
- 许可边界：再分发该技能本身、或基于它做的修改，按 **GPL-3.0** 处理那一部分 —— 本仓库的 MIT
  **不覆盖它**。它输出的预览图与 Gerber 属于你的产物，本项目不主张任何权利（同上面「不覆盖」表）。

---

## 五、引用与再分发

- 转载结论时请**连分母与时刻一起转**。本仓库所有百分比都带「分母是什么、什么时候测的」，
  只转百分比而不转分母，会让一个本来诚实的数字变成不可核对的断言。
- 若你基于本仓库做出改进，欢迎提 issue / PR；但**不要把「我跑通了」写成「这板能造」** ——
  两者之间隔着一次真实的制造。
