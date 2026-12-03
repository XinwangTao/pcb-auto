# board-reel · 板子发布片的数据与闸门

## 这是什么

从**一次真实构建**的导出产物（`out/<run>/Gerber.zip` + `PnP.csv` + `_run.json`）自动生成一支
16.8 秒的「板子发布片」：板框描出 → 铜箔铺底 → 走线按网络逐个点亮（先信号、后电源、最后地）→
双层翻面 → 铺铜 → 丝印 → 贴片落位 → 上电 → **嘉立创 EDA 真 3D 转台转一圈** → 海报帧（最后一帧当封面）。
一条命令，不录屏、不手打时间轴。

- 数据：`video/public/reel/<slug>.json`（`pcb-auto.board-reel/1`，契约见 `SCHEMA.md`）
- 提取：`extract-board.mjs`（Gerber → 网络归属 → 合并折线 → 时间轴 → JSON）
- 渲染：`video/reel/src/` 里的 Remotion 工程，4 个比例 composition：`PcbReel-9x16 / PcbReel-16x9 / PcbReel-1x1 / PcbReel-4x5`
- 验收：`check-reel.mjs`（本目录，零依赖闸门；渲染之前必须先过它）

设计约束：**同一份导出 + 同一组参数 = 同一份数据**（`geometryHash` 可复算），
渲染器不许自己发明时刻（时间轴由提取器算好写在 JSON 里）。

## 两个参考项目，各借了什么

两个项目都只提供方法。**借鉴方法，未复制代码**：本目录的解析器、归属算法、时间轴、闸门全部自写。
`hridaya423/silkreel` 是 Apache-2.0；`immorcoding/PCB` 是 CC BY-NC-SA 4.0（ShareAlike，
本来也不允许把它的代码直接搬进本仓库）。

### hridaya423/silkreel（KiCad 板 → 约 12 s 发布片）

**借的机制**：

- **单文件进、成片出**：给它一个板文件就出片，不要求用户先做数据准备。我们把这个入口换成了「一次真实构建的导出」。
- **按网络点亮**：一条线一个网络地亮起来，观众能看懂「信号是怎么走的」。`analyze.mjs` 的 `buildNets()` 按「先信号（长的先亮）→ 再电源 → 最后地」定序，颜色由提取器算好写进 JSON，跨帧稳定。
- **翻面看多层**：`flip` 段（258–288 帧）把板子转过来，让底层走线也被看到。
- **贴片落位、上电、海报帧**：`parts → power → poster` 三段是发布片的收尾。
- **确定性**：同一输入同参数渲染确定。我们的对应物是 `geometryHash` + 闸门的「两次提取逐字节一致」断言。
- **多比例**：16:9 / 1:1 / 4:5 / 9:16 四个 composition，数据层不关心画幅。
- **视觉旋钮**（`--accent/--palette` 一类）：我们把它放在渲染层（`src/` 的 props），数据层只保证颜色字段存在且稳定。

**没借的**：

- **WebGL2 渲染管线**：它要把板子画在浏览器里；我们的链路是「Node 零依赖提取 + Remotion 渲染」，
  引入 GPU/浏览器依赖会让可复现性从「读 JSON」退化成「看显卡驱动」。
- **3D 器件模型（STEP）**：嘉立创导出里没有器件 3D 模型，只有 PnP 坐标和 Gerber 2D 图元，
  硬上 3D 只能编造高度。
- **音频评分**：它是按曲选片、给整支片子配乐并卡点；我们片长 16.8 s，配乐由 `make-score.py` 按同一份 JSON 的网络点位生成（不选曲）。
- **四种 look（trace / montage / glyph / plot）**：维护面 ×4，而单一叙事已经够表达「真实几何 + 网络点亮」；
  多 look 是它作为通用工具的卖点，不是我们这支片子的需求。

### immorcoding/PCB（KiCad 设计工具链）

**借的机制**：

- **回放**：把走线数据存成 JSON 再确定性重放，而不是录屏。我们的 `video/public/reel/*.json` 就是那盘磁带；
  `geometryHash` 是「这盘磁带没被别人动过」的凭据。录屏没法重出 4:5 版本，JSON 可以。
- **截图**：headless 出图 / 分层出图。我们的 poster 帧和逐层检查都走这条思路（渲染器只读数据，截图用于验收）。
- **分段落（`G04 <Section> Start/End`）的导出结构**：嘉立创 Gerber 把对象按段排开
  （`Track` / `Pad` / `Via` / `Copper` / `Text` …），这正是我们解析器的骨架（`lib/gerber.mjs` 的 `parseGerber()`）。
- **构建步骤产出数据**：数据由构建产物推导，不是手工标注。`out/<run>/` 是事实来源，JSON 只是它的投影。

**复用了「分段标记」这个洞察（这条是关键）**：

不按段区分时，`Copper` 段的铺铜描边会被当成走线，和真实走线在同一个连通块里，归属算法把整块板连成
「多网络连通块」。原型阶段（同一份 Gerber、按段区分之前）实测到三种崩塌，**分母与读数一起列出**：

| 原型处理方式 | 归属 | ambiguous | 未归属 | 分母（描边数 / 总长） |
|---|---|---|---|---|
| 所有 D01 描边（含 `Copper` 段铺铜描边）当走线，端点量化 0.06 mm | 23.3% | 75.1% | 1.7% | 17,592 段 / 4,038.3 mm |
| 同上，滤掉线宽 ≤ 0.13 mm 的描边 | 12.0% | 84.5% | 3.5% | 17,541 段 / 8,705 mm |
| 同上，另一种过滤（按光圈排除长描边） | 11.1% | 85.3% | 3.5% | 17,429 段 / 8,474 mm |

量于 2026-11-30T09:5x–10:0x +08:00，输入是 run `ESP32S3_Wireless_Mic_V5-20261130-094908` 的同一份 Gerber。
三行都是**按长度加权**；行与行之间差异来自「哪些描边算走线」，所以分母不同、不能互相比较。

**按段区分后：538 条走线 100.0% 归属、0.0% ambiguous**（`board.attribution`，分母 538 条走线；
按长度加权，全部走线长 1,577.275 mm = `board.trackLengthMm`）。

## 收尾的真 3D 转台（EDA 自己的 3D 几何）

片子最后 4 秒（354–474 帧）**不是**我们画的 SVG，而是**嘉立创 EDA 导出的真 3D 几何**
在离线 three.js 里渲染出来的 120 帧，每帧 3°，转满一圈。

