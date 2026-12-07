# agent-replay.json · v1 数据契约

> 本文件是**构建器（`build-replay.mjs`）**、**渲染器（`src/`）**、**闸门（`check-replay.mjs`）**
> 三方之间唯一的数据契约。字段改名 = 破坏契约；闸门逐条断言下面的不变量。
> 一个 JSON 只来自**一次真实 run**（不跨 run 混用），所有数字都能对回素材文件。

- schema 名：`pcb-auto.agent-replay/1`
- 产物路径：`video/public/replay/<slug>.json` + `video/public/replay/frames/*.png`
- 画布帧路径一律**相对 `public/`**（渲染层直接 `staticFile(frame.path)`），不写本机绝对路径

## 顶层

```jsonc
{
  "schema": "pcb-auto.agent-replay/1",
  "slug": "esp32s3-wireless-mic-v6a-v4",   // 文件名安全；由 designName 机械转换，可用 --slug 覆盖
  "source": {
    "run": "ESP32S3_Wireless_Mic_V6a_V4-20261129-173039",
    "generatedAt": "2026-11-30T02:58:57.681Z", // ★ 构建时刻；**唯一**不参与确定性比较的字段
    "runGeneratedAt": "2026-11-29T09:35:04.893Z", // 来自 _run.json.generatedAt
    "framesDir": "out/frames/173039/1-smart-fit", // 画布帧来源目录（仓库相对路径）
    "inputs": [ { "name": "_run.json", "sha256": "6e0d…" }, … ] // 3 个输入 + 6 个交付物
  },
  "idea": { "text": "…" },                  // _run.json.idea 原文，一个字不改
  "design": { "name": "…", "friendly": "…" }, // _run.json.designName / _design.snapshot.json.friendly
  "phases": [ { … } ],                      // 见下
  "frames": [ { … } ],                      // 见下
  "artifacts": [ { … } ],                   // 见下
  "facts": { … },                           // 见下
  "timeline": { … }                         // 见下
}
```

## phases[]（来自 `_log.json` 的 `PHASE` 条目）

```jsonc
{
  "index": 0,
  "name": "resolveParts",   // v.n 原文（英文 camelCase，不改写）
  "startMs": 0,             // 该阶段起点（累计）
  "durationMs": 319,        // 该阶段真实耗时
  "atMs": 319,              // 累计到该阶段结束（= 下一阶段 startMs）
  "rawPhaseMs": 5           // 原始 v.ms / entries[].ms，仅供溯源
}
```

**时刻口径（实测，别按文档想当然）**：本仓库 `PHASE` 条目的 `v.ms` 与同条 `entries[].ms`
**相等**，是「该阶段起点」的累计时刻（证据：`PHASE drc` 在 240459 ms，其后铺铜/DRC 重试
事件一直到 258767 ms 才出现 `PHASE export`）。所以：

- `durationMs` = 下一阶段起点 − 本阶段起点；最后一段补到 `_run.json.elapsedMs`；
- 首个阶段把开工前那几毫秒（`bounds[0]`）算进去；
- 因此 **Σ durationMs === facts.elapsedMs**（闸门 `R3-phases` 钉住）。

## frames[]（EDA 自己渲染的画布 PNG，复制到 public/replay/frames/）

```jsonc
{
  "index": 0,
  "file": "0000-sch-wired.png",           // out/frames/… 下的原始文件名
  "path": "replay/frames/0000-sch-wired.png", // 相对 public/，渲染层 staticFile()
  "caption": "SCH WIRED",                 // 由文件名派生（去掉 4 位序号、连字符→空格、大写）
  "width": 1000, "height": 410,           // 现读 PNG IHDR
  "bytes": 124686,
  "sha256": "4d1aa7…"                     // 原文件哈希；复制后回读校验
}
```

## artifacts[]（一次 run 的 6 个交付物）

```jsonc
{ "index": 0, "name": "Gerber.zip", "bytes": 122558, "sha256": "15699e…" }
```

字节数与哈希都是 `fs.statSync` / 现读文件算的，不硬编码。

## facts（全部来自 `_run.json`）

