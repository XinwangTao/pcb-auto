# DEMO-REFS · 演示升级的参考取舍（17 个参考 → 本仓库落地）

写作时刻 **2026-11-30T11:01+08:00**（本机，单次会话）。适用对象：`pcb-auto` 的演示链路
（`video/` 的 Remotion 工程与发布片、`video/out/mic-board-3d/` 的 3D 重建、以及同级的
`../video-matrix-pipeline/`）。

这份文件只回答三件事：**「廉价感」具体来自本仓库哪几行代码、17 个参考里哪些机制能修、哪些明确不引入及为什么。**
不要把它当综述读——它是一份取舍记录。

## 事实来源与口径

| 类别 | 来源 | 标注方式 |
|---|---|---|
| a 本仓库实测 | 本地代码行号、产物文件、本轮跑过的命令 | 直接给数字 + 时刻 + 分母 |
| b 本地只读副本 | `../_ref/silkreel`、`../_ref/PCB`（实地读代码/文档） | 给文件与行号 |
| c 公开仓库 | `raw.githubusercontent.com` 取的 README / LICENSE，2026-11-30T10:5x–11:0x +08:00 取用 | 标「据其 README，未在本地复现」 |

**与任务书的两个出入（已核，按实测写，不按口述写）：**

1. `video-matrix-pipeline` 不在本仓库里。`pcb-auto/video-matrix-pipeline` 不存在；它在工作区根、
   与 `pcb-auto` 同级，本文一律写 `../video-matrix-pipeline/`。
2. 「immorcoding/PCB 的 `G04` 分段结构」在本机副本里**查不到**：对 `../_ref/PCB` 的根 `*.md`、
   `../_ref/PCB/docs` 下的 md、`../_ref/PCB/Tools/KiCadDesignTools/` 下的一层与二层 py，搜 `G04`，**命中 0 处**。
   `G04 <Section> Start/End` 是**嘉立创 EDA 的 Gerber 导出结构**（`video/reel/README.md` 记的也是这个来源），
   不是 PCB 仓库提供的机制。§3.2 按实测改写。

---

## 1. 一句话结论

**廉价感不来自画质，来自「一镜到底 + 单主体 + 四角仪表盘 + 收尾数据卡」这四件本仓库代码里能指认的事：**

| 症状 | 本仓库里指认得到的位置 | 实测 |
|---|---|---|
| **单一推镜**：全片没有剪点、没有景别 | `video/reel/src/BoardReel.jsx` L86–92 | 384 帧里只有三个连续量：`camScale` 1→1.035（3.5%）、`camRot` −0.55°→+0.6°、`camY` −4→+10 px |
| **单主体**：画面里永远是「整块板 + 页边」 | `video/reel/src/lib/layout.js` L17–78 | 板框按固定 `boardH` 摆死（9x16 = 1140 px、16x9 = 880 px），全片主体不变；没有近景/低机位/局部 |
| **四角 HUD 堆数字** | `video/reel/src/BoardReel.jsx` 的 `Hud`，L164–242 | 四角共 **18 个数字读数**（帧号/总帧、FPS、层数、网络序号/总数、网络长度/段数/焊盘、板宽/板高、走线总长/过孔/归属率、DRC/网络数/器件数），外加 1 个网络名与 1 条进度条 |
| **数据卡式收尾** | 同文件 `Poster`，L245–325 | 海报帧 = 4 行堆叠文本：板名 + `L LAYERS · N NETS · N PARTS` + `AI-generated · DRC · %` + 长度/过孔/布线比/尺寸 |
| **闸门只管数据，不管画面** | `video/reel/check-reel.mjs` | 本轮实跑 12 项全过、退 0；但 12 项里**画面质量断言 0 项**（8 条数据不变量 + 3 条出片下限 + 1 条确定性） |

**能修掉它的 7 个机制**（全部只借方法，不复制代码，详见 §3）：

- **M1 分镜语法**（来自 silk-reel）：镜头表按拍数排，禁止「连续 2 秒同主体同视角」，收尾必须是低机位压主芯片。
- **M2 换主体节拍**（silk-reel）：只有指定的一拍允许看到整块板，其余每拍必须换主体/换景别。
- **M3 收尾单行 lockup**（silk-reel）：最后一帧只留板名 heavy caps + revision，删掉 18 个读数。
- **M4 数值预筛再谈审美**（silk-reel 的 review gate）：先把「裁切 / 死气 / 手机尺寸可读 / 循环缝」量成断言，审美由人签收。
- **M5 数据回放**（immorcoding/PCB）：操作存 JSON、确定性重放，渲染器不许自己发明时刻；本仓库已有 `geometryHash` 这条腿。
- **M6 分层出图当素材**（immorcoding/PCB）：headless 分层 PNG 是素材，不是录屏的替代品。
- **M7 闸门分层**（Hallmark / unslop）：Floor 硬拦（不可判定就不许过）、Refine 可覆盖但要记账、审美留给人。

---

## 2. 适用性矩阵（17 个参考）

「本轮用不用」只有四种取值：**用（方法）** / **已在用** / **部分用（只取可判定部分）** / **不引入**。
「不引入」也必须给理由：依赖重 / 数据不匹配 / 维护成本 / 许可证冲突。