| 环节 | 命令 | 说明 |
|---|---|---|
| 导出几何 | `node scripts/export-3d-activate.js`（在 EDA 里跑） | `get3DFile('Board','obj',['Component Model','Via','Silkscreen','Track'])`。**必须先 `activateDocument` 到 PCB 页**，否则返回 null（实测：前台是原理图时 `get3DFile` 返回 null 而不报错）。返回的是 zip，内含 `Board.obj` + `Board.mtl` |
| 构建资产 | `python video/reel/3d/build_scene_v5.py` | OBJ 分类、按 Board.pdf p4/p5 生成**正面/背面**阻焊贴图、材质表、1 张验证静帧 |
| 渲染转台 | `python video/reel/3d/turntable_v5.py --frames 120 --size 1080x1440 --az0 138` | Playwright + SwiftShader（无 GPU）。相机绕板转一圈、灯跟着方位角走；帧带 alpha |
| 裁边 | `python video/reel/3d/crop_frames.py --dir video/public/reel/3d/turn` | 裁到「整圈并集包围盒」——**必须用同一个窗口**，否则板子会随裁剪跳 |

几何事实（本次计算机实测，非估计）：**44,307 面 / 27,647 顶点 / 30 种材质**，bbox
32.9947 × 100.6144 × 4.9971 mm（与板框 33.02 × 93.98 + 天线悬出对得上）。
U4（MEMS 麦）与 H1（2×2.54 连接器）在 EDA 导出里**没有 3D 模型**（Netlist 里 3D Model 为空），
按本板丝印/封装尺寸重建，`sceneInfo.reconstructed` 里标了 `approx: true`。

踩过的三个坑（都在代码注释里写明了原因）：

1. **`page.screenshot` 抓 WebGL 会拿到上一帧**：投影算出板子占画面 87.7%，截图里只有 46% 且整体上移。
   改用 `canvas.toDataURL`（`preserveDrawingBuffer: true`）直接读后备缓冲。
2. **`__lastRenderDone` 会被页面加载时那次渲染提前置真**：改成自增序号门控，外部等序号。
3. **`get3DFile` 前台必须是 PCB**：见上表。

## 数据流

```
out/<run>/Gerber.zip                         out/<run>/PnP.csv   out/<run>/_run.json
      │  openZip（零依赖 inflate）                    │                  │
      ▼                                              │                  │
lib/gerber.mjs  parseGerber()                        │                  │
  · 按 G04 <Section> 归类：Track / Pad / Via / Copper… │                  │
  · 只认 %MOMM%（英寸直接抛）                          │                  │
      │                                              │                  │
      ▼                                              ▼                  ▼
lib/analyze.mjs  attributeTracks() ── 并查集：焊盘/过孔当节点，端点重合的走线连成块
                 mergeChains()        ── 同 (net, layer, 线宽) 的段串成折线
                 buildNets()          ── 顺序 + 颜色（先信号→电源→地）
                 buildComponents()    ── PnP 位置 + 焊盘包围盒（2D）
                 buildTimeline()      ── 504 帧 @30fps 的分段与每网络帧区间
      │
      ▼
video/public/reel/<slug>.json   （schema = pcb-auto.board-reel/1，geometryHash 可复算）
      │
      ▼
video/reel/src/（Remotion，另一个 owner） ──► mp4（4 个比例）+ poster（最后一帧）
```

## 命令

```bash
# 1) 提取：只打度量（不写盘） / 正式写 JSON
node video/reel/extract-board.mjs --run out/<run> --check
node video/reel/extract-board.mjs --run out/<run>

# 2) 闸门（默认检查 video/public/reel/ 下 mtime 最新的 JSON）
node video/reel/check-reel.mjs
node video/reel/check-reel.mjs --file video/public/reel/<slug>.json
node video/reel/check-reel.mjs --self-test      # 证明闸门会红：4 份坏样本必须全被抓住

# 3) 渲染：4 个比例各一条（都在 video/ 下跑）
cd video
npm run reel:compositions          # 列出 4 个 composition 与帧数
npm run reel:render:9x16           # 1080×1920 → reel/out/PcbReel-9x16.mp4
npm run reel:render:16x9
npm run reel:render:1x1
npm run reel:render:4x5
npm run reel:poster                # 海报帧（poster 段内，取自 timeline，不写死帧号）
```

composition id 固定为 `PcbReel-9x16` / `PcbReel-16x9` / `PcbReel-1x1` / `PcbReel-4x5`；
帧数由 `props.data.timeline.totalFrames` 决定（504），**渲染器不自己算片长**。
海报帧在 `timeline.segments` 的 `poster` 段（474–504 帧）里取，渲染器不要自己另算。
`--props` 传的就是 `video/public/reel/<slug>.json`；它被浅合并到 `defaultProps` 上，
`lib/geom.js` 的 `pickBoard()` 同时认 `{data: …}` 与 board-reel 本体两种形态。

渲染机需要 Chrome：`--browser-executable="C:\Users\<you>\AppData\Local\Google\Chrome\Application\chrome.exe"`
（npm script 里没写死，用 Remotion 自带的 headless-shell 也能跑，只是第一次要下载）。

## 闸门查什么（`check-reel.mjs`）

退出码（仓库契约）：`0` 通过 / `1` 发现了失败 / `2` 环境或输入缺失。同时存在时先报 `1`。

- 逐条断言 `SCHEMA.md` 的 8 条不变量，失败消息带 id、期望值、实际值：
  - `I1-outline`：`outline.outer` ≥ 3 点、全为有限数、面积 > 0；`cutouts` 是数组
  - `I2-layers`：`layers.length === board.layerCount` 且 `layerCount ≥ 1`
  - `I3-traces`：`traces.length > 0`；每条 `pts.length ≥ 2` 且全为有限数
  - `I4-net-refs`：每条 `traces[].net` 都在 `nets[].name` 里
  - `I5-net-order`：`nets[].order` 从 0 连续递增；`netBeats` 与 `nets` 一一对应、区间首尾相接
  - `I6-hero`：`components` 里 `hero === true` 恰好一个
  - `I7-determinism`：对同一 run 跑两次提取（`--out` 指向临时目录），比较 `geometryHash`；
    并要求正式 JSON 的复算哈希与之相等（文件过期 / 被手改会红）
  - `I8-denominators`：百分比只允许在 `board.attribution` 下，且配 `trackCount > 0` 作分母
- 出片下限（写清分母）：`attributedPct ≥ 95%`（分母 `attribution.trackCount` 条走线长度加权）、
  `routedNetCount ≥ 1`（分母 `netCount`）、`traces.length ≥ 50` 条合并折线。
