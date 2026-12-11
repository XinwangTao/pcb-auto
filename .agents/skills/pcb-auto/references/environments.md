# 环境（本机实测 / 换机部署）

> 只写可复算的事实。所有路径都用「从哪来」描述，**不要**把某台机器的绝对路径抄进仓库 ——
> `test/dev-path-scan.mjs` 会把它判成功能级缺陷。

## 依赖按操作分，不按包分

| 操作 | Node 下限 | 还要什么 | 哪能跑 |
|---|---|---|---|
| `idea-to-design` | ≥ 18.17 | 无（只用 Node 内置模块） | 任何系统 |
| `charm` | ≥ 18.17 | `uv`（Python 3.9+，依赖由 `uv sync` 装）+ 本机第三方技能目录（GPL-3.0，**不入库**） | 任何系统（`--push` 另需嘉立创 EDA Pro V4.1.70+） |
| `fabcheck` | ≥ 18.17 | 无（只用 Node 内置模块） | 任何系统 |
| `census` | ≥ 18.17 | Python 3 | 任何系统 |
| `verify` | ≥ 18.17 | `pwsh` 7 + Python 3（全判据含普查时） | 任何装了 `pwsh` 的系统 |
| `build` | ≥ 18.17 | `pwsh` 7 + 嘉立创 EDA Pro **4.1.111** | **仅 Windows**（驱动 `lceda-pro.exe`） |

- **18.17 不是随手写的最小值**：`core/ops.mjs` 的 `run()` 用 `AbortSignal.any`（Node 18.17 / 20.3 才有）；
  18.0–18.16 会在第一次跑子进程时抛 `TypeError`。
- `charm` 有两个「不在包管理器里」的依赖：`uv`（缺它退 2 `ENV_MISSING`）与第三方 **GPL-3.0** 技能目录
  （发现顺序 `--charm-dir` > `PCB_CHARM_DIR` > `vendor/anime-pcb-charm` > `~/.dsh/skills/anime-pcb-charm`；
  `--install` 可 clone）。它**不需要** EDA，除非加 `--push`。
- `package.json` **故意不写** `"os"` 字段：写 `["win32"]` 会让 Linux/macOS 用户连 `fabcheck` 都装不上。
- 本机实测（2026-12-05，`node -v` / `python --version` / `pwsh -v` / `git --version` 复算）：
  Node v24.19.0、Python 3.11.7、PowerShell 7.7.0、git 2.55.0.windows.2。这些会变，别当常量引用。

## 解释器定位顺序

环境变量 → 常见安装位置 → 通配路径 → PATH 上的命令。全都不中就直接停下，并打印试过的每一条
（`scripts/tool-paths.ps1`）。**不要写死作者机器路径**：写一条具体路径等于给读者一条可以照抄的错误答案。

| 环境变量 | 作用 |
|---|---|
| `PCB_AUTO_ROOT` | 覆盖仓库根（默认 `core/` 的上一级） |
| `PCB_AUTO_NODE` | 指定 Node 可执行文件（默认是跑 `core/ops.mjs` 的那个） |
| `PCB_AUTO_PWSH` | 指定 `pwsh`（`build` / `verify` 用） |
| `PCB_AUTO_PYTHON` | 指定 Python（`census` 用） |
| `PCB_CHARM_DIR` | 指定 `charm` 的第三方技能目录（优先于 `vendor/anime-pcb-charm` 与 `~/.dsh/skills/anime-pcb-charm`） |
| `PCB_AUTO_LCEDA` | 指向 **`lceda-pro.exe` 这个可执行文件**，不是安装目录（备用名 `LCEDA_PRO_EXE`，前者优先） |
| `PCB_AUTO_GIT` | 指定 `git`（`test/_git.mjs` 用它把「缺 git」归到退出码 2） |

Python 的解析顺序里，紧挨着环境变量的第二档是 DSH 自带运行时 —— 本机 PATH 上的 python 与它可能是两个不同解释器，
顺序一变量具输出会悄悄变，而两者都能跑、没人会注意到。

## `doctor`：换机第一件事