| # | 参考 | 它最强的机制（一句话；未核验已标） | 本轮用不用 | 落到本仓库哪里 / 为什么不用 | 许可证 |
|---|---|---|---|---|---|
| 1 | **silk-reel**（`../_ref/silkreel`，本地副本） | 360 帧/24 拍网格的镜头表 + 可失败的 `grammar.test.ts`（禁俯视、禁整板出现在指定拍之外、收尾必须是压主芯片的低机位） | **用（方法）** | §3.1：镜头表与断言翻成 `check-reel.mjs` 的下一批断言；不引它的 WebGL 渲染管线 | Apache-2.0（`LICENSE` 首行已核） |
| 2 | **immorcoding/PCB**（`../_ref/PCB`，本地副本） | 把自动布线结果抽成 JSON 再确定性重放（`../_ref/PCB/Tools/KiCadDesignTools/third_party/auto_tracks.py`）+ uuid5 让同一构建得到逐字节相同的板文件（`../_ref/PCB/Tools/KiCadDesignTools/core/uuids.py`） | **用（方法）** | §3.2：`geometryHash` 已有；补「渲染器不得自算时刻」这条契约，以及把分层出图当素材 | **CC BY-NC-SA 4.0**（`LICENSE` 首行已核）——代码不能搬，方法可借 |
| 3 | **Remotion** | React 组件 + `calculateMetadata` 让片长由数据决定 | **已在用** | `video/reel/src/Root.jsx`：4 个 composition 的 `durationInFrames` 从 `props.data.timeline.totalFrames` 来；`video/package.json` 依赖 `remotion@^4.0.409`（本地实测 4.0.409） | **Remotion License（source-available，非 OSI）**：个人/≤3 人公司/非营利免费（含商用）；不得转售其衍生品。见 §6 |
| 4 | **Three.js** | 参数化相机 + 确定性重渲同一帧 | **部分用（已接入，未扩展）** | `video/out/mic-board-3d/scene.html` 已在用（离线 `three@0.169.0`，MIT）；但对外只暴露 `window.__renderView(name,w,h)` 三个固定机位，**没有参数化相机**。环绕帧序列见 §3.4 与 §5 | MIT（`esp32s3-mic-sim/vendor/three/package` 实测 `version=0.169.0`、`license=MIT`） |
| 5 | **HyperFrames** | HTML/CSS/JS + seekable animation → 确定性 MP4，无 React、无打包步骤 | **不引入（登记为同类替代）** | 已有 Remotion 链路（4 个 composition + 4 条 npm script + 闸门），再引一套 HTML→MP4 会多一条打包/依赖面；据其 README 两者都是 headless Chrome + ffmpeg，收益不覆盖迁移成本 | Apache-2.0（据其 README） |
| 6 | **Hallmark** | Floor / Reflex / Finish 三档闸门 + `sloplint --render` 在 8 个宽度上跑浏览器检查 + 新上下文复审 | **部分用（只取 Floor 里可判定的项）** | §3.5：只取可量化的（裁切、间距、对比度、字号层级、禁用项），主题皮肤不取 | MIT（据其 README） |
| 7 | **unslop** | 先列 slop 清单 → 定方向 → 按 spacing/color/icons/copy/type/layout/details/visuals/motion 逐 pass 改 | **部分用（只用清单）** | 同上：清单当检查项，不当自动化审美；`unslop` 自己也没有可执行闸门（据其 README，靠 agent 逐 pass 改） | CC BY 4.0（据其 README） |
| 8 | **mg-styles-15** | 15 种 MG 风格各一支 10 秒片，附完整提示词 + 源码；每片是 `window.renderAt(t)` 的网页，headless Chrome 抓帧 + ffmpeg 合 | **不引入（只读提示词当参考）** | 它产出的是代码动画，与本仓库 Remotion 重复；15 支片要 15 套渲染路径，维护成本不对等。其 `renderAt(t)` 思路与本仓库「帧由数据决定」同构，不需要引入 | MIT（据其 README） |
| 9 | **Lottie** | AE → JSON 的轻量动画，运行时代价低 | **不引入** | 需要 AE 工具链产 JSON（本仓库没有 AE，也不允许联网装 Studio 侧工具）；纯代码动画用 Remotion 已能做，多一条 JSON 动画运行时是净负担 | lottie-android **Apache-2.0**（已取 LICENSE 核实）；**lottie-web 的 LICENSE 未核验**（`main`/`master` 的 `LICENSE`、`LICENSE.md` 均 404） |
| 10 | **anidoodle** | 32 种手绘风格 = 32 个「一笔怎么落」的配方；一个纯函数画一帧，因此静帧/循环/影片同源 | **仅方法论** | 借「同一函数画帧 + 每风格一张配方」的写法，不引引擎（据其 README：1410 帧/47 s 示例片、4 个后端 playwright/html-player/remotion/hyperframes，未在本地复现） | Apache-2.0（据其 README） |
| 11 | **papercraft** | 立体纸艺风格 + 量测/评审回路（`capture.py` 出帧并报告最慢件、闭合干涉、页面错误） | **仅方法论** | 借「渲染脚本顺带出自检报告」的做法；风格与本仓库（PCB 工业感）不匹配，不引入 three.js 纸艺库 | MIT（据其 README） |
| 12 | **Excalidraw** | 白板随手画分镜/草图，JSON 即画布 | **不引入（只用作人力草稿）** | 分镜草稿不该进产物链路；本仓库的分镜现在是代码里的镜头表（`video/reel/src/`），草稿阶段人用 Excalidraw 画即可，不产生依赖 | MIT（LICENSE 已取，2020 Excalidraw） |
| 13 | **Open Design** | 本地 AI 设计工作台：`DESIGN.md` 当品牌契约 + 151 套设计系统 + 插件 | **不引入** | 它面向「网页/PPT/图」产物，本仓库产物是 mp4 + Gerber；据其 README 本体是 Next.js daemon + Electron，依赖面远大于收益 | Apache-2.0（据其 README） |
| 14 | **ComfyUI** | 节点式生成工作流（图/视频） | **不引入** | 需要 GPU + 模型权重；本机 3D 链路是 Playwright/SwiftShader 纯软件渲染（`video/out/mic-board-3d/REPORT.md` §7）。且本仓库演示不许生成式改动板面（数字必须能对回产物） | **GPL-3.0**（LICENSE 已取）——与本仓库分发方式冲突风险高 |
| 15 | **MCP for Blender** | Agent 通过 MCP 直接操控 Blender 建模，12 个工具，含多角度 `look` 自检 | **不引入** | 3D 已有链路：嘉立创 EDA 导出的 `Board.obj`（57,413 面）+ 离线 three.js，不需要 Blender；它还需要装 Blender + `uv`，且 `execute_blender_code` 可执行任意 Python | **GPL-3.0-or-later**（2.4.0 起；≤2.3.4 为 MIT，已取 LICENSE 与 README 核实） |
| 16 | **rembg** | 一键抠图（去背景） | **不引入** | 本仓库没有照片素材：板面图来自 `Board.pdf` 光栅 + OBJ 材质，抠图无处可用；「板 vs 背景」的分割已由几何分类解决 | MIT（`LICENSE.txt` 已取） |
| 17 | **Real-ESRGAN** | 超分/画质修复（照片、视频放大） | **暂不引入** | 现有源图已是 2560×1440 渲染（`video/out/mic-board-3d/render-*.png`）与矢量 Gerber，超分放大只会把「渲染干净的板」放大成「带伪影的板」；将来若有低清旧素材再议 | BSD-3-Clause（LICENSE 已取） |

---

## 3. 逐条展开（用到的写清「借的是方法不是代码」）

### 3.1 silk-reel：镜头表 + 可失败的语法断言（借方法，不引渲染管线）

它的 `README.md` 自述：kiCad 板进、约 12 秒片出，**360 帧 / 24 拍网格**，四种 look（trace / montage / glyph / plot），
四画幅；**据其 README，未在本地复现任何一支成片**（本地副本无 `node_modules`、本轮不安装）。

真正值得借的不是它的 WebGL，而是 **`../_ref/silkreel/agent-notes/trace.md` 里那些「能被测试判死」的规则**。
下面这条映射表就是本轮要的东西：**左边是它的规则原文要点，右边是能直接写进本仓库 `check-reel.mjs`（或下一支片的闸门）的断言。**

