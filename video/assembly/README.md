# 外壳 + 装配章 · 确定性帧序列（pcb-auto/video/assembly）

「ESP32-S3 无线麦克风 PCB 装进定制外壳」这一章的**可复现 3D 帧序列 + 成片 + 验收闸门**。
给总片（Lead）剪字幕与片头 hook 用：帧号由 `manifest.json` 的 `marks` 给，不靠猜。

- 数据源不是手工示意模型：线路板是 JLCEDA 导出的 OBJ（57,413 三角面），外壳是 SolidWorks
  导出的 STL（5,346 面，37.22 × 104.81 × 12.20 mm）。
- 帧序列是**逐帧确定性**的：每一帧 `window.setEditTime(f)` → 等 `window.__lastFrameDone`
  → `screenshot()`。不录屏（本机 WebGL 是 SwiftShader 软件光栅化，CDP 录屏会让页面
  `performance.now()` 停顿 3–20 s，时间轴对不上）。
- 一切结论来自像素度量与断言，**没有一张图是「目视通过」的**（本切片作者无图像输入）。

## 交付物

| 文件 | 是什么 | 大小 / 指纹 |
|---|---|---|
| `assembly-scene.html` | 确定性场景源（离线 three.js r169，单页） | 46,674 B · sha256 `c65b88e7323e2d0e…` |
| `capture-assembly.py` | Playwright 逐帧抓帧 + manifest + ffmpeg 编码/封面 | — |
| `check-assembly.mjs` | 零依赖 Node 闸门（0 通过 / 1 发现失败 / 2 环境缺失） | — |
| `manifest.json` | 帧数 / 每帧 sha256 / 每帧机位读数 / `marks` / `editor` / 资产 sha256 / 实测读数 | — |
| `assembly-chapter.mp4` | 成片 1080×1920 · 30 fps · 13.0 s · 390 帧 · **无声轨** | 4,135,911 B · sha256 `66c49a49f33c50b3…` |
| `cover-xray.png` | 1080×1920 封面（E4 透明段中段，帧 285） | 1,117,735 B · sha256 `d3d59fbd…` |
| `cover-exploded.png` | 1080×1920 封面（E1 分解段中段，帧 45） | 881,620 B · sha256 `ed4f704f…` |
| `assembly-chapter-cover.png` | 与 `cover-xray.png` **同帧同字节**（旧名，保留兼容） | 同 `cover-xray.png` |
| `frames/f0000…f0389.png` | 720×1280 逐帧 PNG（不入库，`.gitignore` 已排） | 390 张 / 150.1 MB |
| `evidence/` | 确定性重抓对照 + X-ray A/B 取证图（不入库） | 5 张 |

> 总片请用 `assembly-chapter.mp4`（1080×1920 已上采样、bt709/tv），不要直接掐 `frames/`
> —— 那是 720×1280 的中间物。

## 0. 排版用 `marks`（帧号整数，相对本章 0..389，30 fps）

```json
"marks": { "e1From": 0, "e2From": 90, "e3From": 150, "e4From": 240, "e5From": 330, "teaseFrom": 285 }
```

| mark | 帧 | 时刻 | 用它做什么 |
|---|---|---|---|
| `e1From` | 0 | 0.00 s | 分解转圈开始 |
| `e2From` | 90 | 3.00 s | 合拢开始 |
| `e3From` | 150 | 5.00 s | 装配态转圈开始 |
| `e4From` | 240 | 8.00 s | 前壳透明 X-ray 开始 |
| `e5From` | 330 | 11.00 s | 恢复实体 / 成品开始 |
| `teaseFrom` | 285 | 9.50 s | 片头 hook：E4 中段，板在壳里、开孔透出器件 |

`manifest.json` 同时给 `frames`=390、`width`=1080、`height`=1920、`fps`=30，
以及 `editor`（每段的实际帧区间 + 起始/结束机位 + 透明度 + 转角 + 爆开位移），
总片渲染端按 `marks` 切字幕即可。

## 1. 复用了哪份已验证场景

`manifest.json.assets["source-scene …"]`：

