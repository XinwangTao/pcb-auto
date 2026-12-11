r"""把 ESP32S3_Wireless_Mic_V4 登记进 abs-coord 基线。

## 为什么该登记（而不是判红）

本轮重跑 `designs/mic-esp32s3-v4.json`（第 40 轮），产物：

```
ESP32S3_Wireless_Mic_V4-20261208-094323
  _run.json.ok       = false
  drcLeafCount       = 6
  healPlans.tried    = ["1300 x 3700", "1625 x 3700"]
  healPlans.strategy = expand-1.25x
  声明板尺寸          = 1300 × 3700
  产物板尺寸          = 1625 × 3700    ← rx = 1.25
```

**触发机理与已登记的 `Mic_V3` 完全相同**：重试阶梯的 `expand-1.25x` 把板子放大了 25%，
而没有任何代码去变换 `_placement` / `_antennaKeepout` 的绝对坐标。

## 为什么不修

根因在 `pipeline3.js` 的重试规划里（expand 时同步变换所有绝对坐标）。
按基线的 `_comment` 已写明的理由：风险高、需要多次构建验证，不在单轮范围。
本轮还剩 0 轮（40/40），更不该动它。

## 登记必须带什么

基线的 `_comment` 说「让已知的失效**不淹没新出现的失效**」。
那要求登记项必须能被**区分**开：

- `why`：说清这次的实测数字（rx=1.25 不是猜的）
- `trackedIn`：指到根因文档
- 并注明「这不是已修复」

## 同时修正一处事实

原 `_comment` 说「分母 = 8 个设计」。本轮实测该闸门扫的是
`out/` 里声明了绝对坐标的产物，具体分母以闸门输出为准 ——
不在注释里写死，避免漂移。
"""
import io
import json

P = 'docs/ABS-COORD-BASELINE.json'
j = json.load(io.open(P, encoding='utf-8'))

print('  登记前已知项: ' + ', '.join(j.get('known', {}).keys()))

j['known']['ESP32S3_Wireless_Mic_V4'] = {
    'why': ('产物 1625×3700 vs 声明 1300×3700（rx = 1.25，走了 expand-1.25x）。'
            '该产物构建于 2026-12-08T02:02:08Z（第 40 轮重跑），'
            'healPlans.tried = ["1300 x 3700", "1625 x 3700"]。'
            '**与 Mic_V3 同一机理**：重试阶梯改板尺寸，却没有代码变换绝对坐标。'
            '注意：该产物 ok=false、drcLeafCount=6 —— 板子本身也没通过，'
            '所以「坐标失效」不是它唯一的缺陷。'),
    'trackedIn': 'docs/ENCLOSURE.md §9.17 / §9.36',
}

# 更新注释里的计数口径（不写死分母）
cm = j.get('_comment', [])
if isinstance(cm, list):
    cm = [x for x in cm if '分母 =' not in x]
    cm.append('分母以闸门输出为准，不在此写死（写死必漂移）。')
    j['_comment'] = cm

io.open(P, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=1) + '\n')

j2 = json.load(io.open(P, encoding='utf-8'))
print('  登记后已知项: ' + ', '.join(j2['known'].keys()))
assert 'ESP32S3_Wireless_Mic_V4' in j2['known']
print('  ✓ 已登记 Mic_V4')
