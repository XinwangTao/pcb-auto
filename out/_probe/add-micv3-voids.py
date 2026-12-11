"""给 mic-esp32s3-v3.json 加 3 条 _copperVoids（2 个 NPTH 定位柱 + 1 个 MEMS 开口）。

## 为什么可以放心用产物坐标（这次和第 19 轮不同）

第 19 轮我在 USBC_Power_ESD 上加了盒，结果对照实验证明**无用** ——
因为坐标取自走了 expand 的产物，坐标系不同。

这次先**实测**了坐标系是否平移（`out/_probe/measure-expand-origin4.mjs`）：

    产物板 1625×3700 vs 设计 1300×3700（走了 expand x-only）
    26 / 26 个器件：dx、dy 全部 < 0.02 mil
    ⇒ **expand 只加板框，不移动器件，原点不动**

所以 `_copperVoids` 可以直接用 slotGeoCmp / 钻孔给出的坐标。

## 三条盒子（每个都写了实测出处）

盒子 = **特征本身**；`inflateMil` = **工艺净距**（两个量分开记，
见 pipeline3.js L4571-4572 的注释要求）。

### ① ② TYPE-C 的 0.6mm NPTH 定位柱

`Drill_NPTH_Through.DRL` T01=0.60000mm（=23.62 mil），柱心：
    (186.54, -2674.17) mil
    (186.54, -2445.83) mil

对应的 DRC 障碍物（slotGeoCmp）：
    [174, -2686, 199, -2662]  中心 (186.5, -2674)  wh 25×25
    [174, -2458, 199, -2434]  中心 (186.5, -2446)  wh 25×25

**中心距 < 1 mil** —— 与 §9.11 在 esp32-usbc 上查明的机制完全同构。

盒子 = 孔本身：中心 ± 半径 11.81
    [175, -2686, 198, -2662]
    [175, -2458, 198, -2434]
inflateMil = 11.811（= clearance need，从 DRC 的 `need:12` 反推）

### ③ MEMS 硅麦封装开口

slotGeoCmp 第 3 条：`obBBox [642,-240,658,-223]` 中心 `(650,-231.5)` wh 17×17

与 pipeline3.js L4554-4560 注释里记的 d13/v5 是**同一类**：
「v5 的 U4 是 MEMS 硅麦，它的封装内部自带一个 17x17mil 的开口 … DRC 把它记成
`Slot Region to Track`」。那个注释就是为这个字段写的。

盒子 = 开口本身 [642, -240, 658, -223]；inflateMil = 11.811
owner = 'U4'（盒子必须落在 owner 占位内 —— L4613 的校验）

## 一个必须注意的约束

L4638：**禁布区里不许有焊盘**（padsIn > 0 直接报错）。
所以盒子只能覆盖开口本身，不能扩大到压住 U4 的焊盘。
这也是为什么 `inflateMil` 必须单独一个字段 —— 扩大盒子等于封死焊盘出线。
"""
import io
import json

P = 'designs/mic-esp32s3-v3.json'
d = json.loads(io.open(P, encoding='utf-8').read())

assert not d.get('_copperVoids'), f'预期原来没有 _copperVoids，实际 {d.get("_copperVoids")}'

NPTH_WHY = (
    'TYPE-C 连接器的 0.6mm NPTH 定位柱（不镀铜圆孔）。'
    '几何来自 Gerber.zip 的 Drill_NPTH_Through.DRL 的 T01=0.60000mm（=23.62 mil）；'
    '柱心与 DRC 报的障碍物 bbox（slotGeoCmp）中心距 < 1 mil，bbox 25×25 比孔大 ~1.4 mil。'
    '盒子取孔本身（中心 ± 半径 11.81 mil），inflateMil=11.811 是工艺净距（DRC need）。'
    '电气自洽：不镀铜的孔不需要任何走线连过去。'
    '同一机制已在 esp32-usbc 上查明并验证（docs/ENCLOSURE.md §9.11），'
    'esp32-usbc-esd 同构（§9.18 对照实验）。'
)

MEMS_WHY = (
    'MEMS 硅麦封装内部自带的 17×17 mil 开口（声孔）。'
    '几何来自本次构建的 slotGeoCmp 实测 obBBox [642,-240,658,-223] 中心 (650,-231.5)。'
    '它读不出来（不在焊盘孔/槽/填充索引里，pipeline3.js L4554-4560 有完整论证），'
    '只能由设计文件声明。盒子取开口本身，inflateMil=11.811 是工艺净距。'
    '**盒子不能再大**：L4638 规定禁布区里不许有焊盘，扩大会封死 U4 的出线。'
)

d['_copperVoids'] = [
    {'x0': 175, 'y0': -2686, 'x1': 198, 'y1': -2662, 'inflateMil': 11.811,
     'kind': 'npth-post', 'why': NPTH_WHY},
    {'x0': 175, 'y0': -2458, 'x1': 198, 'y1': -2434, 'inflateMil': 11.811,
     'kind': 'npth-post', 'why': NPTH_WHY},
    {'x0': 642, 'y0': -240, 'x1': 658, 'y1': -223, 'inflateMil': 11.811,
     'kind': 'package-void', 'owner': 'U4', 'why': MEMS_WHY},
]

io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

back = json.loads(io.open(P, encoding='utf-8').read())
assert len(back['_copperVoids']) == 3
assert back['_antennaKeepout'], '_antennaKeepout 丢了'
for i, v in enumerate(back['_copperVoids']):
    assert v['x1'] > v['x0'] and v['y1'] > v['y0'], f'#{i} 盒子倒置'
    print(f"  #{i} [{v['x0']}, {v['y0']}, {v['x1']}, {v['y1']}]"
          f" inflate={v['inflateMil']} kind={v['kind']}"
          f"{' owner=' + v['owner'] if v.get('owner') else ''}")
print('  已写入 3 条禁布区')