```
esp32s3-mic-sim/boards/mic-v5/assembly.html
sha256 6f6fe149a30c5da8015d717ea602db55d77d568c4945386a9a338a0924a43660   （只读，未改一个字节）
```

那份页面上**已经验证过**、本切片直接受益的三件事：

1. 板与壳的相对位姿来自真实几何（外壳规格「板内坐标 + 2.1 = 外壳坐标」，镜像 `scale(1,-1,1)`
   + 翻绕序后 6 个开孔射线全命中板）；
2. 逐帧 `setTime(t)` → `screenshot()` 的时间轴是确定的；
3. 渲染预算（SwiftShader 下 540×960 约 48 fps，720×1280 约 14.4 fps）。

**改了哪些**（几何/材质/对位逻辑一行没动）：

- 时间轴从「秒」换成**帧号纯函数** `window.setEditTime(f)`（f = 0..389）；
- 静态分解改成**绕 Y 轴连续转台**（E1 340°、E3 270°、E4 摆到正向、E5 缓转 8°）；
- 相机关键帧改按帧号排，E4 抬到俯视 35.5°；
- 删掉页面里**所有文字层**（标题 / 参数条 / 部位标签 / 阶段角标）—— 字幕由总片叠加，
  页面写字会和总片字体（子集字体）不一致；
- 加 `window.__lastFrameDone` 就绪标志（抓帧不赌 `wait_for_timeout`）、
  `__editPose(f)` / `__editKeypoints()` / `__editMeta()` / `__editGaps(f)`（供 manifest 落盘）；
- `__asmProbe()` 增加「探针前把转台转回 0、爆开位移复位」—— 否则在 `setEditTime` 之后
  打射线，坐标已被转走。

输入资产指纹（`manifest.json.assets`，均为实测 sha256）：

| 资产 | sha256 |
|---|---|
| `esp32s3-mic-sim/vendor/board/board.obj` | `00893a019605f2c5cc57eaf12b8dd639a4f27c56f7744a9f2d8ed0aa2476f78d` |
| `esp32s3-mic-sim/vendor/board/board.mtl` | `abd4299273403f42dea45de1a5d67aae6d999fc34840d9c98caafcbf0bdb5a49` |
| `esp32s3-mic-sim/video-material/assembly/mic-shell.stl` | `8e28c42d43df33c6ca54b27272d38af5706ffa14ccdecb270d6bd3c09fdbe7b0` |
| `esp32s3-mic-sim/vendor/three/lib/build/three.module.js` | `0a3368c165eea773490aec7b77c22de70e3eac288503409256fdbf4d12578416` |

> `board.obj` 的 sha256 与 `esp32s3-mic-sim/video-material/assembly/assembly-report.md` §2
> 记录的 `4F2B92F8…` **不一致**。本目录记录的是本次实际读到的那份；只读目录不能改，
> 也没有追查差异来源。几何侧没有受影响：bbox 32.99×100.61×5.00、57,413 面、
> 开孔探针 6/6 全部与报告一致。

## 2. 时间轴 E1–E5（帧号 / 实测读数，取自 `manifest.editor`）

| 段 | 帧区间 | 秒 | 内容 | 实测（帧号实测值，非标称） |
|---|---|---|---|---|
| **E1** 分解转圈 | 0–89（90 帧） | 0–3.0 | 三件爆开 + 绕 Y 轴匀速转 | 前壳 +Y/+Z、后壳 −Y/−Z、PCB 居中；合成位移 42.19 mm，相邻件最小间隙 **32.023 mm**；转角 0 → 336.222°（设计 340°，90 帧内只量到 89 帧的差）；每帧 3.777–3.778°（匀速）；机位 el 11.75°→12.89°、R 402→386 |
| **E2** 合拢 | 90–149（60 帧） | 3.0–5.0 | 三段 cubic easing，后壳先起、前壳稍慢 | 位移 42.19 → 0 mm（单调不增，末帧 0）；**PCB 位移全程 0**；转台静止（340° 不变） |
| **E3** 装配态转圈 | 150–239（90 帧） | 5.0–8.0 | 整体再绕 Y 轴匀速转 | 340° → 607° = **267°**（设计 270°）；R 344→312 |
| **E4** 前壳透明 X-ray | 240–329（90 帧） | 8.0–11.0 | 前壳 opacity 1→0.15，机位抬到俯视 | opacity **1 → 0.15**（帧 240→270 线性 ease，270–329 保持）；转角 610°→720°（把正面摆到相机，见 §7-9）；俯视 **32.93°（中段）/ 35.52°（末段）**，R 312→292 |
| **E5** 恢复实体 + 成品 | 330–389（60 帧） | 11.0–13.0 | 透明度回 1.0，回 3/4 机位 push-in | opacity **0.15 → 1.0**；R **292 → 268.05**（push-in）；el 35.52° → 12.32°；转角 720° → 727.867°（缓转 8°） |