| silk-reel `trace.md` 的规则（行号） | 翻成本仓库断言（可执行） | 本仓库的输入数据 |
|---|---|---|
| L7：`grammar.test.ts` 判死「从上方俯视」的片、「除 coat 拍与那一个俯视拍之外露出整块板」的片、「结尾不是压主芯片的低机位」的片 | `A1`：镜头表里每一拍的 `tiltDeg ≥ 60`（竖画幅 ≥ 54）；`A2`：整板可见只允许出现在镜头表里标记 `whole:true` 的拍；`A3`：最后一拍 `subject === 'hero'` 且 `tiltDeg ≥ 76`、`heroWidthRatio ∈ [0.9, 1.1]` | 需要新增「镜头表」产物（见 §4.2）；不是从现有 JSON 能推出 |
| L7：**任何约 2 秒以上的段落不得以相近视角重复同一主体**（业主 11-15 原话「中间和结尾有点重复」） | `A4`：把时间轴按 30 fps 切成每 60 帧窗口，相邻窗口的 `(subject, tiltBand, lensBand)` 三元组不得相同 | 同上 |
| L16：每个非结尾镜头 `withhold`——板框溢出画面 15%；从 skyline 起 `keepHero`——主芯片盒子落在 95% 画面内；低机位要抬到镜头清过所有器件 | `A5`：逐帧算板框投影与画面框的交叠比，`overflow ∈ [0.14, 0.16]`（`withhold` 段）；`A6`：主芯片投影框 `≤ 0.95` 画幅 | 需要每帧的相机矩阵 + 板框/主芯片（`video/reel` 的 `layers.jsx` 已有几何，相机是 CSS 变换，可解析） |
| L15：最后一帧停 1.5–2.2 s；「没有一帧是暗的」——亮铜占画面宽 ≥ 40%（coat→power 窗口外），板占画面格 ≥ 20%（窗口内） | `A7`：`poster` 段时长 `(totalFrames - poster.fromFrame)/fps ∈ [1.5, 2.2] s`；`A8`：按段断言亮像素占比下限（需要像素度量，不是几何量） | `A7` 现在就能测：`timeline.segments` 里 `poster: 354–384`，即 30 帧 = **1.0 s** → **本仓库当前不满足它自己的目标（1.0 s < 1.5 s）** |
| L19：收尾只用板名 heavy caps（SilkGrotesk 900）+ revision 小字（weight 600 caps），**别的什么都不留** | `A9`：`poster` 段渲染出的文本节点数 == 2（板名 + revision），且没有其他 `<div>` 数字行 | 直接可查：`BoardReel.jsx` 的 `Poster` 现在输出 4 行 → **不满足** |
| `AGENTS.md`「The review gate: tests prove structure, not beauty」：先过**前置筛选**（无裁切、无死气、循环缝干净、手机尺寸可读），再谈审美；审美 10 条每项 1–5 分，全 ≥4 才算过，最后仍由人签收 | `A10`：闸门分两段——`structural`（几何/像素可判）与 `taste`（人评分，机器只记账）；`structural` 红则不许进 `taste` | 这是**闸门结构**，本轮只登记，不实现（§4.2） |

**借的方法**：镜头表 + 断言清单 + 「结构可判、审美人签」的分层。
**不借的**：WebGL2/DOF/bloom 渲染管线（本仓库的片是数据驱动的 2D Remotion + 独立 3D 帧序列，引 GPU 管线会让复现性从「读 JSON」退化成「看显卡驱动」）；四种 look（维护面 ×4，单一叙事够用）；音频评分（本仓库这一支片不出声）。

### 3.2 immorcoding/PCB：数据回放 + 分层出图（借方法，接口不能搬）

先纠正一处：任务书说的「G04 分段结构」**不在**这个仓库里（`G04` 命中 0 处，见开头「出入 2」）。
它真正能借的是这三条，都在代码里读得到：

1. **操作存 JSON 再确定性重放**。`../_ref/PCB/Tools/KiCadDesignTools/third_party/auto_tracks.py`（35 行）把自动布线器的铜
   （未被锁的 track/via）抽成 JSON（`{"k":"seg"|"via", "net", "a"/"b"/"at", "w", "layer"}`），
   供 `route.py` 重放；`--merge` 只替换重跑的网络。它把「录一次操作」变成「存一份数据」。
   **本仓库对应物**：`video/public/reel/*.json`（`pcb-auto.board-reel/1`）+ 提取器 `video/reel/extract-board.mjs`；
   区别是它重放**设计操作**，我们重放**渲染时间轴**。
2. **同一构建 → 逐字节相同的产物**。`../_ref/PCB/Tools/KiCadDesignTools/core/uuids.py` 用 `uuid5(NS, key)` 给写板时新增的每个对象发确定性 uuid
   （键 = 种类 + 名称/位号/网络 + 圆整坐标），所以「重建一次，板文件逐字节相同」。
   **本仓库对应物**：`check-reel.mjs` 的 `I7-determinism`（两次提取比对）与 `geometryHash`。
3. **headless 分层出图当素材**。`../_ref/PCB/Tools/KiCadDesignTools/views/` 有 8 个模块（`copper_view` / `layer_view` /
   `pcb_view` / `finish_view` / `place_view` / `sketch_view` / `publish.py` 34,650 B 等），
   `publish` 出「每层铜 + 外层叠丝印 + 特写 + 叠层」的发布图。
   **本仓库对应物**：`video/out/mic-board-3d/` 的三张 2560×1440 渲染，以及 EDA 自渲染的画布帧
   （EDA 自渲染的画布帧在 `out/frames/` 下，按「批次 / 尝试 / 序号-tag」三层目录存放；`video/README.md` 记的就是这条替代录屏的路径）。

**为什么接口不能搬**：它是 KiCad 10 + `pcbnew` Python API（用它自带的 `python.exe` 跑，见其 README）；
本仓库的 EDA 是嘉立创 EDA Pro 4.1.111（headless CLI 驱动），板文件格式、对象模型、导出管线全不同。
它的工具是「生成/检查板文件」，我们需要的是「把已生成的板讲成一段片」——**同一层思路，不同层的接口**。
许可证上还有一层硬约束：它整体是 **CC BY-NC-SA 4.0（非商业 + 相同方式共享）**，代码一行都不能搬进本仓库。

### 3.3 Remotion（已在用）/ HyperFrames（同类替代，不引入）

- **Remotion 已在用且是主路径**：`video/reel/src/Root.jsx` 注册 4 个 composition（`PcbReel-9x16/16x9/1x1/4x5`），
  `durationInFrames` 由 `calculateMetadata` 从 `props.data.timeline.totalFrames` 取（**渲染器不自己算片长**），
  数据只走 `--props` 注入，不用 `fetch`/`staticFile`/`delayRender`（`Root.jsx` 顶部注释记了并发渲染挂死的坑）。
  依赖实测：`video/node_modules/remotion` = **4.0.409**。
- **HyperFrames 只登记，不引入**：据其 README，它把 HTML + CSS + seekable 动画渲染成确定性 MP4，
  与 Remotion 同为 headless Chrome + ffmpeg。不引的理由不是它差，是**本仓库已经有 Remotion 链路、4 条 npm script、
  以及一条「数据 → 时间轴 → 渲染器」的契约**；再引一套意味着两套打包/预览/渲染路径与两套调试心智，
  而本轮要修的「廉价感」是镜头语法问题，不是渲染器能力问题。
  另注：它的 `/remotion-to-hyperframes` 技能说明存在**互转**路径——将来真要换，迁移是有路可走的，现在不必预付成本。

### 3.4 Three.js：从「静态三张图」到「环绕帧序列」

