# PcbToSim · 闭环短片（AI 设计 → 审计 → 板子自己的固件在离线仿真里跑起来）

> 成片：`out/pts-master.mp4`（1080×1920 / 30fps / 70.200s / H.264 High + AAC 48k / 16.69 MiB）
> 合成：`src/PcbToSim.jsx`（Remotion，`PcbToSim`）。分镜文案 `src/pts-beats.json`，
> 屏幕上的数字 `src/pts-facts.json`（**由脚本从产物抽出来，不手写**）。

## 1. 一条命令

```powershell
pwsh -NoProfile -File video\scripts\make-pts.ps1            # 全链路（抽数→裁字→TTS→渲染→混音→验收）
pwsh -NoProfile -File video\scripts\make-pts.ps1 -SkipTts -SkipRender -Raw out\pts-raw-XXXX.mp4  # 只重混
<python> video\scripts\pts-verify.py --file video\out\pts-master.mp4                            # 独立验收
```

退出码：0 通过 / 1 有断言没过 / 2 缺输入。**任何一步断言没过都不出片**。

## 2. 为什么另起一套脚本（而不是直接复用 mix-and-ship.ps1）

| 需求 | 现有工具 | 本片做法 |
| --- | --- | --- |
| 数字来自产物 | `collect-data.mjs` 只认 EDA run 目录 | `pts-facts.mjs` 读设计 JSON / `_run*.json` / 补丁文档 / 仿真器 manifest |
| 人声 + BGM 两层 | `mix-and-ship.ps1` 是「BGM 为唯一音源」 | `pts-mix.py`：人声轨 + BGM，`amix normalize=0` |
| 时长跟着台词走 | 段长写死在 JSX | `pts-tts.py` 按实测语音长度反推帧长，JSX 只读 `timeline.json` |

BGM 的 EQ 链、淡入淡出、`volume 0.8` **照抄 V6 配方**（出处 `mix-and-ship.ps1` 头部），
只把母带从 -19.2 抬到 -17.2 —— 理由见 §6。

## 3. 分镜（19 段 / 18 句配音，全部有据）

时间取自 `public/pts/voice/timeline.json`（`pts-tts.py` 用 `silencedetect` 实测每句真实语音起止后反推）。

