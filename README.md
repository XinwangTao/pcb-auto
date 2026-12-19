# pcb-auto · 想法 → PCB 全自动流水线

> **一句中文想法 → 可打样 PCB**（Gerber / BOM / PnP / DRC），零人工干预。
>
> ```powershell
> pwsh -NoProfile -File .\run-all.ps1 -Idea "做一个 SHT30 温湿度传感器，带 LED 指示和排针引出"
> ```
>
> 唯一的下单权威是 `fabcheck` 的退出码：`0` 可下单 / `1` 有阻断 / `2` 没能测。
>
> 上面这条要 Windows + 嘉立创 EDA Pro 4.1.111；只想先判断「这台机器能不能用」，从下面「三十秒判断」和 `doctor` 开始。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-stdio%20server-blueviolet.svg)](mcp/server.mjs)
[![Platform](https://img.shields.io/badge/platform-any%20OS%20%7C%20build%3A%20Windows-lightgrey.svg)](docs/SUPPORT.md)
[![smoke](https://github.com/XinwangTao/pcb-auto/actions/workflows/smoke.yml/badge.svg)](https://github.com/XinwangTao/pcb-auto/actions/workflows/smoke.yml)
[![gates](https://github.com/XinwangTao/pcb-auto/actions/workflows/gates.yml/badge.svg)](https://github.com/XinwangTao/pcb-auto/actions/workflows/gates.yml)
[![release](https://img.shields.io/github/v/release/XinwangTao/pcb-auto?label=release)](https://github.com/XinwangTao/pcb-auto/releases/latest)

**中文** | [English](README.en.md) | [演示视频（16.8s）](docs/media/reel-9x16.mp4)

## 三十秒判断

- ✅ **你能用它**：把一句中文想法编译成设计 JSON（同一句想法 → 字节相同）；离线判断一块板能不能下单；复算全语料打样率；对产物跑一遍外部规则的静态评审、量几个布板质量的代理指标；把一张角色图变成一块装饰性 PCB 挂件。`idea-to-design` / `fabcheck` / `review` / `place-audit` 只要 Node ≥ 18.17（`review` 另需 Python ≥ 3.10），macOS / Linux / CI 都能跑；`census` 另需 Python 3；`charm`（图 → 挂件）另需 `uv` 与一份装在本机的第三方技能目录（GPL-3.0，不入库），**不需要 EDA** —— 只有 `--push` 才需要嘉立创 EDA 专业版客户端。
- ⚠️ **它现在做不到**：在没有 Windows + 嘉立创 EDA Pro 4.1.111 的机器上从零画出一块板；支持嘉立创 EDA 以外的 EDA（只支持这一家）；自己证明电气正确性（那归 EDA DRC 与独立复核，`review` 只是静态规则评审、不是电气验证，`place-audit` 只是代理指标、不是布线成本）。
- 🚫 **它明确不主张**：没有任何一块板被真正制造过或焊出来验证过；不主张 star 数、下载量或用户评价。逐能力状态见 [docs/STATUS.md](docs/STATUS.md)，边界见 [docs/FEATURES.md](docs/FEATURES.md)。

## ▶ 演示视频：ESP32-S3 无线麦克风板

<a href="docs/media/reel-9x16.mp4"><img src="docs/media/poster-9x16.png" width="360" alt="ESP32-S3 无线麦克风板 · 16.8 s 发布片"></a>

**16.8 s / 1080×1920 / 504 帧 / 3.8 MB** —— [`docs/media/reel-9x16.mp4`](docs/media/reel-9x16.mp4)。仓库里只放这一支成片；16:9、1:1、4:5 与 78.4 s 总片都能用同一条命令重出、不入库（见 [video/reel/README.md](video/reel/README.md)）。

> **不是动画示意**：每一帧都是嘉立创 EDA 画布上**真实生成的几何** —— 流水线在 9 个里程碑调用 EDA 自己的 `getCurrentRenderedAreaImage()` 取回画面（原理图连线 → 导入 PCB → 自动布局 → 覆铜 → 自动布线 → 收尾），11 段全部落在 [`video/public/v7/real/`](video/public/v7/real/) 且 `manifest.json` 可逐段回溯到 `out/frames/` 原图。
> **也不是桌面录屏**：这是 EDA 自己渲染的画布帧；真正的 gdigrab 桌面录像另有 6 段在 [`video/public/real/`](video/public/real/)。这两者我先前混说过一次，逐条对照见 [video/README.md](video/README.md)。

## 怎么试：第一条先跑 `doctor`

```bash
node cli/pcb.mjs doctor                   # 只读自检：0 就绪 / 1 有阻塞项 / 2 没能测（换机器先跑它）
node cli/pcb.mjs list                     # 全部操作的自描述表（参数 / 退出码 / access 元数据）
node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板，I2C 经排针引出" --dry
node cli/pcb.mjs fabcheck examples/d1     # 退出码就是答案（样例板故意退 1：gerber.copper.thin 27 < 40 图元）
node cli/pcb.mjs census --settle 180      # 全语料打样率，~20 s
node cli/pcb.mjs build designs/d1-sht30.json   # 仅 Windows + EDA Pro 4.1.111，2–20 分钟
```

`doctor` 只读、不写盘，回答「这台机器现在能不能跑」；`build` 在缺 EDA 的机器上退 **2**（没能运行），不是 `1`（跑完了但没全绿）。按操作分的运行时依赖见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §8，安装步骤与四个只有装完才知道的坑见同页 §13.11。

## 接入任何 Agent（不必为每个平台写适配）

| 接入方式 | 入口 | 一条可复制的验证命令 |
|---|---|---|
| **CLI**（零依赖） | [`cli/pcb.mjs`](cli/pcb.mjs) | `node cli/pcb.mjs list` → **0** |
| **MCP 服务器**（stdio JSON-RPC，零依赖） | [`mcp/server.mjs`](mcp/server.mjs)、[`.mcp.json`](.mcp.json) | `node test/cli-contract.mjs` → **0** |
| **DSH 插件**（Cordis bundle） | [`plugin/`](plugin/) | `node test/plugin-harness.mjs` → **0** |
| **Claude Code 插件 + Skill 包** | [`.claude-plugin/`](.claude-plugin/)、[`.agents/skills/pcb-auto/SKILL.md`](.agents/skills/pcb-auto/SKILL.md) | `claude plugin validate .claude-plugin/marketplace.json` → **0** |

全部操作只在 [core/ops.mjs](core/ops.mjs) 的 `OPS` 表里实现，`list` / `describe` / MCP `tools/list` 都从它生成 —— 不存在「文档说 A、插件做 B」。19 个客户端的配置片段用 `node install/install.mjs --list` 打印（默认不写盘）；完整矩阵与验证等级见 [docs/AGENT-ENTRY.md](docs/AGENT-ENTRY.md) 与 [docs/SUPPORT.md](docs/SUPPORT.md)。

**「支持任何平台」说的是接入协议，不是运行依赖。** MCP 与 CLI 是协议不是平台，任何 MCP 2025-06-18 客户端今天就能用；但真正画板仍要 Windows + EDA。

## 独立校验：不信任流水线自述

**`DRC 通过` ≠ 板子是对的。** [`scripts/verify-artifacts.js`](scripts/verify-artifacts.js) 只读 `out/<run>/` 下的产物文件与设计意图交叉核对，并在自愈循环里参与判定：

| 校验项 | 判据 |
|---|---|
| 器件完整性 | 每个 `(des, lcsc)` 在 `Netlist.json` 里，型号一致；无多余器件 |
| 网络连通性 | 设计每条 `(des, pin, net)` 与 `pinInfoMap[*].net` 逐条对上 |
| BOM | **按物料合并**：`Quantity` 求和 == 器件数、位号集合一一对应 |
| PnP | 条数 == 器件数；坐标跨度在板框内；无器件完全重合 |
| **Gerber 铜含量** | 解析 GTL/GBL 的 `D01/D03` 图元与铜区数 —— **< 20 个图元判为零铜** |
| Gerber 层 | 8 个必需层 + ≥2 个钻孔文件 |
| 板框 | GKO 有绘制指令（闭合） |

实测这条校验抓到一个**流水线自己看不见的严重缺陷**：板框 200×200 时流水线报 `ok=True / DRC=0`，放大到 2194×1675 后**底层铜只有 9 个图元（近乎零铜）** —— 若只信自述，这个空板会被当成功交付。现在它会触发自愈重试，放大到 3291×2512 后通过。

## 两个新能力（v1.4.0）：静态评审与布板代理量具

**`review` —— 外部规则的静态评审，只读。** 用 vendored 的 [kicad-happy](vendor/kicad-happy/UPSTREAM.json) v3.0.2（MIT，上游原样入库；`test/vendor-drift.mjs` 钉住逐字节一致性）对目录里的 Gerber / 原理图 / 布局跑规则检查。它回答的是「这批产物在**那套静态规则**下看到了什么」。

```bash
node cli/pcb.mjs review examples/d1              # 退 0：1 条 warning（gerber 集合里没有钻孔文件）
node cli/pcb.mjs fabcheck examples/d1 --review   # 只附加一份评审，fabcheck 的结论与退出码不变
```

**边界**：这是**静态规则评审，不是电气验证** —— 它不测短路 / 间距 / 连通性（那归 EDA DRC 与 [`scripts/verify-drc.js`](scripts/verify-drc.js)），不主张「能下单」，更不主张「已制造」。`review` 退 0 不能把 `fabcheck` 的 1 改成 0，反之亦然。规则本体是上游的，误报与漏报归上游。使用说明与退出码三态见 [`.agents/skills/pcb-auto/references/REVIEW.md`](.agents/skills/pcb-auto/references/REVIEW.md)。

**`place-audit` —— 布板质量的代理量具，只读、不判定好坏。** 从 `PnP.csv` 的器件中心、`Gerber.zip` 的板框、网表和 `SIZES` 表算出：ratsnest MST 长度、交叉数（同时给随机打乱器件的基线当分母）、去耦距离、courtyard 填充率。

```bash
node cli/pcb.mjs place-audit examples/d1         # 退化输入：1 器件 / 全电源网 ⇒ 0 交叉是 0/0，不是「完美布局」
```

**边界**：**全是代理指标**。交叉数只说明「这张图有多缠」，**不是布线成本**（四层板上一次交叉常换一个过孔，而不是绕线）；MST 与去耦距离都用**器件中心**，不是引脚到引脚；courtyard 面积用 `SIZES` 碰撞盒近似，未命中的器件单独计分母（是下界不是全长）。它**从不产生 exit 1**：量到了 → 0，缺输入 / 缺依赖 → 2。多大的交叉算要紧，要拿它自己的打乱基线当分母看。Note 74 的 11 条原则逐条怎么落地、哪些**没测**，见 [docs/PLACEMENT-PRINCIPLES.md](docs/PLACEMENT-PRINCIPLES.md)。

> **想自己跑校验/闸门，请用 `git clone`，不要用 Release 的 `.tgz`。**
> 发布包走白名单（`tools/pack-release.mjs`），**故意不含 `test/`** —— 它只装「跑得起来所需」的
> 运行时文件。所以 `.tgz` 里 `npm test`（整套闸门，条数以 `node scripts/run-gates.mjs --list` 为准）、`npm run release-check`、
> `npm run mutants` 等脚本都会 `MODULE_NOT_FOUND`（清单见包内 `INSTALL-NOTE.md`），**这不是装坏了**。
> 打包件适合「只想调 CLI / MCP / 插件」的场景；要复算、要验闸门、要看证据一致性，
> 都得从仓库克隆：
>
> ```bash
> git clone https://github.com/XinwangTao/pcb-auto.git && cd pcb-auto
> npm install && npm test        # 整套闸门（条数会变，用 --list 查当前值）
> ```

## 第三个入口：一张图 → PCB 挂件（v1.6.0 · `charm`）

**一句话定位**：前两个入口吃的是「一句想法」和「一份设计 JSON」，`charm` 吃的是**一张角色图** —— 它把图变成一块 0 器件的装饰性 PCB 挂件（铜 / 阻焊 / 丝印都是画出来的），产物仍然交给同一个 `fabcheck` 判「能不能下单」。

```bash
node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"   # 需要 Node + uv；不需要 EDA
node cli/pcb.mjs charm art.png --width 55 --dry-run          # 只打印计划：零写盘、零子进程
```

退出码与 `build` 同构 —— **导出失败算结论，跑不起来算没量成**：`0` 产物齐全（要求 `fabcheck` 时它判可下单）/ `1` 结论为否（`design` / `export` / `gerber` 任一阶段非 0，或 `fabcheck` 有阻断；**同一次里两者都有时报 1**）/ `2` 没能跑成（缺 `uv`、技能目录找不到、图片不存在、补包 / 改名没做成、`fabcheck` 没给出可解析结论、超时或取消、`--push` 失败）。

产物目录（默认 `out/charm-<slug>-<YYYYMMDD-HHmmss>/`）：

| 文件 | 是什么 |
|---|---|
| `preprocessed.png` | preprocess 的输出（`--preprocess` 默认开时才写）：去投影 / 水印 + 紧裁后的图，design 用的就是它 |
| `design.json` | 挂件几何（曲线 / 区域 / 配色） |
| `preview_front.png`、`preview_back.png`、`preview_real.png` | 正面 / 背面 / 拟真预览 |
| `report.txt` | 上游技能的量：成品尺寸、面积、曲线条数 |
| `eda_payload.json` | 灌进 EDA 用的 payload（只有 `--push` 会用到） |
| `Gerber.zip` | 离线 Gerber 包（8 层 + 钻孔，见下面第 1、2 条适配） |
| `board-manifest.json` | 板类声明：`boardClass: decorative` + 缺了哪些产物、为什么 |
| `charm.json` | 回执：参数、每个阶段的命令与退出码、`compat`、`fabcheck` 结论、`push` 结果 |

**拟真表面处理预览（`--finish`）**：同一种阻焊色在沉金 / 喷锡 / OSP 裸铜 / 沉银 / 沉锡下的实物观感不同，`charm` 默认用拟真渲染器重画三张预览（`--finish enig|hasl|osp|silver|tin`；`--finish flat` 回退上游平涂），`--mask-color "#2C4E8A"` 可只覆盖渲染用阻焊色。它不改几何与 Gerber，只多写一份 `finish.json` 并把回执带进 `charm.json` 的 `finish`；原理、工艺注册表、上游映射与复跑验证见 [docs/finish-rendering.md](docs/finish-rendering.md)。
**混合工艺（仅示意）**：`--finish-scheme mixed`（或 `auto`）让同一块板的开窗金属按 `core/render/finish_zones.py` v2.2 的通用策略自动分区上不同工艺（主轮廓/贴白油细线→沉金，宽金属区/挂环/贴深色阻焊的线→喷锡，贴浅色阻焊的线→OSP；角色是视觉启发式，不是 DFM 识别），并多出 `preview_zones.png` / `zones.json`（schema 2）；`--zones-file` 可显式覆盖（默认 design.json 原始坐标，先到优先）。按嘉立创公开说明，标准打样按整单选一种表面处理、整板统一（官方帮助：金手指仅在选 ENIG 时镀金、选 HASL 则覆锡；官方问答回复做不了局部喷锡+金手指镀金），所以只要最终分配了多种金属工艺：三张预览加说明条、回执标 `feasibility: not_fabricable_jlc_standard`、`manufacturerCapability: unverified`。`--finish-policy jlc-standard` 是本项目的单一表面处理约束检查（配混合/分区退 2），**通过它不等于工厂确认可下单**。查证与证据边界见 [docs/research/jlc-finish-mixing.md](docs/research/jlc-finish-mixing.md)，回执口径见 [docs/finish-rendering.md](docs/finish-rendering.md) §11。

**三处集成适配（是诚实边界，不是魔法）**：

1. 上游的离线包叫 `charm-Gerber.zip`，而 `fabcheck` 只认 `Gerber.zip` —— 集成层复制改名，原件保留。
2. 上游的 0 器件板**不产钢网层**，而 `fabcheck` 的 8 层要求里有 `GTP` —— 集成层补一个**只含文件头的合法空 GTP**（0 图元），并把这件事写进 `board-manifest.json` 的 `rationale` 与 `charm.json` 的 `compat.addedLayers`。它**不是**伪造铜 / 丝印，只声明「这一层确实为空」。
3. 设计前默认先跑上游 `preprocess.py` 去投影 / 水印并紧裁主体（产物 `preprocessed.png`，`--preprocess=false` 关闭）—— 实测同批三次运行（as-of **2026-12-12T09:47:52 / 09:47:57 / 09:48:11 +08:00**，输入同一张 500×500 卡通图，分母 = 该次产物的整板面积）：默认加 `--tab-xy "32.9,7"` → **55.90 × 60.68 mm**、挂孔 **(32.90, 7.00) mm**（顶部居中）、金区 **20.4 mm² = 1.09 %**（1870 mm²）；再加 `--line-mode boundary --gold-dense 0.75 --no-skin-silk` → 同尺寸 / 同挂孔、金区 **90.6 mm² = 4.85 %**（1870 mm²）；不给 `--tab-xy`（auto）→ **55.90 × 58.45 mm**、挂孔 **(14.68, 50.15) mm**（左下）并在信封 `warnings` 里给 `charm.tab.not_top`。

**两条边界**：

- **路线**：`--gerber`（默认）是**离线备选** —— 出得了能被 `fabcheck` 检查的 Gerber，但不替代 EDA 的 DRC 与导出。上游自述推荐的主路线是把 payload 灌进**嘉立创 EDA 专业版客户端（V4.1.70+，`--push`）**，再在 EDA 里做 DRC 与导出。本仓库**没有**把 `--push` 设成默认路径，也**没有**在本机验证过完整的 EDA 灌板 —— 不要把它读成「已在 EDA 里验证」。
- **许可**：上游技能是第三方 **GPL-3.0**（Gitee `xuelianer1218/anime-pcb-charm`，作者挽洲），**不入库**，装在本机 `vendor/anime-pcb-charm/`（已进 `.gitignore`）或 `~/.dsh/skills/anime-pcb-charm/`；`--install` 可自动 clone。集成层 `core/charm.mjs` 是 MIT，只以子进程方式调用它。

**环境与技能目录**：需要 `uv`（Python 3.9+；`numpy` / `shapely` / `Pillow` / `opencv-python-headless` / `scikit-image` 由 `uv sync` 装）。技能目录发现顺序：`--charm-dir` > `PCB_CHARM_DIR` > `vendor/anime-pcb-charm` > `~/.dsh/skills/anime-pcb-charm`。完整参数表、产物表与故障处置见 [`.agents/skills/pcb-auto/references/CHARM.md`](.agents/skills/pcb-auto/references/CHARM.md)。

**实测**（as-of **2026-12-11T22:19:33+08:00**，输入 `test/fixtures/charm-face.png`（900×900 PNG 平涂卡通夹具），命令 `node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"`）：成品 **55.90 × 92.95 mm**；板 3923 mm²，沉金 19.2 mm²（= 19.2 ÷ 3923 = **0.49 %**），白油 618 mm²，有铜 3157 mm²；线稿 1263 条曲线 / 5518 控制点；随后 `node cli/pcb.mjs fabcheck <该产物目录>` → 退出 **0**（0 阻断 / 2 警告，分母 = 该目录这一批产物）。

## 电气合理性检查（17 项校验的第 15–17 项）

**产物齐全 + DRC 全 0，仍然可能是块废板。** 判据只读 `Netlist.json`（**既不看设计文件也不看流水线自述**）：必须有地网络且连接点 ≥2、电源网络连接点 ≥2、每个信号网络连接点 ≥2（1 个 = 半截网络）、多脚 IC 接了电源却完全没有地 → 疑似封装映射错误。

| 设计 | 抓到的真实缺陷 | DRC 报了吗 |
|---|---|---|
| d2 / d3 | SHT30 的 **SDA/SCL 引脚完全没接**，上拉电阻连到悬空网络名 | 否 |
| d6 | RP2040 的 **QSPI 六线全悬空**（无 Flash 无法启动）、RUN 无上拉 | 否 |

关键点：前面 14 项是「设计说的 vs 产物做的」一致性核对，两者一致就 PASS —— 但**设计本身可能是错的**，所以必须再加一层与设计无关的自洽性检查。

## 数字：只在 [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md) 维护

Headline（as-of **2026-12-13T10:09:17+08:00**，`census --settle 180`，`source=live`，跑的是本版提交里的 `scripts/fabcheck.js` sha12 `D872461238A4`）：**280 个产物目录 → 198 个可下单（70.7 %）、82 个有阻断（29.3 %）**，0 个解析失败。复算：`node cli/pcb.mjs census --settle 180`。

一个数字要成立必须同时给三样：**分母、settle 窗口、as-of**——同一个 `out/` 在 settle 0 / 180 / 实时扫描下会给出三个**都成立**的目录数。**能不能下单只认 `fabcheck` 退出码，不是 `_run.json.ok`**：后者只回答「流水线自己跑完了没有」，两者是不同问题。

## 已知限制

1. **没有任何一块板被真正制造过。** 所有「可打样」都是文件层面的判断，不是「焊出来能用」。
2. **`build` 仅 Windows**，且依赖嘉立创 EDA Pro **4.1.111**。其余操作跨平台，但它们只覆盖「设计 / 检查 / 统计」，画不出一块新板。
3. **仅嘉立创 EDA 一家厂商**（不是 KiCad / Altium / Eagle）。
4. **自动布线不够可靠**：重试阶梯（换更大的板框）**经常让结果更差** —— 有设计从 1 个 DRC 组变成 2 组、SMD 违规从 1 涨到 46。逐板读数与分母见 [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md)。
5. **文档里有 13 个已确认的错误**，没有偷偷改掉，逐条公开在 `交付-README.md` 的「已知限制」里并写了理由。
6. 本仓库**不主张**任何 star 数、下载量或用户评价。
7. **电气判据不在 `fabcheck` 里。** —— 这是一条**口径**，不是遗憾：电气间距 / 短路 / 网表连通性归 EDA 自己的 DRC 与独立复核 [`scripts/verify-drc.js`](scripts/verify-drc.js)（后者在全新 headless 会话里重建覆铜后重查）；产物可制造性（层 / 孔 / 栏栅 / 比例 / 板框 / 坐标合法性）归 `fabcheck`；**能不能下单 = 两者的合取**。`fabcheck` 的输出永远带一条 `scope.electrical` 明说它不查那三件 —— **所以它的 `PASS` 不能被读成「没有短路」**。反过来，若流水线自述的 DRC 还有叶子，它现在会直接阻断（`drc.leaves.open`，单向：只用「有」否决，绝不用「没有」背书）。
8. **布局器的尺寸表是「碰撞盒」而不是焊盘跨距**：[`scripts/relayout.mjs`](scripts/relayout.mjs) 的 `SIZES` 必须 ≥ 成品实测铜范围（还要盖住本体），这条不变量由闸门钉着。
9. **`review` 是静态规则评审，不是电气验证；`place-audit` 是代理指标，不是布线成本。** 两者都不产生「可以下单」的结论，也都不改变 `fabcheck` 的退出码。规则本体是上游 kicad-happy 的，量具不判定好坏。
10. **`charm` 的 EDA 灌板路线（`--push`）未验证。** 默认的离线 `--gerber` 只出可被 `fabcheck` 检查的 Gerber，**不替代** EDA 的 DRC 与导出；离线包不含钢网层，集成层补的是**合法空 GTP**（只声明这一层为空，不是伪造铜 / 丝印）。

## 并发保护：进程内闸门 + 全局锁 + 杀整棵进程树

所有 `run-all.ps1` 共用同一个 EDA headless session，**并发跑会互相污染**（实测并行跑 d2/d6 报「失败」，串行则全过）。三层保护缺一不可：

1. **进程内闸门**（[`core/build-semaphore.mjs`](core/build-semaphore.mjs)）：`build` 在 **spawn 之前**排队，同时存活的构建子进程默认 ≤ 3（`PCB_AUTO_MAX_BUILDS`），`census` 默认 ≤ 1（`PCB_AUTO_MAX_CENSUS`）；返回里的 `queueMs` 说明等了多久。
2. **全局锁**：`.pipeline.lock` 原子互斥（`FileMode::CreateNew`），抢不到每 10 s 重试，超过 90 分钟或持有进程已退出的锁会被清理，`finally` 保证释放。
3. **超时杀整棵进程树**（[`core/proc-utils.mjs`](core/proc-utils.mjs)）：Windows `taskkill /T /F`、POSIX `kill(-pgid)`。只杀直接子进程会留下 `lceda-pro` / python / node 孙进程，它们仍握着 EDA session 与内存。

> 不要以为「有锁所以可以随便并行」：锁只让**已经拉起的进程**排队，几十个 pwsh 同时挂着等锁会先把内存吃满。真正要限的是「已拉起多少」，闸门管的就是这个。超时 / 取消的退出码是 **2（没能测完）**，不是 1（结论为否）。

## 文档怎么走

- 先看 [docs/README.md](docs/README.md) 的两张表：按任务阅读、信息只有一个维护位置。
- **数字看** [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md)（唯一权威，带分母 / settle / as-of）；**状态看** [docs/STATUS.md](docs/STATUS.md)（五态词表，`not-run` 不是通过）；**契约看** [docs/cli/README.md](docs/cli/README.md)（参数 / 退出码 / 示例）。
- 架构与运行细节：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；凭什么更好 / 哪里不如别人：[docs/WHY.md](docs/WHY.md)；LCEDA CLI 怎么被逆向成可被程序驱动：[docs/REVERSE-NOTES.md](docs/REVERSE-NOTES.md)；离线 API 参考已入库：[api/](api/)（584 个类型 / 108 个可调用类 / 793 个方法）。

## v1.4.0 里有什么

- **`review`**：对产物 / 工程目录跑 vendored 的 kicad-happy v3.0.2（MIT）静态规则评审；只读、逐字节确定性（同一输入两次 stdout 相同，由 `test/review-gate.mjs` 钉住）。
- **`place-audit`**：布板质量代理量具（MST 长度 / 交叉数 + 随机打乱基线 / 去耦距离 / 填充率）。量具不判定好坏，只给能被人复算的读数。
- **`--review` 可选挂载**：`fabcheck` / `verify` 可附加一份评审，**不改变它们原有的结论与退出码**。
- **原理图排版 A3/A2 图幅自动选择**：按实测指标在 A4 / A3 / A2 里选一档（判据是 `chooseSchematicPaper()`，与 4 道原理图闸门同源）；**A2 是否被 EDA 接受尚未验证**，改不成时按 A2 → A3 → A4 回退并写日志。
- **6 道原理图 / relayout 闸门**改成「量出货代码**选中的那一档图幅**」，不再把 A4 写死。
- **闸门全套**由 `scripts/run-gates.mjs` 全跑 + 汇总（条数不写进文档：它会变，用 `--list` 查）（不再用 `&&` 短路，任一道红不会吞掉后面的）。

细节见 [CHANGELOG.md](CHANGELOG.md)、[docs/releases/README.md](docs/releases/README.md)。本版**仍不含**现场 EDA 构建验收（deferred）。

## 下一步

1. 扩到更多设计类型（按键、稳压器、更多引脚 I2C 器件）；连接器 / 排针多为社区上传件，下单前须人工复核。
2. **让某块板真的被造出来并做电气验证** —— 这是唯一能推翻「没有任何一块被制造过」的方式；在那之前所有「可打样」都是文件层面的判断。
3. 补齐本版 deferred 的现场构建验收（见 [docs/releases/](docs/releases/README.md)）。

## 仓库体积（克隆下来发现很大就看这里）

`docs/media/` 只保留一支成片 + 一张海报（成片 3.79 MB + 海报 0.26 MB，合计约 4.1 MB，最大单文件 3.98 MB）；其他画幅与 78.4 s 总片可由同一条命令重出、不入库。HEAD 里最大文件 3.98 MB，远低于 GitHub 100 MB 硬限，**不需要 Git LFS**。

克隆下来的 `.git` 偏大，是因为历史提交里还有已移除的 37.8 MB 投放副本。要让 `.git` 变小只能重写历史 + 强推（破坏性，默认不做）；`git gc --prune=now` 只整理对象库、不改历史内容。

## 许可证与免责

MIT，见 [LICENSE](LICENSE)。许可证**覆盖范围**和「没有一块板被制造过」的免责声明在 [NOTICE.md](NOTICE.md) —— 那句话**故意不放进** `LICENSE`：往 MIT 原文后追加散文会让 GitHub 的许可证识别器报 `NOASSERTION`。**不提供任何担保；不经独立复核不要下单。**
