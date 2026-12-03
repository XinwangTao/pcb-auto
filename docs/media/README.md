# docs/media · 演示片

仓库里**只放一支成片**：ESP32-S3 无线麦克风板的 16.8 s 发布片。

| 文件 | 时长 / 画幅 | 是什么 | 一条命令 |
|---|---|---|---|
| [`reel-9x16.mp4`](reel-9x16.mp4) | 16.8 s / 1080×1920 / 504 帧 / 3.8 MB | 从 Gerber 反推几何：板框 → 铜箔 → 走线按网络顺序 → 双层翻面 → 铺铜 → 丝印 → 贴片 → 上电 → 3D 转台 | `node video/reel/make-reel.mjs` |
| `poster-9x16.png` | — | 同一支片的海报（README 首页用） | 同上 |

16:9 / 1:1 / 4:5 与 78.4 s 总片（板子 + 建模 + 装配 + 仿真 + 回放）都能重出，但**不入库**：
母版与投放副本在 gitignored 的 `video/reel/out/v4/`，用
`node video/reel/make-reel.mjs` / `node video/reel/make-showcase.mjs` 生成。
这样仓库不会被投放副本撑大，数字与分镜仍全部在脚本里、可复算。

## 这支片子里没有什么是“动画示意”

- 板子段：每一帧来自 `out/ESP32S3_Wireless_Mic_V6a_V4-20261129-173039/` 的真实 Gerber 几何；
- 外壳/装配/仿真/回放段在总片里，用的分别是 SolidWorks run、真板 OBJ + 真壳 STL、
  wasm 仿真器录屏（片内角标 `EMULATOR 0.715× · NOT REALTIME`）与 `_run.json` 重放。

逐条读数与取舍见 [`video/reel/README.md`](../../video/reel/README.md) 与
[`docs/DEMO-REFS.md`](../DEMO-REFS.md)。**没有一块板被真正制造过**（见 [NOTICE.md](../../NOTICE.md)）。