**现状（实测）**：`video/out/mic-board-3d/scene.html` 用离线 `three@0.169.0`（MIT），
`shot.py` 的 `ALL_VIEWS = [("render-hero","hero"), ("render-low","low"), ("render-closeup","closeup")]`
只渲三个**固定命名机位**；`scene.html` 对外只暴露 `__sceneReady` / `__renderView(name,w,h)` / `__sceneInfo` /
`__lastRenderDone` —— **没有参数化相机**，因此现在只能出静帧，做节奏只能靠硬切。
它已经很贵的地方值得保留：Playwright + SwiftShader 纯软件 WebGL2、ACES、PCFSoft、离线资产
（据 `REPORT.md` 自述：2560×1440、三张分别 17.9 / 13.5 / 24.4 s、整条流水线 153.2 s、OBJ 57,413 面；**本轮未复跑**）。

**本轮要扩的两件事（判定标准）**：
1. **相机参数化**：暴露一个「设相机 → 渲一帧 → 报 done」的接口（方位角/仰角/距离/fov），
   同一参数两次渲染必须得到同一张图（sha256 相同）。
2. **环绕帧序列**：按帧号算方位角（不是随机、不是自转动画），输出 `frames/f0000.png…` + `manifest.json`（每帧 sha256）。

**写作时刻的实际状态（诚实）**：2026-11-30T11:06 的盘上状态是——`video/turntable/` 已有
`scene-orbit.html`、`render-orbit.py`、`stats.json`，以及 `video/turntable/out/` 下三组 `_probe*` 小样目录
（每组含 manifest + 帧 + `preview.mp4` + 确定性复渲的两帧；最大一组 6 帧、540×675），
但**没有正式 60 帧产物、没有 README、没有 `check-turntable` 闸门**。
所以本节是**目标与判据**，不是已完成的事实；落地证据要等它有了正式产物与闸门之后回来补（§4.2）。

### 3.5 Hallmark / unslop：借闸门与清单，不借皮肤

两者的共同点不是审美，而是**把「像 AI 生成的」拆成可判定的条目**：

- Hallmark（MIT，据其 README）：三档——**Floor**（永不放过：对比度、focus、reduced-motion、编造事实、手机布局崩）、
  **Reflex**（模型默认会犯的，可有理由地覆盖但要上记录）、**Finish**（工艺细节，从不拦发布）；
  外加 `sloplint --render` 在**8 个宽度**上跑浏览器检查，最后交给**新上下文**复审。
- unslop（CC BY 4.0，据其 README）：先**列出 slop 在哪**（紫色渐变、发光、emoji 标签、喊话文案、不均间距），
  再定方向，再按 spacing → color → icons → copy → type → layout → details → visuals → motion 逐 pass 改。

**本轮只取「可判定的部分」**，并且写死边界：

| 取 | 怎么判（本仓库判据） |
|---|---|
| 裁切 | 任何文本节点投影越出安全区 → 红。竖屏安全区见 `video/CAMERA-RECIPE.md` §3.3（画框区间 560+780，字幕带 `top:1356`）与 `../video-matrix-pipeline/profiles/pcb-auto/profile.json` 的 `subtitle.top=1356` |
| 间距/页边 | HUD 块必须落在板外侧页边内（`layout.js` 已按画幅给了 `hud.*.w`），任何块与板框重叠 → 红 |
| 对比度 | 文本与底色的对比度下限（WCAG AA 4.5:1）逐文本节点算；`theme.js` 的 `dim/faint/dimmer` 三档要逐个过 |
| 字号层级 | 同一屏字号档 ≤ 4 档（`theme.js` + `layout.js` 的 `poster.titleSize/nameSize/footSize/smallSize` 已 4 档，别再添第 5 档） |
| 禁用项 | 禁止渐变堆叠、禁止 emoji 作标签、禁止「一句话换行成 4 行数字卡」（后者正是当前 `Poster` 的形状） |
| **不取** | 主题/皮肤（50 套主题与本仓库的工业深色底无关）；自动审美评分（模型不打审美分；**审美最终由人签收**） |

**为什么不确定「审美自动化」**：Hallmark 自己的 Floor 也只到「可判定的硬拦」，其余靠 fresh-context reviewer 与人工；
unslop 也明确「先给方向、让人早介入」。本仓库照抄这个分工，不发明自动审美分。

### 3.6 mg-styles-15 / Lottie：登记为不引入（说清代价）

- **mg-styles-15**（MIT，据其 README）：15 支 10 秒片、每支附完整提示词与源码；技术路线是「每片一个
  `window.renderAt(t)` 的网页 → headless Chrome 抓帧 → ffmpeg 合」，3D 那支走 Blender。
  它的价值是把「一种风格怎么落地」写成配方（与我们「借方法」的取向一致），**但产物是代码动画、渲染路径是自建 harness**，
  与本仓库 Remotion 链路重复；引入等于多一套打包与预览工具。**结论：只读提示词，不引依赖。**
- **Lottie**：需要 AE 产出 JSON（本仓库没有 AE，也不该为做片引入 Adobe 工具链）；
  运行时多一条 JSON 动画依赖。**结论：不引入。** 许可证只核到一半：`lottie-android` 的 LICENSE 是 Apache-2.0，
  **`lottie-web` 的 LICENSE 文件未取到（404）→ 标未核验**；反正不引入，不阻塞。

### 3.7 其余八个：逐个给判断

| 参考 | 判断 | 一句话理由 |
|---|---|---|
| rembg | **不引入** | 没有照片素材可抠；板面/背景的分割已由几何（Gerber 段 + OBJ 材质）解决，抠图是引入一个模型换零收益 |
| Real-ESRGAN | **暂不引入** | 源已是 2560×1440 渲染与矢量 Gerber；超分只会给干净渲染加伪影。留作「将来有低清旧素材」的备选 |
| ComfyUI | **不引入** | 需 GPU + 权重（本机是 SwiftShader 软渲染，见 §3.4）；且生成式改板面会让片里的数字对不回产物，违反本仓库事实纪律 |
| MCP for Blender | **不引入** | 3D 已有 OBJ → three.js 链路；再装 Blender + uv，且 `execute_blender_code` 等于给 agent 任意 Python 执行权（其 README 自己标了该风险） |
| Open Design | **不引入** | 产物面向网页/PPT/图，本仓库产物是 mp4 + 制造文件；本体是 Next.js daemon + Electron，依赖面不对等 |
| Excalidraw | **不引入（只当人力草稿）** | 分镜草稿不进产物链路；进链路会多一份需要同步的画布 JSON |
| papercraft | **仅方法论** | 借「渲染脚本自带量测/评审报告」的做法（它的 `capture.py` 报告慢件、卡片干涉、页面错误）；纸艺风格与 PCB 工业感不匹配 |
| anidoodle | **仅方法论** | 借「一个纯函数画一帧 + 一风格一张配方」；不引引擎（它自己的 README 写 4 个后端、示例片 1410 帧/47 s，本轮未复现） |

---

## 4. 本轮真正落地的机制清单