| # | id | 起(s) | 长(f) | 台词 / 画面 | 屏幕上的数字与出处 |
| --- | --- | --- | --- | --- | --- |
| 1 | hook | 0.00 | 90 | 880 Hz + 真实截图放大条（≤3s） | `sim.reports[-1].hz` = 880；`esp32s3-mic-sim/video-material/manifest.json` |
| 2 | make | 2.73 | 102 | 从一句需求，到 28 个器件的板子 | 28 器件 / 115 连接 / 27 网 / 1300×3700 mil ← `designs/mic-esp32s3-v5.json`；板图 ← `out/ESP32S3_Wireless_Mic_V5-20261127-115941/Board.pdf` |
| 3 | audit | 5.87 | 113 | 五个独立审计，逐颗器件对数据表核 | 5 个补丁域 / 4 合入 / 1 阻塞 ← `designs/fixes/{power,i2c,usb,minor,battery}.json` + `fixes/README.md` 表格 |
| 4 | fixed | 9.37 | 104 | 补进 8 个器件，连接多了 20 条 | 36 器件 / 135 连接 / +8 / +20 ← `designs/mic-esp32s3-v6a-usb.json`；板图 ← `out/ESP32S3_Wireless_Mic_V6a_V4-20261127-202201/Board.pdf` |
| 5 | def-i2c | 12.57 | 123 | I2C 没有上拉，内部上拉慢 2.7 倍 | RPU 45 kΩ typ（无 Min/Max）、Cb 21.2 pF、tr 808 ns、限值 300 ns、2.7×、补 10 kΩ→180 ns ← `designs/fixes/i2c.md`（脚本按 `0.8473·Rp·Cb` 复算过） |
| 6 | def-cap | 16.40 | 129 | 功放缺一颗十微法，最近的在 19 毫米外 | 数据表要求 0.1 µF + 10 µF；板上只有 0.1 µF（C5，距 U3 79.5 mil）；最近的 10 µF 在 747 mil ≈ 19 mm 外 ← `designs/fixes/power.md` |
| 7 | def-led | 20.43 | 105 | 指示灯只有 0.45 毫安，太暗了 | 0.2~0.7 mA（典型 0.45）、数据表特征点 5 mA、17~43 mcd、补丁 100 Ω ← `designs/fixes/minor.md` |
| 8 | fix | 23.67 | 105 | 四条补丁合进去，每条都带断言 | `_mergeLog` 29 条：+24 接线 / -4 改网 / 1 改值 ← `mic-esp32s3-v6a-usb.json` |
| 9 | place | 26.90 | 109 | 摆放审计 14 条判据，全部通过 | 14/14、[PCB] 10 条 / [机构] 4 条、36 器件参与 ← 现场跑 `scripts/audit-placement.mjs --json` 的产物 |
| 10 | drc | 30.27 | 126 | DRC 违规组从 31 清零，可以下单了 | 31→0（叶子计数 62→0）、`drcPassed=true` ← `out/…V6a-20261127-200547/_run-1-smart-fit.json` 与 `out/…V6a_V4-20261127-202201/_run.json` |
| 11 | sim | 34.20 | 113 | 把这块板自己的固件，载进离线仿真器 | 固件 294 KB、全部资源来自 127.0.0.1:8940 ← `esp32s3-mic-sim/firmware/mic-v5.bin` + manifest `source` |
| 12 | pins | 37.70 | 151 | 麦克风挂在 GPIO6，功放挂在 GPIO16 | mic SD=GPIO6 / SCK=5 / WS=4，amp DIN=GPIO16 / BCLK=15 / LRCLK=7 ← `esp32s3-mic-sim/boards/mic-v5/board.json`（画面贴截图里的 `I2S_ECHO` 原文） |
| 13 | hz440 | 42.47 | 117 | 它解出 440 赫兹，功放在放同一个音 | `reports` 前两行 439→440 Hz，peak -12 dBFS，silent 0 ← manifest |
| 14 | hz880 | 46.10 | 120 | 点一下 Higher，固件读到 880 赫兹 | `reports` 后两行 685→880 Hz；`amp` playing 880 Hz -18 dBFS (mix) ← manifest |
| 15 | offline | 49.83 | 140 | 页面、固件、器件模型，全部来自本机 | 截图里页面自己的说明（裁自 `01-boot-attached.png`）；采样率 16000 Hz 双向 ← manifest `rates` |
| 16 | engine | 54.23 | 108 | 换一个 S3 固件，同一个引擎照样跑 | `05-engine-s3-boot.png`：UART 里 `app_main`；manifest `shots[4]` |
| 17 | loop | 57.57 | 152 | 设计、审计、固件、仿真，闭合成环 | 四个节点的数字全部来自上面各行（不新增数字） |
| 18 | gaps | 62.37 | 136 | 但没打样、没实测，电池版还卡在引脚 | 剩 3 组 ← 同 #10；电池版阻塞「TPS63031 的 SON-10 引脚序号」← `fixes/README.md`；没有样机实测 ← `fixes/power.md` |
| 19 | end | 66.63 | 107 | 没有一块板子被制造，也没有实测 | 未制造 / 未下单 / 未上硅 |

## 4. 数字闸门（这是本片最关键的一条）

`pts-facts.mjs` 会：

1. **钉版**：把用到的每个输入复制到 `out/_pts/pinned/` 并记 sha256（本仓此刻有另一轮修复在改
   `designs/mic-esp32s3-v6a-usb.json`，不钉版的话跑一遍 TTS 的十几分钟里数字就可能变）。
2. **抽数**：正则没命中 / 复算对不上（如 808 ns、19 mm、2.7×）就 `exit 1`，不留占位值。
3. **文案数字闸门**：把 `pts-beats.json` 里所有文案的数字抠出来，逐个对照 facts 里出现过的数字，
   对不上就 `exit 1`（防止哪天谁在台词里手打一个「14 条」）。
4. **一致性断言**：摆放审计必须 14/14 且对象是 v6a；DRC 必须 = 0 且 `drcPassed=true`（成片口径是「清零、可下单」；修好了会假、退回去也会假，两个方向都拦）
   （一旦真的做到 0，收尾卡口径就要改，脚本会先红）。

## 5. 画面纪律

- 转场：**硬切 + 8 帧推入**（1.035→1）。交叉淡入第一版会叠影（抽帧 66.9s 能看到上一段的
  "440 Hz" 和字幕透过来），已删除 —— 见 `PcbToSim.jsx` 里 `Beat` 的注释。
