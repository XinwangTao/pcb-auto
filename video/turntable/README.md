# 3D 板子环绕镜头（turntable）帧序列

**这是什么**：把 `pcb-auto/video/out/mic-board-3d/` 那份既有的 **ESP32-S3 无线麦克风 V6a 板 3D 重建**
变成一段**确定性环绕镜头**——60 帧、1080×1350、纯软件 WebGL 渲染，供发布片当 3D 镜头用。
它不是重画板子：几何、纹理、材质、灯光全部复用那份重建，本目录只加「参数驱动的相机」和一套可失败的闸门。

实测（2026-11-30T11:07:01+08:00 → 11:08:27+08:00，60/60 帧，1080×1350）：
**每帧 1.025 s（中位，n=60；min 0.871 / max 2.276 首帧含着色器编译）**，渲染合计 **61.76 s**，
整条命令 **84.49 s** 出齐 PNG + manifest + stats + preview。板占画面 **15.90%–17.73%**（几何）/ **15.88%–17.78%**（像素）。

## 1. 复用的 3D 重建（只读，未修改）

| 资产 | 来源 | sha256_16 | 用途 |
|---|---|---|---|
| 场景页 | `video/out/mic-board-3d/scene.html` | `90b82ba6bb32fe2d` | **被复制**成 `scene-orbit.html` 的基底（sha 钉在页面里，渲染时校验） |
| 器件级 OBJ | `video/out/mic-board-3d/board-classified.obj` | `b50d012791bbc8ad` | 57,413 面 / 30 材料的装配体 |
| 材料表 | `video/out/mic-board-3d/materials.json` | `d66da496819c8de4` | 30 → 25 种渲染角色 |
| 板面纹理 | `video/out/mic-board-3d/textures/top-{color,rough,metal,normal}.png` | `866b027e…` / `a1d16683…` / `ab402151…` / `161fd850…` | 真实走线/丝印/法线 |
| three.js | `esp32s3-mic-sim/vendor/three`（r169） | `0a3368c1…`（module）/ `d7623bf8…`（OBJLoader） | 场景与 OBJ 加载 |

`scene-orbit.html` 与源页的差别只有三类：① 资产 URL 指回 `../out/mic-board-3d/`（**不复制资产**）；
② 新增 `__setCamera` / `__renderFrame` / `__measureCoverage` / `__frameInfo` 相机 API；
③ 源页的 `__sceneReady` / `__renderView` / `__sceneInfo` 行为保持原样（`__renderView` 仍是原三张构图，
可用 `scene-orbit.html?view=hero` 回归）。**不准**加随时间变化的噪声/颗粒：片子里帧间闪烁就是这么来的。

**回归实测**（2026-11-30T11:11:42–11:11:49 +08:00）：同一台浏览器、同样 1280×800，对源 `scene.html`
与新页各调一次 `__renderView('hero',1280,800)` 截图——两张 PNG 的 sha256 **完全相同**
（`6e1060e6b526fc698fd7e287…`），`__sceneInfo` 的 objFaces 57,413 / meshes 1 / materials 30 / three r169 /
bbox 也逐项一致，0 个 pageerror。即：**加相机 API 没有动原渲染路径**。

## 2. 相机曲线（唯一真源在 `render-orbit.py` 的 `CURVE`）

`t = i / (frames-1)`（i = 帧号），全部线性、无随机、无时钟：

| 参数 | 起点 | 终点 | 说明 |
|---|---|---|---|
| `azimuthDeg` | 138.000° | 438.000°（=78.000°） | **300° 扫过**（每帧 5.0847°，n=60）；不回环，末帧不是首帧的复制 |
| `elevationDeg` | 48.000° | 54.000° | 轻微抬升（crane-up） |
| `distanceScale` | 1.000 | 0.980 | 2% push-in；绝对距离 = 拟合距离 × 该系数 |
| `fovDeg` | 30 | 30 | 固定 |
| `targetZmm` / `rollDeg` | 0 / 0 | 0 / 0 | 板居中，不滚转 |
| `exposure` | 1.02 | 1.02 | 随方位角转的主/补/轮廓光（沿用源场景的三灯 + PMREM 环境） |