转台参数（`manifest.timelineSpec.rotationDeg`）：
`e1=340°, e3=270°, e4Swing=110°, e5=8°`，累计 `frontRotDeg=720°`（= 正面朝相机）。

## 3. 怎么跑（工具从 PATH / 环境变量找，脚本里不写本机路径）

```bash
# 在本仓库根（pcb-auto/）下：
python video/assembly/capture-assembly.py                 # 390 帧 + 编码 + 封面（约 1.5–2.5 分钟）
python video/assembly/capture-assembly.py --encode-only    # 只重编码（改编码参数时用，约 5 秒）
python video/assembly/capture-assembly.py --frames 8 --buf 360x640 --out _probe   # 通路上小样
python video/assembly/capture-assembly.py --grab 0,45,285  # 只抓指定帧（调阈值/取证）

node video/assembly/check-assembly.mjs --dir video/assembly
node video/assembly/check-assembly.mjs --dir video/assembly --self-test

ffprobe -v error -show_entries stream=width,height,r_frame_rate,nb_frames,pix_fmt,color_range \
  -of json video/assembly/assembly-chapter.mp4
```

环境变量：

- `ASSEMBLY_SIM_DIR` — `esp32s3-mic-sim/` 的位置。默认按脚本位置推 `../../../esp32s3-mic-sim`
  （本目录是 `pcb-auto/video/assembly`，所以默认就是仓库外的兄弟目录）。
- `ASSEMBLY_FFMPEG` / `ASSEMBLY_FFPROBE` — 显式指定 ffmpeg / ffprobe；不设就从 PATH 找。
- Python 侧需要 `playwright`（含 Chromium）+ `PIL` + `numpy`。

抓帧页面的静态服务由脚本自己起（`127.0.0.1:0` 随机端口，同源映射 `/vendor/` 与
`/video-material/` 到 `esp32s3-mic-sim`，其余到本目录），用完即关，**不占用 8940 端口、
不依赖外部静态服务在跑**。

## 4. 实测（分母 + 时刻都在这里）

抓帧窗口（`manifest.captureWindow`）：**2026-11-30T16:04:57+08:00 → 16:06:38+08:00**，
390 帧 **94.72 s**，**0.2429 s/帧**（分母 390 帧），PNG 合计 150.1 MB（726 KB/帧 → 380–411 KB/帧）。
渲染缓冲 = 视口 **720×1280**，`antialias:false`，SwiftShader 软件光栅化；成片用 ffmpeg
`scale=1080:1920:flags=lanczos` 上采样 1.5×（不是最近邻）。
编码（`--encode-only`）：**2026-11-30T16:09:35+08:00**，4.75 s，4,135,911 B。