- Ken Burns 1.00→1.06 缓动 + ±18px 横移（出品标准）；截图类画面先缩 8% 留边，否则推近会把顶行字切掉。
- 字幕逐字高亮，窗口 = 这句语音的实测 `[subtitleStartLocal, subtitleEndLocal]`；超宽自动缩字号。
- 底部「出处行」逐镜列出来源路径 + sha256_12，允许折行断词。
- 「真实截图证据条」= 从原图按像素坐标裁一块放大，**标签单独占一条栏**，不与裁图重叠
  （重叠那次把 UART 第一行压掉了）。裁图坐标由 `pts-locate-lines.py` / `pts-measure.py` 量出来，
  不靠肉眼估。
- 板卡页用「左真板图 + 右计数」并排：这块板 1300×3700 mil（1:2.85），整幅塞进 992 宽只能缩到
  ~420 宽、两侧死黑，并排才能同时看清板子和数字。

## 6. BGM 与验收（实测值）

| 项 | 值 |
| --- | --- |
| 规格 | 1080×1920 / 30fps / h264 High / yuv420p / color_range=tv / AAC-LC 48 kHz 2ch |
| 时长 | 70.200 s = 2106 帧 |
| 体积 / 码率 | 16.69 MiB / 1994 kbps（视频 1790 kbps + 音频 196 kbps） |
| 集成响度 | **-15.88 LUFS**（`loudnorm=print_format=json` 的 `input_i`） |
| True peak | **-1.0 dBTP**；LRA 2.9 LU |
| 人声空档（17 段中位数） | **-22.71 dBFS** ≥ -24 ✅（最低 -24.07 @12.20s，最高 -18.50） |
| 人声段 RMS | -15.68 dBFS |
| 分段 RMS | 35 段（每 2s 取 1s）：最小 -25.7 / 最大 -14.8 dBFS |
| 连续静音 | 0 段（-50 dB / 0.8 s 阈值） |

**母带为什么是 -17.2 而不是配方字面的 -19.2**：按字面值混出来整体 -16.6 LUFS（本片人声比基准
成片响），但人声空档中位数只有 **-24.7 dBFS**（17 段里 10 段低于 -24），即出品标准那条不过。
把母带抬 +2.0 dB 后 BGM 有效响度 ≈ -19.1 LUFS（正好回到配方字面值），空档中位数 -22.7 dBFS。
**EQ 链、`volume 0.8`、淡入淡出参数一字未动。**

## 7. 封面

```
out/covers/pts-cover-1080x1920.png   竖版（底帧取自成片 2.0s，压暗 + 近乎不透明的文案板）
out/covers/pts-cover-1920x1080.png   横版（纯底 + 网格 + 文案）
```

封面文案宽度先估后画（`pts-cover-widths.py`）：超画面宽 92% 直接拒绝出图 —— 第一版把 96px
中文长句直接 drawtext，两头被裁掉。

## 8. 素材来源（只读，未改）

| 用途 | 来源 | 处理 |
| --- | --- | --- |
| 板图 | `out/ESP32S3_Wireless_Mic_V5-20261127-115941/Board.pdf`（6 页）、`out/…V6a_V4-20261127-202201/Board.pdf` | `pts-render-board.py` 用 PyMuPDF 600 dpi 渲成 PNG（PDF 是矢量图元，不能"提取图片"） |
| 仿真截图 | `esp32s3-mic-sim/video-material/{01..05}.png` | 原样复制到 `public/pts/sim/`，未裁未改 |
| 事实 | 见 §3 每行的出处 | 钉版到 `out/_pts/pinned/`，记 sha256 |

## 9. 已知边界（不要当成能力）

- **没有一块板子被制造**，也没有样机实测。DRC 已清零、`fabcheck` 退出码 0（可下单），但「可下单」不等于「做出来了」—— 这一条由 `_gates.independent.json` 的 `gates.fabcheck=true` 背书，片子第 18 个分镜同时印出「未被制造（未打样）」与「没有样机实测」。
- 电池版阻塞在 `TPS63031` 的 SON-10 引脚序号（datasheet 抓不到）。
- 仿真器不建模 3V3 掉压与 I2C 上拉，所以 §3 里第 5、6 条缺陷**仿真发现不了**，只有实物能证。
- 本片数字钉在 **2026-11-27 21:2x 的文件版本**上（`out/_pts/pinned/PIN.json` 有逐个 sha256）；
  重新修复后再出片请跑 `make-pts.ps1 -RefreshFacts`。