```bash
npm install                 # 不装 → 契约闸门 scripts/staticcheck.js 会「静默跳过」
node cli/pcb.mjs doctor     # 只读自检（JSON）；人读加 --human
```

`doctor` 是 `OPS` 表里的正式操作之一（MCP / 插件侧是 `pcb_doctor`）。
`npm run doctor` 仍指向独立的 `scripts/preflight.mjs`，是另一条入口；下面说的都是 `pcb doctor`。

它检查 10 项并区分「阻塞」与「提醒」：Node ≥ 18.17、`acorn` + `eslint-scope`、`pwsh` 7、`git`、
嘉立创 EDA 4.1.111、WMIC、控制台编码、仓库位置、`.pipeline.lock`、Python。
退出码：**0 就绪 / 1 有阻塞项（看 `blockerCount`）/ 2 自检本身没跑成**。
CI 上的应然状态是「只因没有 EDA 一条阻塞」。

实测（2026-12-05，本机）：

- `node cli/pcb.mjs doctor` → 退出 **0**，`7 项通过 / 3 个提醒 / 0 个阻塞项`
  （三条提醒：没有 WMIC、控制台编码 gb2312、`.pipeline.lock` 存在；提醒不阻塞）。
- 把 `PCB_AUTO_LCEDA` 指向不存在的路径 → 退出 **1**，**恰好 1 个阻塞**：
  「EDA 不可用 ⇒ `pcb build` 无法运行（其余操作不受影响）」。
- JSON 里数个数用 `okCount` / `warnCount` / `blockerCount`；`blockers` / `warns` 是拼好的字符串，别再 split。

## 四个只有装完才知道的坑（来自在新机器上的实测）

1. **只 `git clone` 不 `npm install`** → `staticcheck` 报「解析器不可用，本关跳过」，
   契约闸门**静默关闭**而没有一处会红。
2. **仓库装在该机写不进去的分区** → 六个导出全 `ok:false` 却各自带着真实 size，跑满 336 秒、
   产物目录只剩几个文件。EDA 的可写白名单不写在任何文档里、各机器不同：先试用户 `Documents` 下。
3. **该机没有 WMIC** → `open --headless true` 报 `SPAWN_OWNER_FAILED`。先手动起一次客户端等它就绪，
   再开 headless，把 `sessionId` 写进 `.session`。
4. **中文版 Windows 的控制台编码** → 子进程中文 JSON 解析失败，被报成「`fabcheck` 输出不是 JSON」。
   触发条件不是「中文版」本身，而是进程没有附加控制台或输出被重定向时落到 ANSI 代码页。
   `run-all.ps1` 已自动切 UTF-8；自己 spawn 时也要显式设。

## 跑之前 / 改之前

- 有人在跑就先别插队：`Get-Content .pipeline.lock`（仓库根，字段 `pid=` / `start=` / `design=`）。
  **绝对不要用 `os.kill(pid, 0)` 探测存活** —— Windows 的 CPython 里那是 `TerminateProcess(handle, 0)`，
  会把持有锁的进程真的杀掉。只比时间戳。
- 只杀自己拉起的进程树；`Windows taskkill /T /F`、POSIX `kill(-pgid)`，只杀直接子进程会留下孙进程。
- 验收 = 自己重跑：`complete` / 别人的 `STATUS={"status":"ok"}` 都只是自述。

## 五分钟自检（照 `docs/REPRODUCE.md` §7）

| 步骤 | 命令 | 期望 |
|---|---|---|
| 0 | `node cli/pcb.mjs doctor` | 退出 **0** 就绪（1 = 有阻塞项，2 = 自检没跑成） |
| 1 | `node -v` | ≥ 18.17 |
| 2 | `node cli/pcb.mjs list` | 退出 0，列出操作表（op 集合会变，不要记个数） |
| 3 | `node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板" --dry` | 退出 0，打印器件 / 连接 / 网络数 |
| 4 | `node cli/pcb.mjs fabcheck examples/d1` | 退出 **1**（样例板有 1 条已知误判阻断，这是对的） |
| 5 | `Get-Content .pipeline.lock` | 没有文件 = 没人占着 EDA |