| 读数 | 量法 | 分母 | 实测 | 阈值 |
|---|---|---|---|---|
| 黑帧 | 整帧 8bit 灰度均值 | 全部 390 帧 | min **21.36** / max **60.21** | ≥ 6/255 |
| 死气 | 与 **6 帧前**的平均灰度差 ÷ 255 | 384 帧（前 6 帧无参照） | < 0.006 的有 **47/390** 帧，最长连续 **10 帧**（第 364 帧起） | 连续段 ≤ 20 帧 |
| E3 段 | 段内逐帧均值 / 结构能量均值 | 90 帧（150–239） | mean **29.27**，energy **0.6506** | — |
| E4 段 | 同上 | 90 帧（240–329） | mean **41.25**，energy **2.2868** | — |
| E4 vs E3 | Δ均值 / 能量比 | 两段各 90 帧 | Δmean **11.98**，energyRatio **3.515** | Δ ≥ 2.0 且 比 ≥ 1.10 |
| **X-ray 同帧 A/B** | 同一帧（285）、**只改前壳不透明度**（0.15 vs 强制 1.0） | 各 1 帧 | 实体 mean **54.66** energy **0.930** → X-ray mean **47.86** energy **2.298**；能量比 **2.468**，Δmean **6.80** | 能量比 ≥ 1.35 且 Δmean ≥ 2.0 |
| **开孔区细节** | 圆盘内平均 \|Laplacian\|（1px 步长，8bit） | **5 个开孔 / 6 个实体壳对照区** | SW1 **24.61** · SW2 **27.09** · SW3 **20.05** · U4 **9.88** · D1 **22.33**；对照 C1 0.20 · C2 8.44 · C3 0.53 · C4 17.47 · C5 0.77 · C6 8.68。孔中位数 **22.33** / 对照中位数 **4.60** = **4.853**；≥ 2× 对照的孔 **5/5** | 孔中位数 ≥ 10 且 比 ≥ 2.5 且 ≥ 4/5 孔达标 |
| 确定性 | 同一 `setEditTime(f)` 重抓 PNG sha256 逐字节比较 | 2 帧（45、285） | 两帧首抓 = 重抓（`d861fa8b…` / `1738cce5…`） | 必须完全相同 |
| 开孔对位 | `__asmProbe()` 射线：打穿开孔则先撞板 | 6 个开孔 | **6/6** 全命中 board（见 §6） | 6/6 |
| 爆开间隙 | 三件包围盒逐轴间隙取最大轴（装配局部坐标） | 2 对相邻件 | 前壳↔板 **32.023 mm**（Z 向）、板↔后壳 **34.98 mm** | ≥ 8 mm |
| 成片参数 | ffprobe | — | 1080×1920 · `30/1` fps · 390 帧 · yuv420p · **tv** · bt709（space/primaries/transfer 三项都在文件里）· h264 High@5.0 · 13.000 s · **0 条音轨** | 见 §5 |

**为什么 E4「透明生效」要用同帧 A/B 而不是只看段间差**：E4 与 E3 的机位、转角都不同，
「段间读数不同」可以被机位变化白送。同帧 A/B 把机位、帧号、几何全部锁死，
**唯一变量是前壳不透明度**，所以能量比 2.468 只可能来自透明。

## 5. 闸门判据（12 条，`check-assembly.mjs`）

每条都能独立失败；`--self-test` 会从真实读数里造 4 类坏读数，验证闸门真的会红。

| # | 规则 id | 量什么 | 分母 / 口径 |
|---|---|---|---|
| 1 | `manifest-shape` | `schema` / `frames` / `width` / `height` / `fps` / `marks`（6 个整数、递增、teaseFrom 在 E4 内）/ `editor`（E1–E5 + 机位 + 透明度）/ `probe` 6/6 / `explodeGaps.minGap ≥ 8` | — |
| 2 | `frame-count` | manifest.frames = 磁盘帧数 = mp4 `nb_frames` = 实际解码帧数；文件名 `f0000…f0389` 连续 | 4 个来源互相对账 |
| 3 | `frame-integrity` | 每张 PNG 的 sha256 与 manifest 对账 + IHDR 尺寸 = 720×1280 | 390 帧 |
| 4 | `mp4-props` | 1080×1920 / 30 fps / yuv420p / color_range=tv / space=primaries=transfer=bt709 / 无音轨 / 时长 ±0.25 s | 1 条视频流 |
| 5 | `no-black-frame` | 整帧均值 ≥ 6/255 | 390 帧 |
| 6 | `no-dead-air` | 与 6 帧前平均差 < 0.006 的**连续段** ≤ 20 帧 | 384 帧（前 6 帧无参照） |
| 7 | `e4-vs-e3-differs` | E4 段 vs E3 段：Δ均值 ≥ 2.0 且 能量比 ≥ 1.10 | 各 90 帧 |
| 8 | `e4-xray-ab` | manifest 里的同帧 A/B：能量比 ≥ 1.35 且 Δmean ≥ 2.0，且 A/B 帧 = `teaseFrom` | 1 帧两版 |
| 9 | `e4-openings-detailed` | 5 个开孔圆盘细节中位数 ≥ 10；≥ 2.5× 对照中位数；≥ 4/5 孔 ≥ 2× 对照 | **5 孔 / 6 对照区** |
| 10 | `deterministic-recapture` | 2 帧首抓/重抓 sha256 相同 | 2 帧 |
| 11 | `timeline-invariants` | E1 转角 ∈[300,360] 且逐帧差恒速；E1 sepDist ≥ 8；E2 位移单调归零、转台静止、PCB 全程位移 0；E3 转角 ∈[240,300]；E4 1→0.15 且俯视 30–40°；E5 回 1.0 且 R 变小（push-in） | 390 帧逐帧读数 |
| 12 | `covers` | 3 张封面都是 1080×1920，sha256 与 manifest 一致，取帧号 = `teaseFrom` / E1 中段 45 | 3 张 |