- `--self-test` 会读真实 JSON，在内存里造 4 份坏样本（删 `outline.outer` / 清空 `traces` /
  挖掉一个 `nets[i].order` / 造两个 `hero`），要求全部被抓到；同时要求真实样本本身是绿的
  ——「见谁都红」的校验器不算闸门。校验函数 `validateReel()` 可从文件 import，便于做别的测试。

## v2 成片的实测读数（四档全过闸门）

一条命令 `node video/reel/make-reel.mjs` 跑完：提取 → 数据闸门 → 配乐 → 渲染 4 档 →
混音 → 海报 → 成片闸门，输出在 `video/reel/out/v2/`，清单 `manifest.json` 里 `ok: true`。
测于 2026-11-30T15:10+08:00（同一份 props，sha256 见 manifest）：

| 画幅 | 分辨率 | 帧 / 时长 | 文件 | 成片闸门 |
|---|---|---|---|---|
| 9x16 | 1080×1920 | 504 / 16.8 s | 9,247,533 B | 10 镜头 / 最长 66 帧 / 死气 0 / −13.9 LUFS / TP −1.4 |
| 16x9 | 1920×1080 | 504 / 16.8 s | 5,976,900 B | 同上 |
| 1x1 | 1080×1080 | 504 / 16.8 s | 5,374,999 B | 同上 |
| 4x5 | 1080×1350 | 504 / 16.8 s | 7,128,946 B | 同上 |

四档都是 `h264 yuv420p tv`（`F1-pixfmt` 过）+ aac 48 kHz 立体声。
「最长 66 帧」是**排除 360° 转台之后**的最大持镜 —— 转台是连续运动，闸门按
`HOLD_EXEMPT_KINDS={'turntable'}` 单独豁免；豁免依据是分镜表里的 **kind**（写成
`whole` 就会被判 143 帧超时，这是本次真踩的坑）。


## 已验证的事实（分母 + 时刻）

全部来自 run `ESP32S3_Wireless_Mic_V5-20261130-094908` 与 `video/public/reel/esp32s3-wireless-mic-v5.json`
（`board.generatedAt = 2026-11-30T02:04:34.747Z`，即 2026-11-30T10:04:34+08:00）：

| 事实 | 数值 | 分母 / 说明 |
|---|---|---|
| 原始走线段 | 538 条 | `board.attribution.trackCount`，铜层 `Track` 段的全部 D01 线段 |
| 走线归属率 | 100.0% | 分母：538 条走线（`trackCount`）；按长度加权，全部走线长 1,577.275 mm（`board.trackLengthMm`）。`ambiguousPct` 0.0% |
| 合并后的折线 | 186 条 | `traces.length`（同一 net/layer/线宽的连续段串成一条） |
| 有走线的网络 | 27 / 66 | `board.routedNetCount` / `board.netCount`，其余 39 个网络在 `Track` 段里没有线段 |
| 铜层 | 2 层 | `board.layerCount`（GTL 上 / GBL 下） |
| 器件 | 28 个 | `board.componentCount`（PnP 行数） |
| 过孔 | 101 个 | `board.drillCount` = `vias.length`（两面按坐标去重后） |
| 板框尺寸 | 33.02 × 93.98 mm | `board.widthMm × board.heightMm` |
| 走线总长 | 1,577.275 mm | `board.trackLengthMm`（各网络 `lengthMm` 之和） |
| 片长 / 帧数 | 16.8 s / 504 帧 | `timeline.totalFrames / timeline.fps = 504 / 30`，`fps = 30` |
| 几何哈希 | `390886a8454e74f6` | 闸门两次提取一致；正式 JSON 复算一致（2026-11-30T14:3x 重跑 `make-reel` 后重算） |

时间轴分段（帧）：`outline 0–24 / copper 24–42 / nets 42–258 / flip 258–288 / pour 288–306 /
silk 306–324 / parts 324–342 / power 342–354 / turntable 354–474 / poster 474–504`。

没有测过的数字不写：本文件不提渲染耗时、不提 mp4 文件大小、不提内存占用。

## 语料扫描（提取器能不能吃下整个 `out/`）

对 `pcb-auto/out/` 下**所有**带 `Gerber.zip` 的 run 各跑一次提取（`--out` 指向临时目录，不覆盖正式 JSON），
量于 2026-11-30T10:19+08:00：

| 结果 | 数量 | 说明 |
|---|---|---|
| 提取成功 | 102 | 其中 94 个归属率恰好 100.0%，7 个 99.0–99.9%，1 个 98.4% |
| 归属率 < 95% 被拒 | 1 | `Crystal_RTC_Clock-20261126-051342`：87.3% 归属 / 12.7% ambiguous（232 条走线）—— 这块板上有走线端点落在多个网络的焊盘之间，提取器**选择不出片**而不是猜 |
| 缺 `_run.json` | 2 | 更早的 run 目录没有这个文件；提取器退 1 并指名缺哪个文件 |

分母是「`out/` 下带 `Gerber.zip` 的 run 数」。这个数字会随 `cleanup.ps1` 轮转变化，不是恒定值。
`out/` 里早期的 `PnP.csv` 是 **UTF-16LE**（带 BOM）、后来的改成 **UTF-8**，更早的还用**制表符**分隔 ——
提取器三种都认（见 `extract-board.mjs` 的 `decodeTextFile()` 与 `parseCsv()`）。这两条是实测踩出来的：
按 UTF-8 强解 UTF-16 文件会得到一串 `D\0e\0s\0…`，报错却是「必需列缺失 Designator」，看起来像文件坏了。

## 已知限制

- 只支持嘉立创 EDA 的 Gerber 导出结构：依赖 `G04 <Section> Start/End` 段标记与毫米单位（`%MOMM%`）；
  遇到 `%MOIN%` 直接抛错，不做单位换算。
- 没有器件 3D 模型：贴片落位是 2D 简化轮廓（位置来自 PnP，包围盒由该器件焊盘反推），不是 STEP 实体。
- 超过 2 层时按 G1/G2… 的导出顺序映射层号，但**只在 2 层板上实测过**；盲埋孔/多层叠孔未验证。
- 网络归属依赖 `FlyingProbeTesting.json`（唯一网络名来源）：导出里没有它，提取器直接退 1，拒绝出片。
- 片长 16.8 s（504 帧 @30fps，`buildTimeline()` 的常量）；配乐由 `make-score.py` 生成（−15 LUFS 目标）。
- `out/` 会被 cleanup 轮转（保留最新 40 个 + 每个设计名最新 1 个）：正式 JSON 必须留在 `video/public/reel/`；
  来源 run 被清掉后，闸门的确定性复跑会报 2（输入缺失），不会假装通过。