**距离不是硬编码的**：`scene-orbit.html` 在 (宽, 高, fov) 上解一次拟合距离——把板包围盒 8 个角点
投影到相机，**在整个 360° 上每 5° 采样一次（72 个方位）**，取任何方位都不裁切的最大距离
（边距：半画面宽 96% / 高 92%，拟合仰角取曲线最高值 54°）。本机 n=60 下解得 **262.51 mm**（末帧 257.26 mm）。
只拟合一个方位是不够的：3:1 长板的投影宽度随方位角从 100.6 mm 摆到 33 mm，只拟合一个方位会在别的方位出框。

### 为什么仰角是 48–54°，不是任务书写的 28–34°

同一份脚本、同一分辨率（1080×1350，4 帧探针，测量方式相同），只改仰角：

| 仰角曲线 | 板面积/画面（几何投影） | 板像素覆盖（对照「隐藏板子」的同机位参考帧） |
|---|---|---|
| 28°→34°（任务书原值，`--elevation 28:34` 可复现） | **10.13%–12.24%**（4/4 帧） | **10.86%–12.79%**（4/4 帧） |
| 48°→54°（默认） | **15.90%–17.73%**（60/60 帧） | **15.88%–17.78%**（60/60 帧） |

原因：板是 33.02 × 93.98 mm（含天线悬出 100.61 mm）的 3:1 长条，在 4:5 竖幅里**帧宽由 100.6 mm 的长度决定**；
仰角 28° 时顶面被透视压到 `sin(28°)=0.47`，面积只到 10–12%，低于任务要求的 15%–75% 区间。
仰角 48–54° 仍是 3/4 俯视（原 hero 构图就是 el 41°），测量值进区间。**这是一处有意识偏离**，
两个数值都在上面，接受与否由 Lead 定；若坚持 28–34°，把 `CURVE["elevationDeg"]` 改回默认即可，
但闸门 `frames.boardShare` 会红（这是期望行为，不是 bug）。

## 3. 交付物与产物

```
scene-orbit.html      # 复制 + 改造的场景页（相机 API）
render-orbit.py       # 渲染驱动：曲线、拟合、逐帧截图、覆盖测量、manifest/stats/preview
check-turntable.mjs   # 零依赖 Node ESM 闸门（0 通过 / 1 发现失败 / 2 环境或输入缺失）
stats.json            # 最近一次正式渲染的像素统计（与 out/<slug>/stats.json 同内容）
README.md             # 本文件
out/<slug>/           # 产物（.gitignore，可重跑）：frames/f0000..f0059.png、manifest.json、
                      # stats.json、determinism/、preview.mp4
```

`manifest.json` 里逐帧记：相机（方位/仰角/距离/位置/目标）、几何板面积、像素覆盖、渲染耗时、
PNG sha256、输入资产 sha256、环境（three 版本、SwiftShader 字符串、Chromium UA）、总耗时与 ISO 时刻。

## 4. 实测（全部 60/60 帧，除非另注；2026-11-30T11:07–11:08 +08:00）

