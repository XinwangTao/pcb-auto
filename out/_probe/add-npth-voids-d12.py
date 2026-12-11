"""给 USBC_Power_ESD 加 2 条 NPTH 定位柱禁布区 —— 推广性验证。

## 这是 esp32-usbc 修复的推广性检验

第 14 轮在 `esp32-usbc` 上查明：DRC 报的 `Clearance Error | Slot Region to Track`
其实是 **TYPE-C 的 0.6 mm NPTH 定位柱**（不镀铜圆孔），给它们罩禁布区后
叶子 4 → 0、fabcheck 首次 exit 0。

但那只证明了**一个设计、两次构建**。本轮挑一个结构上独立的设计做同样的处理：

## 为什么选 USBC_Power_ESD

| 项 | esp32-usbc（已修） | USBC_Power_ESD（本次） |
|---|---|---|
| 叶子类型 | Slot Region to Track ×4 | **Slot Region to Track ×2**（另 2 条是 Hole to Hole，另一类） |
| 障碍物 bbox | 24.5 × 24.5 mil | **24.5 × 24.5 mil** |
| NPTH 工具 | T01 = 0.6 mm | **T01 = 0.6 mm** |
| 中心距 | 0.17–0.20 mil | **0.18 / 0.36 mil** |
| boardWidthMil | 1750 | 1500 |
| 设计文件 | esp32-usbc.json | d12-usbc-typec.json |
| 已有 _copperVoids | 有（2 条，本轮之前加的） | **无** |

两者是不同的设计 JSON、不同板尺寸、不同元件，但障碍物与孔的几何关系**完全同构**
（0.6mm NPTH，24.5 mil 障碍物，中心距 < 0.4 mil）。所以这是干净的可推广性检验。

## 几何（权威，来自钻孔文件）

柱心 (194.47, −1229.18) 与 (422.81, −1229.18) mil，直径 23.62 mil。
禁布盒边长 = 直径 + 2×need(11.811) = 47.24 mil：

    #0 [171, −1253, 218, −1206]
    #1 [399, −1253, 446, −1206]

## 预期

叶子 4 → 2（只剩 Hole to Hole 那 2 条，那是另一类问题，不在本次范围）。
**不预期 fabcheck 到 0** —— 因为 Hole to Hole 还挡着。这一点必须如实写清，
不能因为「Slot Region 没了」就说这块板能下单了。
"""
import io
import json

P = 'designs/d12-usbc-typec.json'
d = json.loads(io.open(P, encoding='utf-8').read())

BOXES = [
    [171, -1253, 218, -1206],
    [399, -1253, 446, -1206],
]

WHY = (
    'TYPE-C 的 0.6mm 定位柱（NPTH，不镀铜圆孔）。几何取自 Gerber.zip 的 '
    'Drill_NPTH_Through.DRL 的 T01=0.60000mm（=23.62 mil）：柱心 (194.47,-1229.18) 与 '
    '(422.81,-1229.18)，与 DRC 报的障碍物 bbox 中心距 0.18 / 0.36 mil、bbox 24.5 比孔大 ~0.9 mil。'
    '盒子边长 = 直径 23.62 + 2×clearance need 11.811 = 47.24 mil。'
    '动机：DRC 把这 2 个不镀铜定位柱归类为 "Slot Region to Track"，报 2 个 Clearance Error。'
    '电气上自洽：不镀铜的孔不需要任何走线连过去。'
    '同一机制已在 esp32-usbc 上验证（docs/ENCLOSURE.md §9.11），本轮是推广性检验（§9.15）。'
)

existing = d.get('_copperVoids') or []
kept = [v for v in existing if v.get('kind') != 'slot']
d['_copperVoids'] = kept + [
    {'x0': b[0], 'y0': b[1], 'x1': b[2], 'y1': b[3], 'inflateMil': 0, 'kind': 'slot', 'why': WHY}
    for b in BOXES
]

io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print(f'  已写入 {len(BOXES)} 条 NPTH 定位柱禁布区')

back = json.loads(io.open(P, encoding='utf-8').read())
slots = [v for v in back['_copperVoids'] if v.get('kind') == 'slot']
assert len(slots) == 2, '回读条数不对'
for i, v in enumerate(slots):
    assert v['x1'] > v['x0'] and v['y1'] > v['y0'], f'#{i} 盒子倒置'
    print(f"  回读 #{i}: [{v['x0']}, {v['y0']}, {v['x1']}, {v['y1']}] kind={v['kind']}")