## 失败模式

- 归属率 < 95%：`extract-board.mjs` 退 1，不出片（不发布「一半线不亮」的片子）。
- Gerber 结构变了（铜层没有 `Track` 段 / 解析为空 / 缺板框层）：提取器退 1，拒绝出片。
- `_run.json` 的 `gates.drcPassed === false`：JSON 里 `board.facts.drcPassed = false`，
  **片子里不许写「DRC 0」** —— 渲染器必须读这个字段，不能硬编码结论。
- 缺 `Gerber.zip` / `PnP.csv` / `_run.json`：提取器退 1；run 目录不存在退 2。
- 闸门：数据坏了退 1；JSON 不在 / run 目录被清 / 提取器跑不起来退 2；两者同时出现报 1。

---

# v2（2026-11-30）· 分镜、配乐、成片闸门、一条命令、总演示片

> 这一节记的是**在 v1（提取器 + 数据闸门 + 一镜到底渲染器）之上**做的一次重做。
> v1 的契约（`SCHEMA.md` 的 8 条不变量、`geometryHash` 可复算、`check-reel.mjs`）
> 一个字没改——改的是「怎么拍」和「拍完谁来判」。

## 1. 为什么重做：v1 的问题是被量出来的，不是被感觉出来的

用逐帧灰度度量 v2 的成片（`video/reel/out/v2/reel-9x16-score.mp4`，504 帧，测于 2026-11-30T15:0x+08:00）：

| 读数 | v1 | v2 | 口径 |
|---|---|---|---|
| 景别变化（硬切） | **0** | **8**（另有 1 处淡入不计切点） | 逐帧像素差相对中位数的峰值；v2 的 8 个切点与分镜表一一对应 |
| 最长连续「同一主体同一角度」 | **384 帧（12.8 s）** | **66 帧（2.20 s）**；360° 转台 120 帧是连续运动，单独豁免 | 相邻切点间距；silk-reel 的规则是「约两秒必须换」 |
| 最长「画面几乎不动」段 | **241 帧** | **0 帧**（与 6 帧前比的累计位移判，不判逐帧） | 与 6 帧前比，mean abs diff < 0.006 |
| 全片亮度均值（0–255） | 20.5 | 25.4（9:16）/ 15.4（16:9）/ 20.0（1:1）/ 23.5（4:5） | 灰度均值 |
| 有效像素占比均值 | 13.9% | 20.5%（9:16） | 高于「帧均值 + 12」的像素比例 |
| 音轨 | 无 | aac 48 kHz 立体声，**-13.9 LUFS / -1.5 dBTP** | ffmpeg ebur128 实测 |

根因三条，都在代码里指认得到：**一镜到底**（相机只有 3.5% 的 push-in）、**单主体**（板子按固定 `boardH` 摆死）、
**四角仪表盘**（一帧里 18 个数字读数）。这三条对应 silk-reel 的镜头语法与 unslop/Hallmark 的「可移除的东西没被移除」。

## 2. 分镜表（`src/lib/shots.js`）

10 个 take（其中 1 个是**真 3D 转台**），切点由**时间轴段边界**算出来，换片长自动缩放，不写死帧号：

```
0–24    edge      板框起笔点近景，zoom 1.72→3.30，tilt 15°
24–83   wide-in   拉回全景，zoom 1.38→1.00，tilt 9°
83–144  follow-a  跟住正在点亮的网络（指数衰减加权中心），zoom 1.75→2.10
144–189 follow-b  同一跟随，更近：zoom 2.45→2.70
189–226 wide-3q   全景 3/4 角，tilt 23°
226–258 low-angle 低机位横扫，zoom 1.26，tilt 30°
258–288 flip      翻面看底层铜
288–354 finish-mid 铺铜 → 丝印 → 贴片，围绕 hero 器件
354–474 turntable  **真 3D 转台**：EDA `get3DFile()` 导出的逐器件 OBJ 在离线 three.js 里
          按真实板面图稿渲染成 120 帧（3°/帧转满 360°），2D 板面淡出、3D 接管
474–504 hero-low  收尾：转台最后一帧停住 + 标题淡入（这一处是**淡入不是硬切**，分镜表标 `entry:'fade'`）
```

命令：`node video/reel/shots.mjs --props video/public/reel/<slug>.json`（闸门与文档都用这份输出，
镜头数学只有一处实现——渲染器里的 `buildShots()`）。

相机实现：把「板面上的目标点」按归一化坐标 translate 到画面中心，再 rotateX/rotateZ/scale；
旋转以画面中心为轴，所以中心点不动。翻面仍是 CSS `rotateY` + `backface-visibility`，没有 WebGL。

海报帧在 `poster` 段起点**冻结机位**（`freezeLocal`），所以最后 15 帧逐帧像素差为 0（实测 0.0000）。

## 3. 配乐（`make-score.py`）

- 事件点**取自同一份 JSON**：27 个网络的 `netBeats` 各给一个「点」（音高按五声音阶上行）、
  `power` 段给一个低频重音 + 大三和弦；片长 = `timeline.totalFrames / fps`。
- 合成：numpy（低音垫 + 谐波点 + 和弦），48 kHz 立体声 16-bit。
- 响度：**两遍法 loudnorm（linear）**，目标 -15 LUFS / TP -1.5。
  **不要用 `alimiter`**：它默认 `level` 开着，会把已经归一化的信号再顶上去（实测把 wav 顶到 -12.5 LUFS / 0.0 dBTP）。
- 实测（2026-11-30T13:5x+08:00）：输入 -16.29 LUFS → 成品 **-14.5 LUFS / -1.6 dBTP**，2,457,678 B。
- 换板子/换 run：`python video/reel/make-score.py --props <json> --out <wav>` 一条命令重算，不需要人工对拍子。

## 4. 成片闸门（`check-film.py`）

数据闸门证明不了「片子能看」——v1 的 12 项全绿，画面却是一镜到底。所以补一道**只判能量得到证明**的闸门：

