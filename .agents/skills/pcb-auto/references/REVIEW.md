# 静态评审（`review`）—— 外部规则的只读检查，不是「电气验证」

> 这是 `pcb-auto` 的**第五类**判据。`fabcheck` 回答「这批文件能不能送打样」，
> `review` 回答另一个问题：**kicad-happy 的静态规则在这块板/这批产物上看到了什么**。
> 两者不互相背书：`review` 退 0 不能把 `fabcheck` 的 1 改成 0，反之亦然。

实现层：`core/kicad-runner.mjs`（stage 执行 + 归一化）；操作信封：`core/ops.mjs` 的 `review`。
被调用的上游代码 vendored 在 `vendor/kicad-happy/`（`aklofas/kicad-happy` v3.0.2，
MIT，commit `6b9767e19979cdef91631573753b1547efdbeab9`；纯净性由 `test/vendor-drift.mjs` 钉着）。

## 用法

```bash
node cli/pcb.mjs review <目录> [--stages a,b,c] [--strict] [--online]
node cli/pcb.mjs describe review          # 完整契约（access / args / exitCodes）
node cli/pcb.mjs fabcheck <目录> --review # 附加一份评审，不改变 fabcheck 的结论/退出码
node cli/pcb.mjs verify --review          # 附加一份对仓库根的评审，不改变 verify 的结论/退出码
```

`<目录>` 里只要能找到**任一种**可评审产物即可：

| 产物 | 形态 | 触发的 stage |
|---|---|---|
| Gerber / 钻孔 | `*.zip` 里含 GERBER（或文件名带 gerber），或散装 `.gtl/.gbl/.gto/.gts/.gko/.drl` | `gerbers` |
| 原理图 | `*.kicad_sch` | `schematic` → `cross` / `emc` / `thermal` / `spice` |
| 布局 | `*.kicad_pcb` | `pcb` → `cross` / `emc` / `thermal` |

一个都没有 ⇒ **退出码 2**（`error.code=NO_REVIEWABLE_ARTIFACTS`）。这不是「评审通过」。

## 退出码（三态，处置相反）

| 码 | 含义 | 处置 |
|---|---|---|
| 0 | 所有**执行的** stage 完成，且 error 级发现 0（warning 允许；`status` = `pass` / `warn`） | 可继续；warning 想当失败就用 `--strict` |
| 1 | 有 error 级发现 / `--strict` 下 warning>0 / 自动模式下有 stage 失败 —— **这是结论，不是错误** | 去修板子或设计 |
| 2 | 没能测：缺 Python ≥3.10 / 目录不存在 / 无可评审产物 / **显式点名**的 stage 跑不起来（缺模拟器、缺 `--online`） | 去修环境或调用 |

两种「失败」不要混：
- **自动模式**（不写 `--stages`）：缺输入的 stage 记 `skipped` + `reason`，缺的 stage 不算失败；
- **显式点名**（写了 `--stages spice`）：点名了就必须真的跑起来，跑不起来 ⇒ exit 2。

## stage 与外部依赖

| stage | 上游脚本 | 额外依赖 | 默认 |
|---|---|---|---|
| `gerbers` | `skills/kicad/scripts/analyze_gerbers.py` | 无（zip 用 `python -m zipfile` 解到临时目录） | 自动 |
| `schematic` | `analyze_schematic.py` | 无 | 自动 |
| `pcb` | `analyze_pcb.py` | 无 | 自动 |
| `cross` | `cross_analysis.py -s … -p …` | 要 schematic + pcb 都完成 | 自动 |
| `emc` | `skills/emc/scripts/analyze_emc.py` | 要 schematic（pcb 可选） | 自动 |
| `thermal` | `analyze_thermal.py` | 要 schematic（pcb 可选） | 自动 |
| `spice` | `skills/spice/scripts/simulate_subcircuits.py --offline` | **模拟器**：`PCB_AUTO_SPICE_BIN` 或 PATH 里的 `ngspice`/`ltspice`/`xyce` | 自动（缺模拟器 ⇒ skipped） |
| `bom` | `skills/bom/scripts/bom_manager.py analyze --json` | 要 `--online`（默认离线不跑） | 仅 `--online` |

硬依赖只有 **Python ≥3.10**（纯标准库，不需要 `pip install`）。版本探测顺序：
`PCB_AUTO_PYTHON_BIN` → `PCB_AUTO_PYTHON` → `python` → `python3`；显式覆盖失败**不回落**
（回落到别的解释器会让「我到底在跑哪个」不可解释）。

**分销商查询不在 `review` 里执行。** `digikey` / `mouser` / `element14` / `lcsc` 的 key
只在 `capability.distributors` 里报「在不在」，因为那些脚本会**联网并往项目里写
`datasheets/`** —— 与 `review` 的 `effect:'read'` 和「同一输入两次输出相同」直接冲突。
要查分销商，直接跑 `skills/<dist>/scripts/sync_datasheets_<dist>.py`，并自己负责写盘。

## 确定性：同一输入两次 stdout 逐字节相同

`review` 的 stdout 是**可哈希**的（`test/review-gate.mjs` 第 ③ 条钉着）。为此：

