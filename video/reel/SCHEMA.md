# board-reel.json · v1 数据契约

> 本文件是渲染器与提取器之间**唯一**的契约。字段改名 = 破坏契约。
> 单位一律毫米；坐标保持 PCB 原始坐标（Y 向下为负，不做翻转），渲染器负责翻转。
> 数组顺序必须是**确定的**（提取器负责排序），渲染器不得依赖对象键顺序。

## 顶层

```jsonc
{
  "schema": "pcb-auto.board-reel/1",
  "board": {
    "name": "ESP32S3_Wireless_Mic_V5",   // 人类可读板名（可含中文）
    "slug": "esp32s3-wireless-mic-v5",   // 文件名安全
    "sourceRun": "ESP32S3_Wireless_Mic_V5-20261130-094908",
    "generatedAt": "2026-11-30T02:00:00.000Z", // 只用于溯源，不参与几何哈希
    "bbox": [x0, y0, x1, y1],             // 全场包围盒（含丝印/元件）
    "widthMm": 41.275,                    // 板框宽
    "heightMm": 93.98,                    // 板框高
    "layerCount": 2,                      // 铜层数
    "drillCount": 91,                     // 过孔数
    "netCount": 66,                       // 网表里的网络总数
    "routedNetCount": 27,                 // 真实有走线的网络数
    "componentCount": 28,
    "trackLengthMm": 1559.3,              // 全部走线长度（含双面）
    "attribution": { "attributedPct": 100.0, "trackCount": 557, "viaCount": 91 }
  },
  "outline": {
    "outer": [[x, y], ...],               // 闭合多边形，首尾不重复
    "cutouts": [ [[x, y], ...] ]          // 板内开孔/挖槽，可为空
  },
  "layers": [
    {
      "index": 0,                          // 铜层序号，0 = 最上层
      "name": "TopLayer",                  // 导出名
      "copper": [ [[x, y], ...] ],         // 铺铜多边形（G36 区域 + 描边轮廓），可为空
      "silk": [ [[x1, y1], [x2, y2]] ],    // 丝印线段，可为空
      "pads": [                            // 该层的焊盘（主要用于未归属的视觉层）
        { "x": 0, "y": 0, "w": 0, "h": 0, "shape": "R" }
      ]
    }
  ],
  "nets": [
    {
      "name": "GND",
      "order": 0,                          // 点亮顺序（0 最先）
      "class": "power",                    // "power" | "signal"
      "lengthMm": 238.4,
      "segments": 133,
      "pads": 25,
      "layers": [0],                       // 该网络出现的层
      "color": "#FFB347"                   // 渲染器给的颜色（提取器算，保证跨帧稳定）
    }
  ],
  "traces": [
    {
      "net": "GND",
      "layer": 0,
      "widthMm": 0.254,
      "pts": [[x1, y1], [x2, y2], ...]     // 已合并成折线；至少 2 点
    }
  ],
  "pads": [
    {
      "net": "3V3",
      "x": 0, "y": 0,
      "w": 1.41, "h": 1.35,
      "shape": "R",                        // "R" | "O" | "C" | "P"
      "layer": 0,
      "designator": "C1",
      "pin": "1"
    }
  ],
  "vias": [
    { "x": 0, "y": 0, "diaMm": 0.61, "from": 0, "to": 1 }
  ],
  "components": [
    {
      "designator": "U1",
      "x": 0, "y": 0,
      "w": 18.0, "h": 25.5,                // 由该器件焊盘包围盒推导
      "rotation": 180,
      "layer": 0,
      "kind": "ic",                        // "ic" | "passive" | "connector" | "other"
      "pins": 41,
      "hero": true                         // 恰好一个；承载信号最多的器件
    }
  ],
  "timeline": {                            // 提取器算好，渲染器照做
    "fps": 30,
    "totalFrames": 360,
    "segments": [
      { "id": "outline", "fromFrame": 0,  "toFrame": 24 },
      { "id": "copper",  "fromFrame": 24, "toFrame": 42 },
      { "id": "nets",    "fromFrame": 42, "toFrame": 258 },
      { "id": "flip",    "fromFrame": 258,"toFrame": 288 },
      { "id": "pour",    "fromFrame": 288,"toFrame": 306 },
      { "id": "silk",    "fromFrame": 306,"toFrame": 324 },
      { "id": "parts",   "fromFrame": 324,"toFrame": 342 },
      { "id": "power",   "fromFrame": 342,"toFrame": 354 },
      { "id": "poster",  "fromFrame": 354,"toFrame": 360 }
    ],
    "netBeats": [                          // 每个网络占据的帧区间，按 nets[].order 递增
      { "net": "GND", "fromFrame": 42, "toFrame": 58 }
    ]
  }
}
```

## 不变量（闸门会查）

1. `outline.outer` ≥ 3 点，且面积 > 0。
2. `layers.length === board.layerCount`，且 ≥ 1。
3. `traces.length > 0`；每条 `pts.length >= 2`，全部有限数。
4. 每个 `traces[].net` 必须出现在 `nets[].name` 里。
5. `nets[].order` 从 0 连续递增；`timeline.netBeats` 与 `nets` 一一对应且区间连续不重叠。
6. `components` 里 `hero` 恰好一个。
7. 几何哈希：忽略 `board.generatedAt` 与 `board.sourceRun` 后，同一输入两次提取必须逐字节一致。
8. 每个数字要么有分母，要么是坐标 —— 不带分母的百分比不许出现在 `board` 里。