| id | 判据 | 门槛（括号内为本片实测） |
|---|---|---|
| `F1-frames` | 帧数 | == `--expect-frames`（2352） |
| `F1-pixfmt` | 像素格式 + 色彩范围 | `yuv420p + tv` |
| `F1-size` | 分辨率 | == `1080x1920` |
| `F1-fps` | 帧率 | == 30.0 |
| `F2-dark` | 近黑帧（整帧均值 < 6/255） | 0 帧 |
| `F2-luma` | 整片平均亮度 | >= 12.0/255（28.79） |
| `F3-chapters` | 分章静止段：每章最长「与 6 帧前比 mean abs diff < 0.006」的连续段 | <= 该章 `maxStillFrames`（缺省 20；sim 章声明 48；`static: true` 的 title/end 豁免） |
| `F4-cuts` | **设计好的切点是否真的在画面里**（逐帧像素差 >= max(0.012, 3×中位数)） | 全部可见（16/16） |
| `F4-shots` | 镜头数 | >= 4（17） |
| `F4-chapters` | 最长章节（分章片） | <= 620 帧 = 20.7 s（510） |
| `F5-poster` | 最后 15 帧**逐帧最大位移** | <= 0.004（收尾是停住的海报） |
| `F6-audio` | 有音轨 | aac 48 kHz 2ch |
| `F6-lufs` | 响度 | 目标 -15.0 ± 1.5 LU（-15.3） |
| `F6-tp` | 真峰值 | <= -1.0 dBTP（-1.5） |

- 分章片（总演示片）实际生成 **14 条** check，`video/reel/out/v4/manifest.json` 的 `checks[]` 里逐条可查；不分章的发布片用 `F3-still` 代替 `F3-chapters`，`F4-hold` 只在 `--hold-limit` 非 0（按镜头判）时生成。
- 退出码按仓库契约：`0` 通过 / `1` 发现失败 / `2` 测不了。
- `--self-test` 不再只喂手写字典：它用 ffmpeg **现造测试片**（一条含 40 帧冻帧、一条连续运动）跑真实的 `analyse()`，冻帧片必须红、运动片必须绿。
- **2026-11-30 把闸门修硬**（缺陷来自对抗审查 `_scratch/adv/verify/report.md`）：F3 旧实现把 6 帧差放在解码循环**外**算，循环变量 `f` 泄漏成最后一帧 → `worstStillRun` 恒为 0–2，一条**整章冻住 462 帧**的真片照样全绿；修好后在**真实旧母版**上复现红（modeling=86>20、sim=91>20）。同一轮还补了 `F1-size` / `F1-fps`（480×360 的 4:3 片、24 fps 片原本都能过）、`F2-luma`（全片灰片原本能过）、分章静止预算与 `F4-chapters`。
- `--hold-limit 0` 的语义是 **auto，不是「关掉」**：有分镜表按镜头判，只有章节表时交给 `F4-chapters`（最长章节 <= 620 帧）。以前 `0` 是假值，`if r.get("holdLimit")` 直接把整条判据跳过，而发布流水线传的正是 0。
- 关键设计：F4 判的是「**我在分镜表里设计的切点，成片里有没有发生**」，不是「随便检出几个突变」。
  一开始用灰度直方图自识别，16:9 画幅只认出 3/8 个切点（板子占比小，直方图不敏感）——那是闸门的假红，不是片子的错。

### 4.1 投放副本：内容度量回到母版上做（`--content-master`）

静止阈值是**绝对**像素差（0.006），而整帧平均差会随分辨率变化：同一条片 1080p 量出 teaser **13** 帧不动、720p 量出 **32** 帧（两个数都记在 `check-film.py` 的 `--content-master` 帮助文本里）——**这不是内容变了，是量具的刻度变了**。所以内容只该量一次。

- **内容度量**（黑帧 / 亮度 / 死气 / 分章静止 / 镜头数 / 收尾）在**母版**上量；
- **结构度量**（帧数 / 分辨率 / 帧率 / 像素格式 / 切点 / 音频响度）在**副本**上量；
- 副本与母版帧数不一致直接退 1（帧数不同 = 不是同一部片）。

投放副本的判定命令（PowerShell 续行；例为 `video/reel/out/v4/showcase-crf26.mp4`，720×1280 crf26。
**投放副本不进仓库** —— 仓库里只保留 16.8 s 发布片 `docs/media/reel-9x16.mp4`，总片需要时现生成）：

```powershell
python video/reel/check-film.py --video video/reel/out/v4/showcase-crf26.mp4 --content-master video/reel/out/v4/showcase-score.mp4 `
  --props video/public/reel/esp32s3-wireless-mic-v6a-v4.json --shots video/reel/out/v4/shots.json `
  --expect-frames 2352 --expect-size 720x1280 --expect-fps 30 --hold-limit 0 --static-ok 60-150,2232-2352 --lufs -15
```

实测（2026-11-30T21:20–21:44+08:00，三条投放副本各跑一遍，输出的 `contentFrom` 均指向母版）：
`showcase-1080p.mp4`（1080×1920）/ `showcase.mp4`（720×1280）/ `showcase-voice.mp4`（720×1280 人声）
**全部 exit 0**；`chapterStill` 读数 `teaser=0`、`worstStill=22f`（sim 章，预算 48）。
（这三份副本随后**按要求从仓库移除**，只在 `video/reel/out/v4/` 现生成；下面的读数仍是当时的实测。）

## 5. 一条命令（`make-reel.mjs`）

```
node video/reel/make-reel.mjs            # 全流程
node video/reel/make-reel.mjs --check    # 只打印计划
node video/reel/make-reel.mjs --skip-render --skip-extract   # 只重做配乐/混音/海报/闸门
node video/reel/make-reel.mjs --only 9x16
```

7 步，任一步失败就停并指名看哪个文件：**提取 → 数据闸门 → 分镜表 → 配乐 → 渲染 4 个比例 →
混音（h264 yuv420p tv + aac 48k 立体声 + faststart）→ 海报帧 → 成片闸门 → 写 `out/v2/manifest.json`**。

run **钉死**在 `ESP32S3_Wireless_Mic_V5-20261130-094908`；它被 cleanup 清掉时**退 2 并列出还能用的 run**，
不会静默换成「最新」（换 run 意味着片子里每个数字都对不上注释）。

实测（2026-11-30T13:5x–14:0x+08:00，一次完整跑）：

| 比例 | 帧/时长 | 成片 | 海报帧 | 闸门 |
|---|---|---|---|---|
| 9x16 | 504 / 16.8 s | 9,227,381 B | 1,371,000 B | 10 镜头 / 最长 66 / 死气 0 / -13.9 LUFS |
| 16x9 | 同上 | 5,434,086 B `72188cedf812` | 1,549,707 B @369 | 同上（死气 15） |
| 1x1 | 同上 | 4,765,309 B `d4332ca48c39` | 964,806 B @369 | 同上（死气 15） |
| 4x5 | 同上 | 6,419,738 B `158855fb2e81` | 1,217,026 B @369 | 同上（死气 14） |

