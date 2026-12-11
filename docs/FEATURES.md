# 功能清单与边界

清单只从 [capabilities.json](../capabilities.json)（四级能力表）、[AGENTS.md](../AGENTS.md)、
[根 README](../README.md) 里摘取，**不新增能力**。状态词与 [STATUS](STATUS.md) 同一套；
每条都给出能自己跑的命令或测试。测试入口见 `package.json` 的 `scripts.test`（[MEASUREMENTS](MEASUREMENTS.md) 记了闸门数）。

## 已实现且 verified

| 功能 | 验证命令 / 测试 | 边界 |
|---|---|---|
| `idea-to-design`：中文想法 → 设计 JSON（确定性） | `node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板" --dry` | 配方匹配；装不上的器件退 1 |
| `fabcheck`：离线 DFM 闸门，退出码即结论 | `node cli/pcb.mjs fabcheck examples/d1`（退 1） | 只判产物可制造性 |
| `census`：全语料普查 + `live`/`snapshot` 分辨 | `node cli/pcb.mjs census --settle 180` | 会重写 `out/_probe/fab-census.json` |
| `doctor`：10 项只读前置检查 | `node cli/pcb.mjs doctor`（退 0） | 提醒项不阻断 |
| CLI 薄壳（零依赖） | `node test/cli-contract.mjs`（25 项） | 只做协议转换，逻辑在 `core/ops.mjs` |
| MCP 服务器（stdio JSON-RPC 2.0，工具与 `OPS` 表同源） | `node test/cli-contract.mjs` 的 MCP 段 | 同上；工具个数不写死，以 `OPS` 表为准 |
| DSH 插件（Cordis bundle） | `node test/plugin-harness.mjs`（10 项） | 运行时动态 import core |
| 独立产物校验器（只读产物重判） | `node scripts/verify-artifacts.js <out-dir> <design.json>` | 判据数随设计变（语料读数 18–19） |
| 三态退出码 0 / 1 / 2，三个入口一致 | `node test/cli-contract.mjs` 的负样本组 | 1 是结论，2 是没能测量 |
| 能力闸门：未验证能力不得进无人值守依赖链 | `node test/capability-gate.mjs` | 只核对 `capabilities.json` 的纪律 |
| fabcheck 判据可被逐一点亮 | `node test/mutants.mjs`（16 / 16 命中） | 覆盖 15 / 72 判据，不代表全判据被测过 |
| 文档闸门：链接 / 引用 / 锚点 | `node test/doc-links.mjs`、`node test/doc-refs.mjs`、`node test/doc-anchors.mjs` | 只锚结构，不判内容对错 |
| EDA 能力：headless 下能取到画布图 | `capabilities.json` 的 `getCurrentRenderedAreaImage_headless`；`scripts/CANVAS-API-RCA.md` 的观测 | 738 次 shot 全 ok；不代表任意时刻 |
| EDA 能力：自动布线是异步作业模型 | `capabilities.json` 的 `startAutoRouting_job_model` | 作业 `completed` 不等于布通 |
| EDA 能力：`saveFileToFileSystem` 要全路径 | `capabilities.json` 的 `saveFileToFileSystem_path_form` | 目录须预先存在，否则静默 false |
| EDA 能力：`modify` 是绝对坐标 / mil / 度 | `capabilities.json` 的 `pcb_primitive_component_modify_abs` | 必须重新 `get` 回读 |
| EDA 能力：制造数据能导出 Board.pdf | `capabilities.json` 的 `pcb_manufacture_get_pdf` | 属 5 个必需产物之一 |

## 已实现但 limited