`--self-test` 挖的 4 个坑（都必须被抓到，同时真实样本必须绿）：

| 坏读数 | 期望被抓到的规则 | 实测 |
|---|---|---|
| 第 100 帧整帧均值 0.5（黑帧） | `no-black-frame` | PASS |
| 全程 motion = 0（整段静止） | `no-dead-air` | PASS |
| `manifest.frames` −1（帧数不符） | `frame-count` | PASS |
| E4 段读数 = E3、A/B 比 = 1、开孔细节 = 对照（透明没生效） | `e4-vs-e3-differs` + `e4-xray-ab` + `e4-openings-detailed` | PASS |

闸门退出码（仓库契约）：`0` 通过 / `1` 发现失败 / `2` 环境或输入缺失（缺 manifest、
缺 ffmpeg、缺 mp4）。**只读**：不写任何文件。

## 6. 对位证据：`__asmProbe()` 原始输出（6/6）

`manifest.json.probe` 原样（射线起点在装配位姿、转台复位后打）：

```json
{"ok": 6, "total": 6, "rows": [
 {"name":"SW1 按键孔","expect":"board","hit":"board","dist":39.07,"point":[-8.92,27.75,0.93]},
 {"name":"SW2 按键孔","expect":"board","hit":"board","dist":39.07,"point":[0,27.75,0.93]},
 {"name":"SW3 按键孔","expect":"board","hit":"board","dist":39.07,"point":[8.91,27.75,0.93]},
 {"name":"U4 麦克风孔","expect":"board","hit":"board","dist":41.12,"point":[0,45.23,-1.12]},
 {"name":"D1 LED 孔","expect":"board","hit":"board","dist":40.26,"point":[8.89,45.23,-0.26]},
 {"name":"USB-C 开口","expect":"board","hit":"board","dist":36.32,"point":[-13.68,44.72,-0.07]}
], "at": "assembled pose (E3/E5 静止姿态)"}
```

页面加载即打印同一段；`capture-assembly.py` 在开孔不是 6/6 时**拒绝继续抓帧**（exit 1），
避免把「几何/镜像回归」拍成一条看起来正常的片子。

## 7. 已知偏差（前 7 条照抄来源报告；8 起是本切片新增）

1. **剖视是半透明 X-ray，不是真剖切**（没有封盖切面）。真剖切需要给切面做 capping 几何。
2. **外壳 STL 焊接后是一个连通实体**（连通分量 = 1），页面按 z=4.3 分型面把三角形切成
   前后壳（前 3,870 面 / 后 1,476 面）。真实装配是两个独立实体；该切法在分型面处没有间隙，
   靠前后壳两色 + 棱线遮住接缝。
3. **板底比支撑筋顶低 0.12 mm**（故意下沉，避免板底与筋顶共面导致 z-fighting）。
4. **USB-C 开口与 USB1 不同心**：开口中心 y=8.38，连接器坐标 +2.1 = 7.688，偏 **0.69 mm**。
   开口 9.0×3.5 包得住连接器，但严格说不同心。