**先划清口径**：本节 4.1 只列**写作时刻在盘上、能跑命令复算**的东西（这些是本轮之前就存在的资产，
本轮不改它们一字节）；4.2 列**本轮由参考项目驱动、但写这份文件时仍未落地**的机制。
不写「将」，也不把并行切片的半成品算成落地。

### 4.1 已落地（7 条，每条给验证命令与实测值）

测于 **2026-11-30T10:53–11:01 +08:00**，全部在本机、只读。

| # | 机制 | 验证方式（可复跑） | 实测值 |
|---|---|---|---|
| L1 | **数据契约 + 确定性几何哈希**：`pcb-auto.board-reel/1`，`geometryHash` 可复算 | `node video/reel/check-reel.mjs` | 退 0；`I7-determinism` 跑 **2 次**提取，`geometryHash = 390886a8454e74f6`，`shippedMatchesFresh: true` |
| L2 | **12 项数据闸门**（8 不变量 + 3 出片下限 + 1 确定性），失败带 id/期望/实际 | 同上，看 `checked` 数组 | `checked` 12 项全列；`failed: []`；测值：归属率 **100%**（分母 538 条走线）、`routedNetCount 27 / netCount 66`、`traces 186` |
| L3 | **四画幅成片**：同一份数据出 4 个比例，画幅只在版式层变 | `ffprobe -v error -show_entries stream=width,height,r_frame_rate,nb_frames,duration -of csv=p=0 video/reel/out/PcbReel-9x16.mp4`（16x9 同理） | 9x16 = 1080×1920 / 30fps / **384 帧** / 12.800 s；16x9 = 1920×1080 / 384 帧 / 12.800 s；4 个 mp4 在 `video/reel/out/`，2.97–4.66 MB（mtime 10:37–10:53） |
| L4 | **时间轴由提取器算、渲染器照做**（384 帧 9 段） | `node -e` 读 `video/public/reel/esp32s3-wireless-mic-v5.json` 的 `timeline` | `totalFrames 384`、`fps 30`、9 段：`outline 0–24 / copper 24–42 / nets 42–258 / flip 258–288 / pour 288–306 / silk 306–324 / parts 324–342 / power 342–354 / poster 354–384`；`board.generatedAt = 2026-11-30T02:49:20.463Z` |
| L5 | **片长由 props 决定**（`Root.jsx` 的 `calculateMetadata`），渲染器不自算 | 读 `video/reel/src/Root.jsx` | 4 个 composition 共用 `durationFrom(props)`，缺数据回退 384 |
| L6 | **3D 装配态重建**（离线 three.js + SwiftShader，三固定机位） | 文件存在性 + `REPORT.md` | `scene.html` / `shot.py` / `render-hero.png` / `render-low.png` / `render-closeup.png` 存在；`shot.py` 的 `ALL_VIEWS` 3 个机位；`REPORT.md` 自述 2560×1440、OBJ 57,413 面、整链 153.2 s（**未复跑**） |
| L7 | **另一条流水线：三层契约 + 4 道闸门 + 矩阵分发**（`../video-matrix-pipeline/`，私有） | 读 `../video-matrix-pipeline/profiles/pcb-auto/out/gates.json` | `evidenceFormat: gates-evidence/2`、`generatedAt 2026-11-27T13:20:07+08:00`；`video-spec: passed`、`voice-sub-sync: passed`（`max(dur/avail)=0.627 ≤ 1.0`）；成片 14,589,621 B、sha256 已记 |

### 4.2 本轮未落地（明确写「未落地」，不回填成「已做」）

| 机制 | 状态（写作时刻） | 缺什么才算落地 |
|---|---|---|
| M1 分镜语法断言（§3.1 的 `A1–A3`） | **未落地**：`check-reel.mjs` 现有 12 项里画面/镜头断言 0 项 | 先有「镜头表」产物（每拍的 subject/tilt/lens），再有断言 |
| M2 换主体节拍（`A4`） | **未落地** | 同上的镜头表 |
| M3 收尾单行 lockup（`A9`） | **未落地**：`BoardReel.jsx` 的 `Poster` 仍是 4 行 | 改 `Poster` 并加「文本节点数 == 2」断言 |
| M4 画面预筛（`A5–A8`：裁切/死气/可读/循环缝） | **未落地**：现有闸门只有数据不变量 | 像素度量（亮像素占比、文本投影越界）进闸门 |
| M5 数据回放契约（渲染器不得自算时刻） | **部分**：`Root.jsx` 已做到「片长来自 props」，但没有断言阻止渲染器自己发明时刻 | 加一条「渲染器只读 `timeline`」的静态检查 |
| M6 分层出图当素材 | **部分**：3D 三张静帧 + EDA 画布帧已有，但没有「逐层/逐阶段批量出图 + 清单」 | 批量出图脚本 + manifest（每张 sha256） |
| 3D 环绕镜头帧序列（§3.4） | **未落地（停在 probe 小样）**：11:06 盘上有 `video/turntable/scene-orbit.html`、`video/turntable/render-orbit.py`、`video/turntable/stats.json`，另有 `video/turntable/out/` 下三组 `_probe*` 小样（6 帧 / 540×675 级）；**没有正式帧序列、没有 `check-turntable` 闸门、没有 README** | 正式帧序列（60 帧 1080×1350）+ `manifest.json`（每帧 sha256）+ 闸门 |
| 回放片（Agent 操作回放） | **未落地**：11:06 盘上有 `video/replay/build-replay.mjs` 与 `video/replay/src/`（共 13 个文件，含 `AgentReplay.jsx` 与 5 个场景）；**没有数据 JSON、没有闸门、没有 README、没有成片** | 数据 JSON（`pcb-auto.agent-replay/1`）+ `check-replay` 闸门 + 可渲染的 composition |

> 这两项（turntable / replay）是**同一轮并行切片**在写，不是本文的交付物。
> 下一手接手时先 `Test-Path`，再引用；本文不给它们的数字背书。

---

## 5. 没做的事 + 为什么

1. **没有引入任何依赖**：没 `npm install`、没 `pip install`、没新模型权重。理由：本轮交付是一份取舍文档，
   动依赖会让别的切片拿到的 `node_modules` 状态漂移。
2. **没有复制任何参考项目的代码**：本轮只新增本文件一个文件（`git status --short docs` 只列 `?? docs/DEMO-REFS.md`）。
   `../_ref/PCB` 是 CC BY-NC-SA 4.0，代码搬进来会传染许可证；`silk-reel` 虽然是 Apache-2.0（可搬），
   但它的渲染管线与本仓库数据模型不匹配，搬了也没用。
3. **没有一帧画面是我「看过」的**：本模型没有图像输入能力。本文所有关于画面的结论都来自
   **代码行号 + 产物容器参数 + 参考项目文档**；没有任何「目视检查通过」的断言。审美必须由人签收。
4. **没有跑参考项目的基准**：17 个参考里，2 个是本地只读副本（实读代码/文档）；8 个读了公开 README
   （HyperFrames / Hallmark / unslop / Open Design / mg-styles-15 / anidoodle / papercraft / MCP for Blender）；
   6 个只核 LICENSE（Excalidraw / rembg / Real-ESRGAN / ComfyUI / Lottie / Remotion）；
   Three.js 只核本地 vendor 的 `package.json` + LICENSE。它们的性能数字一律不引用。