```jsonc
{
  "components": 36, "connections": 135,
  "elapsedMs": 262244, "elapsedHuman": "4m22s",   // floor 到秒，口径见 README
  "drcPassed": true, "drcLeafCount": 0, "drcTotalCount": 0,
  "exportsOk": 6, "exportsTotal": 6, "warnCount": 15,
  "boardWidthMil": 1300, "boardHeightMil": 3700,
  "projectUuid": "83c74…"
}
```

## timeline（30fps 的帧区间；渲染层照做，不重算）

```jsonc
{
  "fps": 30,
  "totalFrames": 720,                       // 24.00 s
  "segments": [                              // 连续、无空隙、首 0 尾 totalFrames
    { "id": "intro",     "fromFrame": 0,   "toFrame": 60  },
    { "id": "phases",    "fromFrame": 60,  "toFrame": 180 },
    { "id": "frames",    "fromFrame": 180, "toFrame": 480 },
    { "id": "artifacts", "fromFrame": 480, "toFrame": 570 },
    { "id": "outro",     "fromFrame": 570, "toFrame": 720 }
  ],
  "phaseBeats":    [ { "index": 0, "fromFrame": 60, "toFrame": 62 }, … ],  // 按真实 durationMs 比例分配
  "frameBeats":    [ { "index": 0, "fromFrame": 180, "toFrame": 199 }, … ], // 16 张均分
  "artifactBeats": [ { "index": 0, "fromFrame": 480, "toFrame": 495 }, … ]  // 6 个均分
}
```

`phaseBeats` 用最大余数法按 `durationMs` 比例分配 120 帧（每项至少 2 帧），
同一输入结果必然相同（无 `Math.random` / 时间依赖）。

## 不变量（`check-replay.mjs` 逐条断言）

| id | 断言 | 失败消息里给什么 |
|---|---|---|
| `R1-schema` | `schema === "pcb-auto.agent-replay/1"` | 期望值 + 实际值 |
| `R2-source` | `source.run` 非空；`source.inputs.length >= 4`；每个 input 有名字且 sha256 是 64 位小写十六进制；`idea.text` 非空 | 哪条 input、实际 sha |
| `R3-phases` | `phases.length >= 6`（分母：`_log.json` 的 PHASE 条数）；每个 `name` 非空、`durationMs > 0`、`startMs` 连续、`atMs = startMs + durationMs`；**Σ durationMs === facts.elapsedMs** | 具体阶段下标、期望/实际 |
| `R4-frames` | `frames.length >= 8`（分母：该 run 画布帧目录里的 PNG 数）；`index` 从 0 连续；`path` 以 `replay/frames/` 开头；`width/height/bytes > 0`；`sha256` 合法；**磁盘上 `public/<path>` 的字节数与 sha256 与记录一致** | 文件名 + 期望/实际 |
| `R5-artifacts` | `artifacts.length >= 6`；`bytes > 0`；sha256 合法；**磁盘上 `out/<run>/<name>` 的字节数与 sha256 与记录一致** | 文件名 + 期望/实际 |
| `R6-timeline` | `fps === 30`；`totalFrames` 正整数且时长 ∈ [20,24] s；`segments` 从 0 连续铺到 `totalFrames`；三个 `*Beats` 数量与数组长度一致、index 连续、正好铺满各自分段 | 段/beat 下标 + 期望/实际 |
| `R7-determinism` | 同一 run 复跑到 `.tmp/` 两个目录，剔除 `source.generatedAt` 后内容 sha256 必须一致 | 两个 sha 前 12 位 |
| `R8-facts` | `components/connections/elapsedMs > 0`；`exportsOk <= exportsTotal`；`drcLeafCount <= drcTotalCount`；`elapsedHuman` 非空 | 实际值 |

## 退出码契约（闸门与构建器一致）

- `0` 通过
- `1` 发现了失败（数据不满足下限 / 不变量被违反）
- `2` 环境或输入缺失（找不到 JSON、run 目录、PNG、交付物；builder 跑不起来）

拒绝 `catch {}` 吞错：错误要么是可断言的失败（1），要么是有名字的缺输入（2）。