5. **没有阴影 / 环境光遮蔽**（软件渲染不开 shadow map），靠 4 盏方向光 + 棱线分层。
6. **没有做任何干涉校核**：没有量过板上的器件与内腔/筋/孔壁的间隙，也没有做过装配可行性
   分析。**「没有干涉校核」不等于「干涉通过」。**
7. **从未制造**：两个 3D 数据源都是 CAD 模型，这一章是渲染出来的，没有实物。
8. **前后壳两色（象牙白 + 石墨灰）是视觉设计**，不是零件真实配色；几何未改动。
9. **E1 的「竖直爆开」是合成方向**：前壳 +Y 22 mm / +Z 36 mm，后壳对称反向，PCB 居中不动
   —— 合成位移 42.19 mm，屏幕上呈「竖直分层 + 沿装配轴外扩」。不是纯单轴爆开。
10. **E4 开头有一段 110° 转台摆动**（610°→720°，帧 240–278，`smooth` 减速）：
    E1(340°) + E3(270°) = 610° 停在**背面**，不前摆 110° 就会透过背面看，看不到前壳上的
    3 个按键孔 / 声孔 / LED 孔。这个摆动是刻意加的，不是穿帮。
11. **成片是 720×1280 渲染上采样 1.5× 到 1080×1920**（ffmpeg lanczos）。不是原生 1080p。
12. **`board.obj` 的 sha256 与来源报告 §2 记录不一致**（见 §1 脚注），未追查。
13. 页面里刻意**没有任何文字**（标题/参数/标签都没画），字幕由总片叠加。

## 8. 失败模式（这些会让闸门红，或让脚本明确失败）

| 现象 | 原因 | 现在的行为 |
|---|---|---|
| 页面 `__asm.error` / WebGL 起不来 | SwiftShader 不可用、Chromium 参数被改 | `capture-assembly.py` exit 2，不产出半成品 |
| 开孔探针 ≠ 6/6 | OBJ/STL 资产换了、镜像/定向回归 | **拒绝抓帧**，exit 1（不会拍出一条对位错的片子） |
| 某帧三次抓不到 | 页面卡住 / 截图超时 | 记帧号进 `manifest.failures.frames` 并 exit 1，已抓的帧保留 |
| 重抓 sha256 不同 | 页面里混进了时钟/随机（例如 `performance.now()` 驱动） | `determinism.ok=false`，闸门 exit 1 |
| mp4 掉帧 / 分辨率不对 / yuv444 / 有音轨 | 编码参数漂了 | `mp4-props` / `frame-count` 红 |
| E4 忘了改透明度、或相机没抬起来 | 时间轴回归 | `e4-xray-ab` / `e4-vs-e3-differs` / `timeline-invariants` 红 |
| 整段静止或黑屏 | 渲染没生效、帧被清空 | `no-dead-air` / `no-black-frame` 红 |
| 缺 ffmpeg / ffprobe / manifest / mp4 | 环境缺件 | 闸门 exit 2（不当成数据错） |

## 9. 本切片没做的事

- 没做干涉/装配可行性校核（见 §7-6）。
- 没有制造、没有实物照片；全部是 CAD 几何渲染。
- 没有加字幕/配乐/片头：本章只出画面，字幕与 hook 由总片按 `marks` 叠加（`cover-xray.png`
  可直接当片头帧）。
- 没有对 E4 透明效果做「人眼确认」；上面所有结论都来自像素度量（本切片作者无图像输入）。
- 没有动 `esp32s3-mic-sim/**`（只读）、`video/reel/**`、`pcb-auto/README.md`、`docs/**`。

## 10. 仓库级闸门的两条测量（2026-11-30T16:11+08:00，本机）

- `node test/syntax-gate.mjs` → **PASS**（425 个有可检语法的文件全部通过，14 个 WARN；
  本目录的 `.mjs`/`.py`/`.html` 都在其中）。
- `node test/dev-path-scan.mjs` → **FAIL（与本章无关）**：功能级 102 处命中全部来自
  `video/scripts/**`（86）与 `video/PRODUCTION-KIT.md`（13）等**别的目录**；
  `video/assembly/**` 命中 **0 处**（本切片没有引入任何本机绝对路径）。