5. **没有量「廉价感」的观众侧数据**：没有播放量/完播率/平台二次压缩后的观感。§1 的结论是**代码层可指认的事实**，
   不是 A/B 实验结果。
6. **没有动** `video/reel/`、`video/src/`、`video/public/`、`out/`、`package.json`、README 任何一字节；
   没有改任何闸门脚本或测试来让结果变绿。
7. **没有复核 `../video-matrix-pipeline` 的闸门**：只读了它已经写好的 `gates.json`，
   没重跑 `../video-matrix-pipeline/pipeline/scripts/gates.py`（那是另一条链的验收，且它依赖不入库的音视频素材）。
8. **未核验项已显式标注**：Lottie（`lottie-web` LICENSE 404）、mg-styles-15 / anidoodle / papercraft / Hallmark /
   unslop / Open Design / HyperFrames 的功能细节（只据其 README），以及 §3.4 的 3D 渲染耗时（据 `REPORT.md`）。

---

## 6. 许可证合规（只借方法，不复制代码）

本仓库对 17 个参考的处置分三类，**处置与许可证是两件事**：即使许可允许复制，只要方法够用就不复制。

| 参考 | 许可证（核实方式） | 对本仓库的影响 |
|---|---|---|
| silk-reel | Apache-2.0（本地 `LICENSE` 首行） | 可商用、可分发的宽松许可。我们**只借方法**（镜头表/断言），不复制代码；若将来复制，需保留版权与 NOTICE |
| immorcoding/PCB | **CC BY-NC-SA 4.0**（本地 `LICENSE` 首行） | **最严的一条**：非商业 + 相同方式共享。代码与文档一概不能进本仓库；方法（数据回放/确定性 uuid）属思想，可借。**若本仓库要商用，必须确保没有任何来自它的文件** |
| Remotion | **Remotion License（source-available）**，非 OSI（本地 `video/node_modules/remotion/package.json` 已核 `SEE LICENSE IN LICENSE.md`，LICENSE 文本取自其仓库） | 个人 / ≤3 人公司 / 非营利 **免费（含商用）**；超出规模需买 Company License；**不得转售/再许可 Remotion 衍生品**。发布成片本身不受限，受限的是框架的再分发 |
| Three.js | MIT（本地 `esp32s3-mic-sim/vendor/three/package`：`three 0.169.0`、`license: MIT`） | 无约束，保留版权声明即可 |
| Hallmark | MIT（据其 README） | 无约束 |
| unslop | CC BY 4.0（据其 README） | 可商用，**要求署名 + 链接回仓库**；若借鉴其清单成文，应在文档里注明来源 |
| HyperFrames | Apache-2.0（据其 README） | 不引入，仅登记 |
| mg-styles-15 | MIT（据其 README） | 只读提示词；若引用其提示词结构，注明来源更稳妥 |
| anidoodle | Apache-2.0（据其 README） | 仅方法论 |
| papercraft | MIT（据其 README） | 仅方法论 |
| Excalidraw | MIT（`LICENSE` 已取，2020 Excalidraw） | 不引入 |
| rembg | MIT（`LICENSE.txt` 已取） | 不引入 |
| Real-ESRGAN | BSD-3-Clause（`LICENSE` 已取） | 暂不引入；若引入需保留版权/免责声明，且不得用作者名背书 |
| ComfyUI | **GPL-3.0**（`LICENSE` 已取） | 不引入；GPL 与本仓库的分发方式冲突风险高 |
| MCP for Blender | **GPL-3.0-or-later**（2.4.0 起；≤2.3.4 MIT，已取 LICENSE 与 README） | 不引入；另注意它默认在 localhost 开无认证 socket，可执行任意 Python |
| Open Design | Apache-2.0（据其 README） | 不引入 |
| Lottie | `lottie-android` Apache-2.0（已取）；**`lottie-web` 未核验**（LICENSE 404） | 不引入；未核验项不写进任何发布说明 |

**结论**：本轮**零代码复制、零依赖新增**，因此 17 个参考对本仓库的许可影响实际为：
`silk-reel`（方法）、`PCB`（方法，且需隔离其 NC-SA）、`Remotion`（已在用的框架许可）、
`three.js`（已用的 MIT）四条需要持续记账；其余 13 条只留在这份文档里。

---

## 7. 复跑本文的检查

```powershell
# 从 pcb-auto/ 下跑；前提：node、ffmpeg/ffprobe 在 PATH 上
node video/reel/check-reel.mjs                  # 期望退 0，输出 12 项 checked + geometryHash
ffprobe -v error -show_entries stream=width,height,nb_frames,duration -of csv=p=0 video/reel/out/PcbReel-9x16.mp4
# 期望 1080,1920,30/1,384,12.800000

# 文档里提到的本仓库文件必须真实存在（缺失清单应为空）
$paths = @(
  'video/reel/README.md','video/reel/SCHEMA.md','video/reel/check-reel.mjs','video/reel/extract-board.mjs',
  'video/reel/src/BoardReel.jsx','video/reel/src/Root.jsx','video/reel/src/entry.js',
  'video/reel/src/lib/layout.js','video/reel/src/lib/theme.js','video/reel/src/lib/layers.jsx','video/reel/src/lib/geom.js',
  'video/reel/out/PcbReel-9x16.mp4','video/reel/out/PcbReel-16x9.mp4','video/reel/out/PcbReel-1x1.mp4','video/reel/out/PcbReel-4x5.mp4',
  'video/public/reel/esp32s3-wireless-mic-v5.json',
  'video/src/index.jsx','video/src/PcbRealV11.jsx','video/CAMERA-RECIPE.md','video/PRODUCTION-KIT.md','video/README.md',
  'video/out/mic-board-3d/scene.html','video/out/mic-board-3d/shot.py','video/out/mic-board-3d/REPORT.md',
  'video/out/mic-board-3d/render-hero.png','video/out/mic-board-3d/render-low.png','video/out/mic-board-3d/render-closeup.png',
  'scripts/export-3d.js','docs/ARCHITECTURE.md',
  '../video-matrix-pipeline/README.md','../video-matrix-pipeline/profiles/pcb-auto/profile.json',
  '../video-matrix-pipeline/profiles/pcb-auto/out/gates.json',
  '../_ref/silkreel/agent-notes/trace.md','../_ref/silkreel/packages/choreo/src/trace/grammar.test.ts',
  '../_ref/PCB/Tools/KiCadDesignTools/third_party/auto_tracks.py','../_ref/PCB/Tools/KiCadDesignTools/core/uuids.py'
)
$missing = $paths | Where-Object { -not (Test-Path $_) }
if ($missing) { "MISSING: $($missing -join ', ')" ; exit 1 } else { "all $($paths.Count) paths present" }
```