## 6. 总演示片（`make-showcase.mjs` + `src/Showcase.jsx`）

> 2026-11-30T21:13 终版重出后按新成片更新本节：**78.40 s / 2352 帧 / 9 章 / 14 道闸门全过**。
> T20:34 那一版的读数已被终版取代（teaser 起点改为实测选、母版字节数变化、投放副本改 crf26）；重出前后的差别见 `docs/DEMO-REFS.md` §8.3。

一条命令出一支 **78.40 s / 2352 帧 / 1080×1920 / 30 fps** 的片子，按「输入 → 设计 → 造壳 → 装 → 跑起来」的因果链拼（屏上编号只给六个内容章：`01 / 06` … `06 / 06`）：

| 章节 | 帧 | 时长 | 内容 | 素材 |
|---|---|---|---|---|
| 00 teaser | 0–60 | 2.0 s | 装配态一闪（先给答案）；字幕 `AI BUILT THIS BOARD` / `BOARD · SHELL · FIRMWARE` / `CAD ASSEMBLY · NEVER MANUFACTURED` | 装配片实测运动量最高的 60 帧窗口（`make-showcase.mjs` 的 `chooseTeaser()` 现算，manifest `teaser.from=19`）；原来取 `marks.teaseFrom: 285`（见 §6.2） |
| — title | 60–150 | 3.0 s | `ONE DESIGN` + 真实数字 + 板框幽灵（旧句 `ONE BUILD` 已删） | board-reel JSON |
| **01 input** | 150–300 | 5.0 s | **120 字中文原文逐字打出**（`ONE IDEA · 120 CHARACTERS · AS TYPED`）+ 计时器 0:00→4:22 + 三条回执：36 PARTS / 135 CONNECTIONS、0 DRC ERRORS / 15 WARNINGS、6/6 INDEPENDENT GATES / GERBER 119.7 KB | `public/showcase/run-receipt.json`（`prepare-receipt.mjs` 生成） |
| 02 board | 300–804 | 16.8 s | 按网络点亮 → 翻面 → 铺铜/丝印/贴片 → 真 3D 转台 → 海报 | `BoardReel` 组件直接渲染 |
| 03 AI 建模 | 804–1128 | 10.8 s | 去重后 7 张特征渲染（每张 18 帧、4 帧交叉溶解）+ 成品 4 角（每张 15 帧）+ 24 张环绕图（每张 2 帧，共 48 帧）+ 2 段真实 CAD 录屏（2×、每段 45 帧）；拼成 7×18 + 4×15 + 24×2 + 2×45 = 324 帧；屏上写 `36 FEATURES · 7 DISTINCT RENDERS` | `public/showcase/modeling.json`（由 `video/modeling/prepare-modeling.mjs` 从 v2-iso 生成） |
| 04 assembly | 1128–1518 | 13.0 s | 两壳夹板爆开转圈 → 合拢 → 装配态 → 前壳透明 X-ray | `video/assembly/assembly-chapter.mp4` |
| 05 sim | 1518–1722 | 6.8 s | 3 个事件窗口 = 2 条识别成功 + 1 条词表外被正确拒绝（`ni_hao` 0.47 < 阈值 0.62）；计数按**全量** capture 写 `4 RECOGNISED · 1 CORRECTLY REJECTED`；角标 `REAL FIRMWARE · 0.715× EMULATOR · NOT REALTIME` | `public/showcase/sim.json` + `sim.mp4`（`video/sim/prepare-sim.mjs`） |
| 06 replay | 1722–2232 | 17.0 s | 真实画布帧回放 | `video/replay` 的 mp4（取 `frames` 段） |
| — end | 2232–2352 | 4.0 s | 数字卡（收尾停住，`F5-poster` 位移 0） | board-reel JSON + receipt |

- 闸门参数与 16.8 s 发布片不同，这是刻意的：teaser/title/end 本来就该停住（manifest 里 `static: true`，或在 `--static-ok` 里申报），
  静止预算**按章**给（sim 章 48 帧、其余章 20 帧），切点与章节长度分别由 `F4-cuts` / `F4-chapters` 判。
- `--hold-limit 0` 现在是 **auto**：有章节表就按每章 `maxStillFrames` 判，不是把判据关掉（见 §4）。
- 实测（2026-11-30T21:13+08:00，`manifest.json` 的 `finishedAt = 2026-11-30T13:13:35.808Z`）：**2352 帧 / 17 个镜头 / 16/16 切点可见 / 最长章节 510 帧（replay，上限 620）/ 最长静止段 22 帧（sim 章，预算 48）/ teaser 章最长静止 0 帧（原 13 帧）/ 0 黑帧 / 亮度均值 28.79**；
  母版 `out/v4/showcase-score.mp4` 32,007,736 B（sha256 `085b2c394398…`）、**−15.3 LUFS / −1.5 dBTP**。
- 人声版 `out/v4/showcase-voice.mp4`：32,012,761 B（sha256 `050aa84bf1da…`）、**−15.1 LUFS / −1.2 dBTP**；只换音频、不改画面（`narrate.py` 的 8 段都落在各自章节窗口内，混音 LRA 6.4）。
- 投放副本（crf26，为投放体积重编；32 MB 级母版只在 `out/`，被 gitignore）**不再入库**：本轮只保留
  16.8 s 发布片 `docs/media/reel-9x16.mp4`。以下是 2026-11-30 对三份投放副本的实测读数（写完即移除，
  路径只作历史记录，不是仓库内文件）：
  `docs/media/showcase-1080p.mp4` 13,754,464 B（1080×1920，sha `e98e9de650b1…`）、`docs/media/showcase.mp4` 7,511,723 B（720×1280，sha `74d767dacc86…`）、
  `docs/media/showcase-voice.mp4` 7,532,393 B（人声 720×1280，sha `755dd3b32d88…`；**不再是母版的逐字节副本**）。
- 两个新章的素材都是「每帧可对回真实文件」：
  建模的体积逐张来自 `v2-iso/steps.json`；仿真的 ASR 逐条来自 `stage-en/capture.json` 的 `results[]`；输入章的回执逐字段来自 `run-receipt.json`。

### 6.1 配套脚本（2026-11-30 新增，都在 `video/reel/` 下）

