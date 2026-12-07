# 2026-12-03 · 批处理并发风暴加固（证据存档）

主题：`pcb build` / `pcb census` / `pcbsim build` 在批处理下并发失控、子进程卡住不退、
临时板只增不减。本文件只记录**可重跑**的命令与结果，不是叙述。

## 实测病灶（改前）

| # | 位置 | 事实 |
|---|---|---|
| 1 | `core/ops.mjs` `run()` | `spawn` 的 AbortSignal 只杀直接子进程；`lceda-pro.exe` / python / node 孙进程留下 |
| 2 | `core/ops.mjs` `build()` | 无本地并发限流；N 次调用 = N 个 pwsh 同时等 `.pipeline.lock` |
| 3 | `pcbsim/server.py` `start_build()` | 只有 per-board 锁，47 块板 = 47 个 `python -m pcbsim build` |
| 4 | `pcbsim/server.py` `run_streaming()` | 超时判断挂在「读到一行输出」上；卡住且不输出的进程永不超时；且 `run_build` 没传 timeout |
| 5 | `pcbsim/server.py` `_ingest_worker()` | 批量上传 60 块板 = 60 个 ingest 子进程 |
| 6 | `boards/btmp-*-res` | 不属于内置板/派生板规则，`purge_forks()` 永远清不到；实测 27 个 / 183 MB |

## 改后证据（本机重跑）

```
$ cd pcb-auto && node test/concurrency.mjs
PASS 21/21
  - 真实进程并发峰值 = 3 ≤ 上限 3（8 个并发 build）
  - 超时后孙进程 isAlive=false（taskkill /T 生效）
  - 3 个并发 census 串行化（2712ms > 2400ms）
  - 量具卡住 → exit 2、dirs=0（不读旧报告）、reason 含「杀整棵进程树」

$ node test/plugin-harness.mjs   → PLUGIN=PASS 10 项
$ node test/doc-refs.mjs         → PASS 121 处（16 处内容锚点）
$ node test/doc-anchors.mjs      → PASS 26 符号 / 409 引用
$ node cli/pcb.mjs census --settle 180
  → ok=true exit=0 dirs=156 fabOk=113 blocked=43 parseErrors=0 queueMs=0
```

```
$ cd pcb-sim && python -m pytest tests/test_concurrency.py -q
9 passed
（含：闸门峰值=2、start_build 6 并发峰值≤2、run_streaming 超时杀孙进程、
  purge_temp_boards 的 dry-run/年龄窗口/在飞跳过/只匹配 ^btmp-[0-9a-f]{6}-res$）
```

## 配置项（新增）

| 变量 | 默认 | 作用 |
|---|---|---|
| `PCB_AUTO_MAX_BUILDS` | 3 | 本进程同时存活的 build 子进程上限 |
| `PCB_AUTO_MAX_CENSUS` | 1 | 同时进行的 census 上限 |
| `PCB_PYTHON_TIMEOUT_SEC` | 300 | run-all 内两处 python 调用超时 |
| `PCBSIM_MAX_BUILDS` | 3 | pcbsim server 全局构建并发 |
| `PCBSIM_MAX_INGEST` | 3 | pcbsim server 全局解析并发 |
| `PCBSIM_BUILD_TIMEOUT` | 900 | 单次 pcbsim build 硬超时（秒） |
| `PCBSIM_BTMP_MAX_AGE_H` | 24 | 启动时只清这么旧的临时板 |
| `PCBSIM_PURGE_BTMP` | 1 | 设为 0 关闭启动清理 |

## 附带修掉的守卫缺陷

`~/.dsh/pcb-build-guard.ps1` 的 `$alive` 以 `UInt32` 进程 id 建键，却用 `[int]` 查：
PowerShell Hashtable 的 `UInt32` 键对 `Int32` 查询返回 False（实测），于是**父进程活着的
构建也被判成孤儿**，10 分钟后被杀（日志里 `orphan ... parent=6452`，而 6452 是活着的 server）。
已改为 `$alive[[int]$p.ProcessId]`；备份 `pcb-build-guard.ps1.bak-20261203-114329`。

## 已知未修（与本次改动无关，改前即红）

- `test/syntax-gate.mjs`：`video/film-v2/edit/assemble.py`（未跟踪文件，mtime 12-01）语法错。
- `test/dev-path-scan.mjs` / smoke 第 8 组：986 处功能级开发者路径，分布在 79 个**未跟踪/历史**
  文件（本次改动的 6 个文件均不在其中，已逐文件核对）。
- `designs/fixes/battery.md` 里对 `idea2design.js` 的 L202 历史引用（WARN，不拦提交），
  该文件在 11-29 已被他人改动。
  **（2026-12-06 已重锚）** 按内容改为 L57–L85（`addCharger` 当前位置）、L58（TP4056 实测引脚注释）、
  L68（`I=1200/R_PROG`）。此处不再写成 `:行号` 形式，避免被 doc-refs 当成活引用重复解析。

## 部署注意

`pcbsim.server`（原 PID 6452，端口 8951）跑的是旧代码。**已于 2026-12-03 12:04 重启**：

```
F:\ANACONDA\1\python.exe -m pcbsim.server --port 8951   # 新 PID 41616，GET / = 200
```

重启后观测到外部批处理继续上传 `btmp-*` 板：新 server 下同时只有 2 个 build 子进程
（旧代码同一时刻是 27~47 个）。旧 server 遗留的 3 个构建（输入目录已被删）在父进程死亡后
被 `PcbBuildGuard` 按「父进程已死且 >10 分钟」清掉（12:04 杀 1、12:06 杀 2）。

**注意**：重启会让当时在飞的 server 任务从内存注册表消失；若另一端有批处理，它会重试，
重试出来的构建走新闸门（≤3）。