本文所有数字的**分母与时点**：数据闸门与哈希类 = 2026-11-30T10:53 +08:00 实跑；
容器参数 = 同期 `ffprobe` 实测；3D 渲染耗时 = `REPORT.md`（2026-11-30T00:58+0800）自述，**未复跑**；
参考项目的一切数字 = 其 README 自述，**未在本地复现**。

---

## 8. 落地回执（2026-11-30T14:2x +08:00 初版；T20:34 重出、T21:13 终版后更新）

§4.2 写作时（11:01）这些机制还没落地。**下面这份是它们现在的实际状态**，每条都能用给出的命令复算；
凡未复跑的仍标「未跑」。§8.1 的成片读数与 §8.3 按 **2026-11-30T21:13 终版重出的总演示片**更新（T20:34 那一版的读数已被取代）。

| §4.2 行 | 现在的状态 | 证据（可复跑） |
|---|---|---|
| M1 分镜语法断言 | **已落地**：`src/lib/shots.js` 的 9 个 take + `video/reel/shots.mjs` 导出切点；`check-film.py` 的 `F4-cuts` 验证「设计切点在成片里真的发生」 | `node video/reel/shots.mjs --props video/public/reel/esp32s3-wireless-mic-v5.json` → 9 镜头、切点 24,83,144,189,226,258,288,330；`check-film.py` 实测 8/8 可见（逐帧像素差 3.8×–15.3× 中位数） |
| M2 换主体节拍 | **已落地**：跟随机位（`followTarget()` 指数衰减加权）+ 全景/低机位/近景交替，最长同主体 61 帧 = 2.03 s | `check-film.py`：`maxShotFrames 61`（门槛 72） |
| M3 收尾单行 lockup | **部分落地**：`Poster` 从 4 行压到 3 块（kicker + 板名 + 两行数字），没有到「只剩板名」；四角 18 个读数已删 | 读 `src/lib/hud.jsx` 的 `Poster`；`F5-poster` 实测最后 15 帧逐帧位移 **0.0000** |
| M4 画面预筛 | **已落地（2026-11-30 修硬到 14 条）**：`check-film.py`（F1 帧数/像素格式/分辨率/帧率 · F2 黑帧+亮度均值 · F3 分章静止 · F4 切点+镜头数+章长 · F5 海报静止 · F6 声音）；`--self-test` 用 ffmpeg 现造坏片真跑 `analyse()`（冻帧片必须红、运动片必须绿），不再只喂手写字典 | `python video/reel/check-film.py --self-test`（本轮未重跑）；总演示片 14/14 全绿见 `video/reel/out/v4/manifest.json` 的 `checks[]` |
| M5 回放契约 | **部分**：片长仍由 props 决定；针对渲染器的静态检查**没做**（判断「有没有自己发明时刻」需要 AST，成本高于收益） | — |
| M6 分层/分阶段出图 | **已落地（回放侧）**：`build-replay.mjs` 把 16 张真实画布帧复制进 `public/replay/frames/` 并记 sha256；闸门逐张比对磁盘现值 | `node video/replay/check-replay.mjs` → `frames 16 (floor 8), all sha256 match` |
| 3D 环绕帧序列 | **已落地**：`video/turntable/` 60 帧 1080×1350（4:5）+ 120 帧 1080×1920（9:16，给 showcase 用），每帧 sha256、跨进程复算 60/60 一致 | `node video/turntable/check-turntable.mjs --dir video/turntable/out/mic-v6a --self-test` → 12/12 + 10/10 变异被抓；实测 1.02 s/帧（n=60） |
| 回放片 | **已落地**：`pcb-auto.agent-replay/1` 数据 + `check-replay.mjs`（12 项）+ 3 个 composition + 成片 | `node video/replay/check-replay.mjs --self-test` → 4/4 坏样本被抓，真实样本绿；成片闸门读数见 `video/replay/README.md` |

### 8.1 这一轮新增的「片子本身」的产物（成片读数按 2026-11-30T21:13 终版重出更新）

| 产物 | 规格（实测） | 闸门 |
|---|---|---|
| `video/reel/out/v2/reel-{9x16,16x9,1x1,4x5}-score.mp4` | **504 帧 / 16.8 s**（含 120 帧真 3D 转台）/ h264 yuv420p tv + aac 48k 立体声 / 5.37–9.23 MB | 4/4 过 `check-film.py`（10 镜头 / 最长 66 帧 / **-13.9 LUFS / -1.5 dBTP**）。注：其中「死气 0 帧」是**旧版 F3** 的读数，不可信，见 §8.3 第 8 条 |
| `video/reel/out/v2/poster-*.png` | 4 张，取自 poster 段（第 489 帧），0.83–1.43 MB | 同上的 F5（最后 15 帧位移 0） |
| `video/reel/out/v4/showcase-score.mp4` | **2352 帧 / 78.40 s** / 1080×1920 / 30 fps（teaser 60 + title 90 + **input 150** + board 504 + modeling 324 + assembly 390 + sim 204 + replay 510 + end 120） | **14 道闸门全过**（`F1-frames` / `F1-pixfmt` / `F1-size` / `F1-fps` / `F2-dark` / `F2-luma 28.79` / `F3-chapters` / `F4-cuts 16/16` / `F4-shots 17` / `F4-chapters 510` / `F5-poster 0` / `F6-audio` / `F6-lufs −15.3` / `F6-tp −1.5`）/ 黑帧 **0** / 最长静止段 22 帧（sim 章，预算 48）/ teaser 章静止 **0** 帧（原 13）/ 32,007,736 B（`085b2c394398`） |
| `video/reel/out/v4/showcase-voice.mp4` | **2352 帧 / 78.40 s** / 1080×1920 / 30 fps（画面同母版，音频换成 8 段中文旁白） | 同样 14 条闸门（`F6-lufs −15.1` / `F6-tp −1.2`）/ 32,012,761 B（`050aa84bf1da`） |
| `video/public/showcase/modeling/`（派生素材，gitignore） | 35 个文件 / 5,047,076 B：7 张去重特征图 + 24 张环绕图 + 4 个成品角（缩放 1152 宽） | 每张特征图旁边写 `steps.json` 的真实体积；最终 16 446.877 mm³（目标 16 446，差 0.877 = +0.0053%） |
| `video/public/showcase/sim.mp4`（派生素材，gitignore） | **204 帧 / 6.8 s** / 1080×1920 / yuv420p tv（3 个事件窗口：2 命中 + 1 正确拒绝，切点 63/126） | 5 条 ASR 事件逐条来自 `capture.json` 的 `results[]`；片内计数按**全量** capture 的 `4 RECOGNISED · 1 CORRECTLY REJECTED`；角标 `EMULATOR 0.715×` |
| `video/assembly/assembly-chapter.mp4` | **390 帧 / 13.0 s** / 1080×1920（板 OBJ + 壳 STL 逐帧抓，0.2429 s/帧） | `check-assembly.mjs` 0 失败（黑帧 min 21.36 / 死气 10 帧 / E4 A-B 能量比 2.468 / 开孔细节 4.85× / **probe 6/6** / 确定性 2/2） |

### 8.2 仍然没做的（诚实清单）

