# docs/media · 演示片索引

这里放的是**投放副本**（crf26），不是母版。母版在 gitignored 的 `video/reel/out/v4/`，
可以用对应命令重出；重出比存母版更可靠，因为数字与分镜都在脚本里。

| 文件 | 时长 / 画幅 | 是什么 | 一条命令 |
|---|---|---|---|
| [`reel-9x16.mp4`](reel-9x16.mp4) | 16.8 s / 1080×1920 / 3.8 MB | **ESP32-S3 无线麦克风板发布片**。从 Gerber 反推几何：板框 → 铜箔 → 走线按网络顺序 → 双层翻面 → 铺铜 → 丝印 → 贴片 → 上电 → 3D 转台 | `node video/reel/make-reel.mjs` |
| [`reel-16x9.mp4`](reel-16x9.mp4) | 16.8 s / 1920×1080 / 2.9 MB | 同一片的横版 | 同上 |
| [`showcase.mp4`](showcase.mp4) | 78.4 s / 720×1280 / 7.2 MB | 总演示片（720p 投放版）：板子 + AI 建模 + 外壳装配 + 嵌入式仿真 + Agent 回放 | `node video/reel/make-showcase.mjs` |
| [`showcase-1080p.mp4`](showcase-1080p.mp4) | 78.4 s / 1080×1920 / 13.1 MB | 总演示片 1080p | 同上 |
| [`showcase-voice.mp4`](showcase-voice.mp4) | 78.4 s / 720×1280 / 7.2 MB | 总演示片 + 8 段中文旁白（只换音轨，画面同一份） | `node video/reel/make-showcase.mjs --voice` |
| [`demo.mp4`](demo.mp4) | 27.0 s / 1080×1920 / 1.8 MB | 旧版屏录（8 段真实桌面录屏），留作对照 | `pwsh -File video/scripts/make-v11.ps1 -Batch <HHmmss>` |
| `poster-9x16.png` / `poster-16x9.png` | — | 发布片海报（README 首页用竖版） | `node video/reel/make-reel.mjs` |
| `shell-xray.png` / `shell-exploded.png` | — | 外壳 X-ray 与爆开态（渲染，不是真剖切） | `python video/assembly/capture-assembly.py` |
| `modeling-final.png` / `sim-asr.png` | — | AI 建模成品 / 仿真里 ASR 命中的一帧 | `node video/modeling/…` / `node video/sim/prepare-sim.mjs` |

## 这些片子里没有什么是“动画示意”

- 板子段：每一帧来自 `out/ESP32S3_Wireless_Mic_V6a_V4-20261129-173039/` 的真实 Gerber 几何；
- 建模段：SolidWorks run `20261129-204606-mic-shell-iso` 的特征渲染；
- 装配段：真板 OBJ + 真壳 STL 离线逐帧渲染；
- 仿真段：真固件跑在 wasm 仿真器上，片内有恒定角标 `EMULATOR 0.715× · NOT REALTIME`；
- 回放段：`_run.json` + `_log.json` 的确定性重放。

逐条读数与取舍见 [`video/reel/README.md`](../../video/reel/README.md) 与
[`docs/DEMO-REFS.md`](../DEMO-REFS.md)。**没有一块板被真正制造过**（见 [NOTICE.md](../../NOTICE.md)）。