| 项 | 值 | 分母 / 条件 |
|---|---|---|
| 帧数 / 分辨率 | 60 帧 / 1080×1350 | 60/60 文件、IHDR 逐帧解析 |
| 每帧耗时 | min 0.871 s / **median 1.025 s** / mean 1.029 s / max 2.276 s | n=60；max 是首帧（着色器编译） |
| 渲染总耗时 | 61.76 s（≈0.97 fps 等价） | n=60；另加覆盖测量 0.20 s/帧 |
| 整条命令 | 84.49 s（load 0.35 s + stats 3.8 s + preview 0.76 s） | 单进程 |
| 板占画面（几何） | 15.90% – 17.73% | 60/60 帧，内接在画面内（边距 96%/92%） |
| 板像素覆盖 | 15.88% – 17.78% | 60/60 帧，含板子接触阴影 |
| 无全黑帧 | 0 帧黑 | 60/60 帧 mean ≥ 10 且 blackRatio ≤ 0.9 |
| 相邻帧差 | min 4.257 / median 4.679 luma（阈值 >0.15） | 59/59 对 |
| 帧 sha256 | 60/60 互不相同 | 60 帧 |
| 确定性（同进程重渲 2 帧） | 2/2 sha256 完全相同 | 控制帧存 `determinism/` |
| 确定性（**另一进程重跑整条 60 帧**） | **60/60 帧 sha256 完全相同**，相机距离逐个一致（<1e-9） | 第二遍 2026-11-30T11:08:55 → 11:10:13（wall 77.41 s，`--outdir out/_repro --no-video`）；两遍 per-frame 中位 1.025 s vs 0.966 s —— **耗时随机器负载变，像素不变** |
| 截图 == 渲染缓冲 | 60/60 帧 \|Δmean\| ≤ 1.5 luma | readPixels 均值 vs 落盘 PNG 均值 |
| preview.mp4 | 1,075,013 B，h264 / yuv420p / 1080×1350 / 30 fps / 60 帧 | ffprobe 实测 |
| 软件渲染 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver) | 无 GPU |

速度够不够用：1080×1350 下一帧 ~1.0 s ⇒ 5 秒 30 fps 的镜头（150 帧）约 2.5 分钟渲染，可接受；
60 帧本身 85 s。任务书里「>15 分钟就降规格」的预案**未触发**，所以默认保持 60 帧 / 1080×1350。

## 5. 命令

```powershell
Set-Location pcb-auto
# 前置：python 需装 playwright + Pillow + numpy（chromium 由 playwright 自带，无需 GPU/联网）；
#       ffmpeg/ffprobe 需在 PATH 上（只有 preview.mp4 和代码流检查需要）。
python video\turntable\render-orbit.py                        # 正式：60 帧 1080x1350
python video\turntable\render-orbit.py --frames 8 --size 540x675 --outdir video\turntable\out\_probe
python video\turntable\render-orbit.py --frames 150 --slug mic-v6a-5s
python video\turntable\render-orbit.py --elevation 28:34 --frames 4 --slug _ab-el2834  # 复现 README §2 的 A/B
node video\turntable\check-turntable.mjs --dir video\turntable\out\mic-v6a
node video\turntable\check-turntable.mjs --dir video\turntable\out\mic-v6a --self-test
ffprobe -v error -show_entries stream=width,height,nb_frames,r_frame_rate,codec_name,pix_fmt -of json video\turntable\out\mic-v6a\preview.mp4
```

`render-orbit.py` 退出码：`0` 成功 / `1` 渲染出了不合规的帧（确定性不成立、板子出画、黑帧、截图≠缓冲）/
`2` 环境或输入缺失（资产没了、playwright 不可用、参数非法）。ffmpeg 不在 PATH 时只跳过 preview
（manifest `preview.ok=false`），帧序列仍然完整。

## 6. 闸门 `check-turntable.mjs`（零依赖，12 条判据）

退出码契约固定：**0 全部通过 / 1 发现失败 / 2 环境或输入缺失（不是通过）**。
判据：帧数、帧号连续、manifest 逐帧条目、IHDR 尺寸、逐帧 sha256、sha256 互不相同、stats 与帧一一对应、
无全黑帧、相邻帧确实不同、板占画面 15%–75%（几何 **且** 像素）、确定性控制帧、preview.mp4 容器。
每条都打印实测值与分母（例：`60/60 帧`、`59/59 对`）。

`--self-test` 证明闸门**会红**：用 Node 内置 zlib 现造一份 4 帧合成 run（不依赖真实产物），先验证它被接受，
再对 10 种破坏各验一次——删帧文件 / 错尺寸 / 重复帧 / 黑帧 / 冻结的相邻对 / 板占比出区间 /
确定性被破坏 / 缺 preview / 缺 frames 目录（必须归 2 而不是 1）。实测 10/10 全部按预期（+ 基线 1/1 通过）。