| 功能 | 边界 | 验证命令 / 证据 |
|---|---|---|
| `build`：整条流水线（布局 → 布线 → DRC → 导出） | 仅 Windows + EDA Pro 4.1.111；2–20 分钟；本版发布把现场构建列为 deferred | 证据在 `out/` 产物与 [STATUS](STATUS.md) 的 `build` 行 |
| `verify`：交付一致性判据 | 需 pwsh 7；会重写 `out/_probe/` 已发布证据，本版未重跑 | `pwsh -NoProfile -File verify-delivery.ps1` |
| `review`：外部规则的静态评审（vendored kicad-happy v3.0.2，只读） | **不是电气验证**（不测短路 / 间距 / 连通性）；不联网；规则本体是上游的，误报漏报归上游；显式点名的 stage 跑不起来 ⇒ 退 2 | `node cli/pcb.mjs review examples/d1`（退 0，1 条 warning `GR-003`）；`node test/review-gate.mjs`；[REVIEW](../.agents/skills/pcb-auto/references/REVIEW.md) |
| `charm`：一张角色图 → 0 器件装饰挂件（离线 Gerber 路线） | 需要 `uv` + 本机第三方 **GPL-3.0** 技能目录（不入库）；**`--push` 灌 EDA 未验证**；离线 Gerber **不替代** EDA 的 DRC / 导出；离线包不含钢网层，集成层补的是**合法空 GTP**（只声明空层，不是伪造铜 / 丝印） | `node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"`（退 0）；随后 `fabcheck` 退 0（0 阻断 / 2 警告）；[CHARM](../.agents/skills/pcb-auto/references/CHARM.md) |
| `place-audit`：布板质量代理量具（只读） | **全是代理指标**：交叉数不是布线成本；MST / 去耦是器件中心→中心；courtyard 用 `SIZES` 碰撞盒近似（下界）；**从不产生 exit 1**；0 交叉要看分母（0/0 不是满分） | `node cli/pcb.mjs place-audit examples/d1`（退 0，退化输入）；`node test/place-audit-gate.mjs`；[PLACEMENT-PRINCIPLES](PLACEMENT-PRINCIPLES.md) |
| `--review` 可选挂载（`fabcheck` / `verify`） | 只附加评审，**不改变原结论与退出码** | `node cli/pcb.mjs fabcheck examples/d1 --review`；`node test/review-gate.mjs` |
| 接入 19 个客户端 | 协议级覆盖，不逐个验证配置键名 | `node install/install.mjs --list`；[SUPPORT](SUPPORT.md) 的验证等级 |
| 无人值守循环 | 本版未跑；连续 3 轮全盘失败会停 | `run-overnight.ps1`；`logs/overnight-summary.json` |
| 并发保护（闸门 + 全局锁 + 杀进程树） | 没有专门测「并发不污染」的闸门 | `core/build-semaphore.mjs`、`core/proc-utils.mjs` |
| `compact-fit` 板框收缩 | 仅首轮通过且填充率 < 0.5 时触发 | `run-all.ps1` 的 compact-fit 分支 |
| 自动清理 `out/` 与 EDA 工程 | 默认预演，`-Apply` 才删；每设计名保留最新一份 | `scripts/cleanup.ps1` |
| EDA 能力：禁元件 / 禁布线 / 禁覆铜区 | `pilot`：唯一一次真实建区那轮本身失败；无「布线绕开 keepout」的观测 | `capabilities.json` 的 `pcb_primitive_region_keepout` |
| 视频 / 演示片重出 | 依赖仓库外或 gitignored 的母版与 ffmpeg | `video/reel/README.md` |

## 未实现（planned）

- `not_implemented` 级能力当前 **0 条**（`capabilities.json` 里没有该 level 的条目）。
- 扩到更多设计类型（按键、稳压器、更多 I2C 器件）：[README](../README.md)「下一步」。
- 排针 / 连接器类器件的谨慎验证（多为社区上传件）：同上。
- **让某块板真的被造出来并做电气验证**：唯一能推翻 [NOTICE](../NOTICE.md) 那句话的方式，至今未做。

### 未验证（not_verified）——没测过，不得当通过

| 假设 | 为什么不能当结论 | 证据 |
|---|---|---|
| 画布在自动布线期间会实时更新 | 实测**否证**：22 对帧差分 0 对超阈值 | `capabilities.json` 的 `canvas_frames_animate_during_routing` |
| `checkDetailed` 的字段是扁平化命名 | 全仓库没有一次调用观测，只有文档转述 | `capabilities.json` 的 `checkDetailed_flattened_fields` |
| `getPrimitiveBoardLine` 的 Promise 会不 settle | 从没 await 过它，自然没有观测 | `capabilities.json` 的 `pcb_primitive_getPrimitiveBoardLine_promise` |
| A2 图幅能被 EDA 接受 | 图幅自动选择会选 A2（58 件级设计），但**没有一次真实 A2 构建验收**；改不成时回退 A2 → A3 → A4 | `scripts/pipeline3.js` 的 `chooseSchematicPaper()` / `paperFallback` 日志；`test/sch-paper-gate.mjs` 只验选择判据，不验 EDA 接受 |

## 明确不做（含理由）

| 不做 | 理由 |
|---|---|
| 不主张 star 数 / 下载量 / 用户评价 | 这些不是本仓库测出来的；[README](../README.md) 已知限制第 6 条、[llms.txt](../llms.txt) 同款声明 |
| 不声称任何板被制造过 | 全部「可打样」都是文件层面判断，见 [NOTICE](../NOTICE.md) |
| `fabcheck` 不查电气间距 / 短路 / 连通性 | 那三件归 EDA DRC 与 `scripts/verify-drc.js`；「能不能下单」是两者的合取，见 [README](../README.md) 已知限制第 7 条 |
| 不把 `review` 的 0 当电气验证、不把 `place-audit` 的读数当布线成本 | 一个是静态规则评审，一个是中心距 / 交叉数的代理指标；两者都不改变 `fabcheck` 的退出码，见 [README](../README.md) 已知限制第 9 条 |
| 不用 `charm` 的离线 Gerber 替代 EDA 的 DRC / 导出 | 离线包能过 `fabcheck`，但 `fabcheck` 只判产物可制造性；上游推荐的主路线是 `--push` 灌进嘉立创 EDA 专业版再 DRC / 导出，本仓库没有把它当默认、也没有验证过完整灌板；且离线包不含钢网层，集成层补的是**合法空 GTP**（只声明空层），见 [CHARM](../.agents/skills/pcb-auto/references/CHARM.md) |
| 不为每个平台各写一份适配 | MCP 与 CLI 是协议，不是平台；只有原生插件格式才写薄壳，见 [SUPPORT](SUPPORT.md) |
| 不支持 KiCad / Altium / Eagle | 只支持嘉立创 EDA 一家；换厂商等于重做 API 逆向 |
| 不放宽证据标准换绿色读数 | 闸门红就是红；「没测」不记成「通过」，见 [AGENTS.md](../AGENTS.md) |