1. **没有视觉模型打分**：本轮所有验收仍是像素度量 + 容器读数。目标里的「独立视觉模型打分」这一条**没做到**——
   本机可用的模型（`jlc-direct/deepseek-v4.1-flash`）不接受图像输入，子 Agent 也只允许继承同一 route。
   审美签收必须由人做：4 张海报 + 4 个比例 + showcase 就是给人看的。
2. **`../video-matrix-pipeline` 只接了一半，而且是按它的契约本来就能接的那一半**（2026-11-30T15:1x 实测）：
   新建了 `profiles/pcb-reel/profile.json`（诚实填写：`voice.engine = "none"`，`bgm.file = score.wav`，
   `beats` = 本片 5 个章节），把 showcase 拷进 `profiles/pcb-reel/out/final.mp4`。
   - `python pipeline/scripts/check-spec.py --profile profiles/pcb-reel --video profiles/pcb-reel/out/final.mp4`
     → **exit 0**：h264 / 1080×1920 / yuv420p / tv / bt709 / 30fps / **1464 帧** / aac 48k 2ch / 48.800 s 全部合规（2026-11-30T16:3x 重测，含外壳章之后）。
   - `python pipeline/scripts/gates.py --profile profiles/pcb-reel` → **exit 2**（「缺 timing.json, manifest.json，
     无法完成四道闸门。未写 gates.json」）——这正是它契约里「测不了 ≠ 不合格」的那条：
     配音-字幕联动与运动占比两道的输入（`timing.json` 的逐句时长、`manifest.json` 的运动段）本片根本没有，
     硬造一份会让闸门量到一个不存在的对象，所以**不写**。
   结论：容器硬规格这一关已经真的接上了；配音/字幕那两关对本片**不适用**，需要先在 matrix 侧加「无配音片」的 profile 变体（未做）。
3. **16:9 的亮度偏低**（luma 18.3 vs 9:16 的 31.1）：横版留白多，建议下次单独给 16:9 一套取景，而不是复用 9:16 的版式。

### 8.3 2026-11-30T20:34 重出、T21:13 终版：按对抗审查改了什么（9 条）

两份审查都在本仓库里可查：`_scratch/adv/narrative/report.md`（可理解性/注意力）与
`_scratch/adv/verify/report.md`（成片闸门能被打穿吗）。下面 9 条逐条落地，证据是当前源码路径或
`video/reel/out/v4/manifest.json` 字段。

1. **新增 input 章（`01 / 06`，150–300 帧）**：120 字中文原文逐字打出，加计时器 0:00→4:22 与三条回执
   （36 PARTS / 135 CONNECTIONS；0 DRC ERRORS / 15 WARNINGS；6/6 INDEPENDENT GATES / GERBER 119.7 KB）。
   审查时全片 **0 帧**展示输入，观众无法区分哪些是 AI 做的、哪些是人画的。
   源码 `video/reel/src/chapters/Input.jsx`；数据 `video/public/showcase/run-receipt.json`。
2. **仿真章恢复「正确拒绝」事件**：片内 3 个事件窗口 = 2 条识别成功 + 1 条词表外被正确拒绝
   （`ni_hao` best 0.47 < 阈值 0.62）；计数按**全量** capture 写 `4 RECOGNISED · 1 CORRECTLY REJECTED`。
   旧字幕 `3 RECOGNISED · 0 REJECTED` 把最强的鲁棒性证据（拒识未知词）剪掉了。
   `chapters/Sim.jsx`、`public/showcase/sim.json`。
3. **删掉 `NO SCREEN RECORDING · EVERY FRAME FROM REAL FILES`**：回放章 510 帧与仿真章 204 帧本身就是
   屏幕素材，这句话在片内 10 秒内就能被证伪。
4. **删掉 `ONE BUILD` → 改 `ONE DESIGN`**：板 / 壳 / 建模 / 仿真 / 回放是**五条独立流水线**，不是一次构建。
   teaser 字幕改为 `AI BUILT THIS BOARD` / `BOARD · SHELL · FIRMWARE` / `CAD ASSEMBLY · NEVER MANUFACTURED`
   （`Showcase.jsx:254-260`、`:348`）。
5. **修自指分母**：`exportsOk/exportsOk` → `exportsOk/exportsTotal`；`drcTotal = 0` 时**不写比率**，
   只写 `0 DRC LEAVES`（本跑 exports 6/6、drcLeaves 0）。
   `lib/hud.jsx:356-360`、`Showcase.jsx:325`、`chapters/Input.jsx:311-312`。
6. **章节编号统一 `01 / 06` … `06 / 06`**：旧片上屏顺序是 03 建模 → 05 外壳 → 06 仿真 → **04** 回放，
   观众会以为章节被重排；现在按播放顺序编 01 input / 02 board / 03 modeling / 04 assembly / 05 sim / 06 replay。
7. **字号与安全区重定**：1080 画布 → 手机约 390 CSS px（缩放 0.361）→ 正文 44–52 / 脚注与 kicker 36 /
   标题大字 48–110 设计 px（title 92、input 计时器 110）；HUD 收进安全区 y∈[190,1660]。
   审查时全片 22 个文字块 <24px 设计字号（手机上 4.7–13.7 CSS px），底部读数下沿到 1724/1800。
8. **闸门修硬**：F3 旧实现把 6 帧差放在解码循环**外**算、循环变量 `f` 泄漏成最后一帧 → `worstStillRun`
   恒为 0–2，一条**整章冻住 462 帧**的真片照样全绿；现在在循环内逐帧算、按章给静止预算，并新增
   `F1-size` / `F1-fps` / `F2-luma` / `F4-chapters`，`--hold-limit 0` 也从「关掉判据」改为 auto。
   修好后在**真实旧母版**上复现红：modeling=86>20、sim=91>20（`_scratch/adv/narrative/report.md`）；
   当前 14 条全过见 §8.1。
9. **teaser 起点改为按实测运动量选 + 投放副本内容度量改在母版上做**（T21:13 终版）：
   原起点 `teaseFrom: 285` 落在 E4 半透明段，60 帧窗口实测 mean d1=**0.00208**（全片中位数 0.00535），
   在 720p 投放版上那段连续 **32 帧**几乎不动，撞 F3 分章预算（20 帧）。
   `make-showcase.mjs` 新增 `chooseTeaser()`：装配片缩到 270×480 灰度、逐帧 mean-abs-diff，
   取 60 帧窗口 **p10** 最大的起点（p10 不被一两帧硬切拉高，能看见中间冻住）；终版
   `teaser.from=19` / p10 d1=0.013138 / mean d1=0.019427，teaser 章静止帧 **13 → 0**。
   同时 `check-film.py` 新增 `--content-master`：0.006 是**绝对**像素差，同一条片 1080p 量出
   13 帧、720p 量出 32 帧，变的是量具刻度不是内容 —— 所以内容度量（黑帧/亮度/死气/分章静止/
   镜头数/收尾）在**母版**上量，结构度量（帧数/分辨率/帧率/像素格式/切点/音频响度）在副本上量，
   副本与母版帧数不一致直接退 1。三条投放副本用该命令全部 exit 0（见 `video/reel/README.md` §4.1）。