| 脚本 | 作用 | 命令 |
|---|---|---|
| `prepare-receipt.mjs` | 从一次真实运行的产物里抽「回执」，做**跨文件一致性校验**（器件/连接数、独立闸门、idea 是否同一跑，任一不一致退 1）；`--self-test` 6 个反例必须变红 | `node video/reel/prepare-receipt.mjs --check` |
| `check-glyphs.mjs` | **字体子集覆盖闸门**：`props.json` 里每个会上屏的非 ASCII 字符都必须在裁剪子集字体里，缺字退 1（渲染时静默回退系统字体、不报错，所以必须单独查） | `node video/reel/check-glyphs.mjs` |
| `narrate.py` | 8 段中文旁白：edge-tts 逐段合成 → 去首尾静音 → 按章节窗口断言 → 配乐闪避混音；`--check` 只度量不写盘 | `python video/reel/narrate.py --check` |

```
node video/reel/make-showcase.mjs                   # 全流程：准备两章素材 → 拼装 → 配乐 → 成片闸门
node video/reel/make-showcase.mjs --voice           # 额外产出人声版 showcase-voice.mp4
node video/reel/make-showcase.mjs --skip-prepare    # 素材已就绪，直接拼装
```

### 6.2 teaser 起点：按实测运动量选（`chooseTeaser()`）

原来 teaser 取 `assembly/manifest.json` 的 `teaseFrom: 285`（落在 E4 半透明段）。两个口径都量过、都在这里写清：源片 `assembly-chapter.mp4` 的 285–345 帧窗口 mean d1 = **0.00292**（270×480 灰度，全窗口 p50 = 0.00537，2026-11-30T21:47+08:00 复算）；旧成片里 teaser 章（帧 0–60，含渐变遮罩与进出淡入）在 1080p 上 mean d1 = **0.00208**（对抗审查量于旧母版，现已不可复现——旧母版被覆盖）。两者都不到全片中位数的一半。后果：在 **720p 投放版**上那段连续 **32 帧**几乎不动，直接撞 F3 分章预算（20 帧）。

现在由 `make-showcase.mjs` 的 `chooseTeaser()` 现算：把装配片缩到 **270×480 灰度**，算逐帧 mean-abs-diff（d1），取「60 帧窗口的 **p10** 最大」的起点。用 p10 不用均值：均值会被一两帧硬切拉高，掩盖中间冻住。终版选中 **from=19 / p10 d1=0.013138 / mean d1=0.019427**，写进 manifest 的 `teaser` 字段（含 `method` 与 `analysisSize`）。

结果：teaser 章最长连续静止帧 **13 → 0**（`manifest.metrics.chapterStill[teaser].worstStillRun = 0`）。复算口径：270×480 灰度逐帧差，全片中位数 d1=0.00535。

## 7. 已知限制（这一版明确没做的）

- **没有一帧是被人眼看过的**：本轮所有验收都是像素度量与容器读数（本机没有可用视觉模型）。
  审美的最终签收必须由人做——海报帧与 4 个比例就是给人看的。
- 发布片的前 8 个 take 仍是 2D SVG 板面 + CSS 3D 翻转；**第 9 个 take（354–474）是真 3D 转台**，
  用 EDA 自己导出的 OBJ 在离线 three.js 里渲成 120 帧贴进来（2D 与 3D 是两套几何，接缝处做了 6 帧淡入）。
- 配乐是程序化的（合成器音色），不是录制的配乐；它保证「同一份数据 → 同一段音乐」，不保证好听。
- 只在这一个 run（V5-20261130-094908）上端到端验证过；`make-reel --run` 支持别的 run，但没有实测第二个。
- 16:9 的亮度均值（18.3）明显低于 9:16（31.1）：横版里板子占比小、留白多，这是版式决定的，不是渲染错误。
  如果要横向发布，建议另做一版 16:9 的取景（把板子放大 15–20%）。

# v4（2026-11-30）· 数据源切 V6a

> 这一节只改**数据源**与**版式来源**：闸门判据、镜头数学、配乐算法一个字没动。
> v2 §5 里「run 钉死在 V5-20261130-094908」已被本节替换；其余 v2 记录是历史，保留原样。
> 2026-11-30T20:34 又重出了一版（新增 input 章、闸门从 11 条修到 14 条并修硬 F3、加人声版）：
> §4 的闸门表与 §6 的章节表/读数**已按重出更新**，旧读数不再保留；四画幅发布片（§3）本轮没有重跑。
> 2026-11-30T21:13 再出终版（teaser 起点改为按实测运动量选、投放副本改 crf26、`check-film.py` 加 `--content-master`）：
> §4 / §6 的读数按终版 manifest 刷新，teaser 章静止帧 13 → 0。

## 1. 为什么切：2D 段和 3D 段原本是两块不同的板

- 2D 段的 props 是 `esp32s3-wireless-mic-v5.json` = **V5 设计**（28 器件 / 115 连接 / 66 网）。
- 3D 转台段用的 `video/reel/3d/board.obj`（实测 27,647 个顶点，bbox **32.995 × 100.614 × 4.997 mm**，
  含天线悬出 6.63）与外壳 STL 都是 **V6a 设计**。
- 于是片子里前 8 个 take 是 V5、第 9 个 take 是 V6a。切成 V6a 后「2D 板 = 3D 转台 = 外壳」是同一块板。

| 读数 | 旧（V5） | 新（V6a） |
|---|---|---|
| props | `esp32s3-wireless-mic-v5.json` | `esp32s3-wireless-mic-v6a-v4.json`（sha256 `592de1b89655…`） |
| run | ESP32S3_Wireless_Mic_V5-20261130-094908 | ESP32S3_Wireless_Mic_V6a_V4-20261129-173039 |
| `board.bbox`（JSON；板框 GKO 外轮廓，不是全图元） | [0, −93.98, 33.02, 0] | [0, −93.98, 33.02, 0] |
| `widthMm × heightMm` | 33.02 × 93.98 | 33.02 × 93.98 |
| 3D `board.obj` bbox | —（转台素材本来就只有 V6a） | 32.995 × 100.614 × 4.997（天线悬出 6.63 只在 3D 里，Gerber 2D 几何不含） |
| 器件 / 连接 / 网 / 有铜网 | 28 / 115 / 66 / 27 | 36 / 135 / 68 / 29 |
| 走线 / 合并折线 / 过孔 | 538 / 186 / 101 | 599 / 209 / 107 |
| `geometryHash` | `390886a8454e74f6`（同一 run 重算，非旧 manifest 抄写） | **`9ab17ffe3ab23818`**（2 次提取一致，`shippedMatchesFresh: true`） |