- 所有中间产物写在 `mkdtemp` 出来的临时目录，跑完删掉；**不往被评审目录写任何东西**
  （上游 analyzer 会在 `--output` 同级写 `capability_mode.json`，所以 `--output` 一律指向临时目录）；
- 上游 JSON 里的 `run_id` / `elapsed_s` / `directory` / `inputs.source_hashes` 的绝对路径 /
  `inputs.upstream_artifacts`（派生 stage 记录的中间产物哈希）都被抹掉或换成相对标签；
- 对象键递归排序；`asOf` 取**输入文件的 mtime**（不是 `now()`），被抹掉的字段名全部列在信封的
  `normalized` 数组里 —— **不许静默丢字段**；
- spawn Python 时强制 `PYTHONDONTWRITEBYTECODE=1`：否则会在 `vendor/kicad-happy/` 下生成
  `__pycache__`（既等于往检出里写文件，也会让 vendor-drift 闸门变红。实测踩过：一次手工探针留了 5 个）。

所以：**同一目录、文件没变 ⇒ 输出不变**。文件改动（哪怕只改一字节）会让 `asOf` 与哈希变 —— 这是期望行为。

## 信封里该读哪些字段

```
op / schemaVersion / target / asOf / status / exitCode
summary   { stagesRequested, stagesRun, stagesSkipped, stagesFailed, findings, errors, warnings, infos }
findings  [{ stage, code, severity(error|warning|info), message }]
stages    { <name>: { status: completed|skipped|failed, exitCode?, findingsCount?, reason?, data? } }
capability{ python, spice, distributors, vendor }
normalized[ 被抹掉/改写的字段路径 ]
artifacts[ 参与评审的产物相对路径 ]
```

- `stages.<name>.data` 保留**上游数据本体**（归一化后）；`findings` 只是从中抽出的可消费摘要。
- `severity` 已归一：上游的 `critical`/`error` → `error`，`warning`/`warn` → `warning`，其余 `info`。
- exit 2 的信封没有 `at`（wall clock），只有 `asOf`（`null` 表示没读到输入）—— 时间字段只有一个含义。

## 边界（**读之前先读这段**）

- **这是静态规则评审，不是电气验证。** 它不仿真、不测量、不保证网表连通性正确，
  也不保证 DRC 干净。`review` 退 0 **不等于**板子能用。
- **不等于 EMC 合格。** `emc` stage 是「按规则的预合规风险评估」，不是测试报告，
  不能当作 CE / FCC 认证依据。
- **不等于已制造。** 本仓库至今没有任何一块板被真正制造过；`review` 的结论是文件级的。
- **不替代 `fabcheck`。** 「能不能下单」的唯一权威仍是 `fabcheck` 的退出码。
- **上游规则是外部代码。** 阈值/规则随上游版本变；改 vendored 字节必须同时更新
  `vendor/kicad-happy/MANIFEST.sha256` 与 `UPSTREAM.json` 的 `treeSha256`，否则 `test/vendor-drift.mjs` 变红。
- `spice` 的结果依赖模拟器版本与模型缓存；`--offline` 保证不联网，但**同一次评审的确定性**
  只对「同一台机器、同一模拟器」成立（模拟器本身不在我们的归一化范围内）。

## 常见失败与处置

| 现象 | 原因 | 处置 |
|---|---|---|
| exit 2 `ENV_MISSING`（Python） | 没有 ≥3.10 的解释器 | 装 Python，或 `PCB_AUTO_PYTHON_BIN=<python.exe>` |
| exit 2 `NO_REVIEWABLE_ARTIFACTS` | 目录里没有 KiCad 源文件也没有 Gerber | 指向真正的产物目录 |
| `spice` 一直 `skipped` | PATH 里没有模拟器 | 装 ngspice 或 `PCB_AUTO_SPICE_BIN`；不装也不影响其它 stage |
| `stages.<x>.status = failed` | 上游脚本退出非 0 / 输出不是 JSON | 看 `stages.<x>.reason`（已截断 stderr 尾部）；这是「没测成」，不是「板子有问题」 |
| 两次输出不同 | 输入文件被改过（`asOf` 会变） | 比对 `asOf` 与 `artifacts`，先确认评审的是同一份输入 |

## 实测（2026-12-07，本机）

- `review examples/d1`：exit 0 / `status: warn` / 1 个 stage 执行（`gerbers`）/ 6 个 skipped /
  1 条 warning（`GR-003` 无钻孔文件，分母 = 该目录 1 个 Gerber 包）。
  两次 stdout 逐字节相同（8611 字节，sha256 `75478196…`）。
- `review examples/d1 --strict`：exit 1（同一份输入，仅判据更严）。
- 一块真实 KiCad 板（79 器件 / 35 BOM 行，`_ref/PCB/steval_fcu001v2`）：5 个 stage 完成
  （schematic/pcb/cross/emc/thermal）、2 个 skipped（无 Gerber、无模拟器）、
  19 error / 31 warning / 161 info ⇒ exit 1；两次输出逐字节相同（1.34 MB）。
- `vendor/kicad-happy/`：256 个文件 / 5,347,383 字节，`treeSha256=63e25d6a…`（分母 = 整棵 skills/ 子树）。