**闸门不重渲**（零依赖，浏览器不是它的前置）：确定性那条判据做的是「控制帧文件重新算 sha256，
必须同时等于记录值与主渲染帧的 sha256」。真正重渲验证在 `render-orbit.py`（每次运行默认重渲 2 帧比对，
可用 `--determinism N` 调），以及 §4 那次**另起进程重跑整条 60 帧**的 60/60 一致。

## 7. 已知限制

- **软件渲染**：SwiftShader 纯 CPU，无 GPU。够确定性，但 1080×1350 约 1 s/帧；再上 2560×1440 会明显变慢（未测，不写数）。
- **没有运动模糊 / 景深 / 时域降噪**：逐帧独立渲染，快速环绕时边缘可能发硬；片子里若要丝滑，可在后期加。
- **这是重建，不是实物**：几何来自 EasyEDA 3D 导出 + Board.pdf 第 4 页图稿；U4（MEMS 麦克风）与 H1（2P 连接器）
  在导出里没有 3D 本体，按封装/丝印**近似重建**（源重建 REPORT.md 已声明）。
- **不是 KiCad STEP**：不要把这份 OBJ 当机械公差模型用。
- **画面利用率偏低（16–18%）是构图决定的**，不是渲染 bug：4:5 竖幅 + 3:1 长板 + 要求整板可见 + fov 30，
  上限就在 18% 附近。要更满就裁边或改画幅（`--size 1350x1080`），**这两种我都没有实测，不写数**。
- **像素覆盖含接触阴影**（对照帧把板子隐藏后地面阴影也一起消失），所以比几何面积略大 0–0.1 个百分点。
- 板面纹理来自 1200 dpi PDF 光栅，极细走线在斜视角下可能有轻微摩尔纹（贴图采样，不是几何）。
- 帧是 8-bit PNG；写片时若再做调色，注意别把 16–18% 的板子压到黑暗里。

## 8. 失败模式与处置

| 现象 | 退出码 | 原因 / 处置 |
|---|---|---|
| `missing input: [...]` | 2 | `video/out/mic-board-3d/` 资产或 three.js 不在原位；本目录不复制资产，需先有那份重建 |
| `provenance mismatch: page pinned … but …` | 1 | 源 `scene.html` 被改过而 `scene-orbit.html` 的 `SOURCE_SCENE_SHA256` 还是旧值；重新 diff 复制并更新常量 |
| `determinism: re-rendered frames do not match` | 1 | 相机或场景被引入了非确定因素（时间/随机/动画）；这是硬红线 |
| `board coverage outside (0.15, 0.75)` | 1 | 相机曲线被改坏（如把仰角改回 28–34），或画幅改了；看 manifest 里逐帧 `boardAreaRatio` |
| `saved PNG is not the rendered buffer` | 1 | 截图与 readPixels 不是一个画面（buffer 被覆盖/异步截图）；检查是否有渲染之外的写 buffer 代码 |
| ffmpeg 缺失 | 0 | preview 跳过，帧完整；装上 ffmpeg 后重跑即可 |
| 首帧 2.3 s 而其余 0.9 s | — | 正常：首帧编译着色器 |

## 9. 复算同一份 hash

同一命令、同一资产**重跑一遍，帧 PNG 的 sha256 应当逐个相同**（相机是帧号的纯函数，无随机无时钟）。
`manifest.camera.frames[i].sha256` 是可对照的清单；`determinism/` 里是同进程重渲的控制帧。
**实测过两遍**（见 §4：60/60 帧 sha256 完全一致），并做过第三方复核：按 manifest 重新对 60 个 PNG
算盘上 sha256，0/60 不符。

渲染器、three 版本、Chromium 版本变化会改变像素（换台机器或升级 playwright 后 hash 会变，属预期，
此时应重跑本 README 的数字）。计时数字（s/帧）更不稳定：两遍分别是 1.025 s 和 0.966 s 中位 ——
**时间与像素要分开看**，只有像素被承诺可复算。