两块板的**板框尺寸相同**，差别是设计版本（V6a 多了天线等器件）。所以这次切换改的是「画的是哪块板」，
不是「板子画多大」。

## 2. 版式改为按数据算宽高比（`src/lib/layout.js`）

- 原状：`BOARD_ASPECT = 33.02 / 93.98` 写死 V5 的比例，`boardBox(lay)` 用它反推宽度。
- 现在：`boardAspect(index) = index.W / index.H`，`boardBox(lay, index)`；`BoardReel.jsx` 调用处同步传 `index`。
  四档 `boardH` **保持原值**（9x16 1230 / 16x9 900 / 1x1 800 / 4x5 1010），只让宽度跟着数据走。
- 取 `index.W/H` 而不是 `board.widthMm/heightMm`：两者这块板同值（33.02/93.98）；取 `index.W/H` 是因为
  `index` 就是 `viewBox="0 0 W H"` 的来源，版式与渲染坐标系严格同源（`W/H` 由 `board.bbox` 反推）。
- 不用 3D 的 100.614：3D 只用于转台段（`TURNTABLE_ASPECT` 是另一套框）；2D 段画的是 Gerber 几何，
  实测 V6a 的 outline ∪ copper ∪ pads ∪ components **全部落在 33.02×93.98 内（越界图元 0 个）**，
  用板框不裁切；用 100.614 反而把 2D 板压窄 6.6%。
- 本板切换前后比例都是 0.351351，所以画面尺寸零变化（9x16 的 box = 432.16×1230 px，与改前一致）。
  这条改动是**防御性**的：以后换一块长宽比不同的板，不用改代码。

## 3. 四画幅实测读数（2026-11-30T15:49–15:53+08:00 一次完整跑，`make-reel.mjs` exit 0）

| 比例 | 分辨率 | 帧/时长 | 成片字节 | 镜头 | 切点可见 | 最长镜头 | 死气 | 响度 | 真峰值 | 亮度均值 | 海报帧 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 9x16 | 1080×1920 | 504 / 16.8 s | 9,507,365 | 10 | 8/8 | 66 | 0 | −13.9 LUFS | −1.4 dBTP | 25.78 | @489 |
| 16x9 | 1920×1080 | 同上 | 6,139,281 | 10 | 8/8 | 66 | 0 | −13.9 LUFS | −1.4 dBTP | 15.70 | @489 |
| 1x1 | 1080×1080 | 同上 | 5,541,361 | 10 | 8/8 | 66 | 0 | −13.9 LUFS | −1.4 dBTP | 20.33 | @489 |
| 4x5 | 1080×1350 | 同上 | 7,409,376 | 10 | 8/8 | 66 | 0 | −13.9 LUFS | −1.4 dBTP | 23.81 | @489 |

- 四个比例 `check-film.py` 逐个单独重跑均 **exit 0**：0 黑帧、死气 0 帧、末 15 帧位移 0.0000、
  8/8 设计切点在画面里可见（`F4-cuts`）、F1/F4/F5/F6 全绿；帧数 504 == `timeline.totalFrames`。
  > 注意：「死气 0 帧」是**旧版 F3** 的读数。2026-11-30 的对抗审查证明旧 F3 结构性恒绿（见 §4），
  > 所以这一列的绝对值不可信；总演示片已按分章预算重测，读数见 §6。四个比例的发布片没有用修复版重跑。
- 与 v2 的差别要说明：v2 的 16x9/1x1/4x5 死气是 15/15/14 帧，本版四档都是 **0**——因为 V6a 器件更多
  （36 vs 28）、有铜网更多（29 vs 27），画面在同一段里变化更大；不是把 F3 阈值放宽了（判据一个字没改）。
- 响度：配乐 29 个网络点（V5 是 27），wav 实测 −13.9 LUFS / −1.5 dBTP；混流后成片 −13.9 LUFS / −1.4 dBTP
  （目标 −15 ±1.5，合格）。**闸门没改阈值**，`--static-ok 474-504` 只是按 timeline 申报「收尾海报段故意停住」，
  这是 v2 就有的做法（见 §4），不是放松。实测**不传** `--static-ok` 时 9x16 也 exit 0（死气 2 帧，
  因为收尾段标题淡入本身有运动），两种调用都不需要改判据。
- `check-reel.mjs` 独立重跑 exit 0：归属 100%（分母 599 条走线）、29 个网络有铜、209 条折线、
  确定性 2 次提取哈希一致。

## 4. 复现（四画幅逐个过闸门的命令）

```powershell
# 前置：node / ffmpeg / ffprobe / python 在 PATH 上（本仓库 test/dev-path-scan.mjs 禁止把本机目录写进文件，这里不示例路径）
node video/reel/make-reel.mjs                    # 提取 → 数据闸门 → 配乐 → 4 比例渲染 → 混音 → 海报 → 成片闸门
node video/reel/check-reel.mjs --file video/public/reel/esp32s3-wireless-mic-v6a-v4.json
node video/reel/shots.mjs --props video/public/reel/esp32s3-wireless-mic-v6a-v4.json
python video/reel/check-film.py --video video/reel/out/v2/reel-9x16-score.mp4 `
  --props video/public/reel/esp32s3-wireless-mic-v6a-v4.json `
  --shots video/reel/out/v2/shots.json --lufs -15 --static-ok 474-504 --json
```

## 5. 这一版明确没做的 / 交回时要说清的

- **旧 V5 成片的 mp4 在 `out/v2/reel-<tag>[-score].mp4` 同名路径被覆盖**（`make-reel.mjs` 的产物名固定，
  `out/` 又不入库）。V5 的 JSON（`esp32s3-wireless-mic-v5.json`）与 wav 原样保留，V5 的无配乐四画幅
  也还在 `video/reel/out/PcbReel-*.mp4`；需要旧片可用 `--run out/ESP32S3_Wireless_Mic_V5-20261130-094908` 重生成。
- `video/package.json` 里 4 条 `reel:render:*` npm 脚本仍指向 V5 的 props（不在本次写范围）；默认入口
  `make-reel.mjs` 已是 V6a，所以「默认产物是 V6a」成立，但这几条脚本没跟。
- 本次仍**没有一帧被人眼看**：全部结论来自像素度量与容器读数（本机无视觉模型）。
- 改动只落在 `video/reel/**` 与 `video/public/reel/**`；`test/dev-path-scan.mjs` 的既有 102 处功能级命中
  （41 个文件，2026-11-30T15:5x 实测）**不包含**本次改动的任何文件，不是本轮引入的。
