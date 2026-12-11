"""给 esp32-usbc 加 2 条 NPTH 定位柱禁布区（kind=slot），几何来自钻孔文件。

## 归因（本轮的实证链）

`esp32-usbc` 的 4 个 `Clearance Error | Slot Region to Track` 此前 13 轮不明原因。
本轮查明：

1. **障碍物是什么**：DRC 报的障碍物 bbox 24.62×24.62 mil，中心 (531.17,−270.47) /
   (302.83,−270.47)。而 `Drill_NPTH_Through.DRL` 里恰好有 2 个 **T01 = 0.6 mm
   = 23.62 mil** 的圆孔，位置**距障碍物中心 0.0 mil**（`out/_probe/is-it-locating-post.mjs`）。
   24.62 − 23.62 = 1.00 mil（每侧 0.5 mil 余量）。
   ⇒ **那是 TYPE-C 的 0.6mm 定位柱（NPTH），DRC 把它归类成 "Slot Region"**。

2. **为什么叶子在那儿**：`out/_probe/verify-npth-attribution.mjs` 用
   `dist(叶子, 柱心) − 柱半径 ≈ cur` 判定，4 条里 **3 条吻合**
   （0.03 / 0.04 / 1.37 mil 偏差），第 4 条偏差 3.75 mil 但方向一致。
   ⇒ 4 个叶子是**走线离定位柱太近**（need 11.811 mil）。

3. **为什么此前查不到**：`pipeline3.js` 的 NPTH 普查（L4729-4756）只遍历
   `pcb_PrimitivePad`，而定位柱**不是焊盘**（EDA 探针：75 个 pad 里
   `metallization === false` 的有 0 个；目标位置附近 pad/via/region/fill/pour/
   polyline 的 bbox 中心全部不命中）。所以 `npthCount = 0`
   —— 这个 0 被读成「板上没有 NPTH」，把答案藏了 13 轮。

## 几何（权威，非猜测）

柱心 (531.17,−270.46) / (302.83,−270.46)，直径 23.62 mil（钻孔 T01=0.6mm）。
禁布盒边长 = 直径 + 2×need = 23.62 + 2×11.811 = **47.24 mil**：

    #0 [508, −294, 555, −247]
    #1 [279, −294, 326, −247]

安全校验（`out/_probe/npth-void-geometry.mjs`）：GTS 0/71、GBS 0/14、
GTL 0/105、GBL 0/44 —— **盒内 0 焊盘**，不会封死任何焊盘出线。

## 电气自洽性

`pipeline3.js` L4723-4727 原注释就预判过这条路：

> 合理的怀疑是不镀铜的定位柱/安装孔：**没有任何走线需要连到不镀铜的孔**，
> 所以给它罩 NO_WIRES 禁区在电气上是自洽的

## 与 §9.9 的区别（那次失败的原因）

§9.9 的失败是给 **4 条 GND 长槽**（31.5×59.1）罩禁区：GND 壳体脚**需要**连通，
罩偏会把通道堵死，且实测被走线穿过、叶子 4→7。

这次不同：
- 罩的是**不镀铜的圆孔**，电气上不需要任何走线连过去
- 盒子是**圆孔 + 等距余量**，与 DRC 的 need 完全对齐（不是猜的）
- 盒内 0 焊盘（§9.9 那次没做这项检查）

若这次也被穿过，那就是「布线器不尊重 `_copperVoids`」的第二个实例，
会显著收紧 §9.9 的结论（1/74 → 2/76）。
"""
import io
import json

P = 'designs/esp32-usbc.json'
d = json.loads(io.open(P, encoding='utf-8').read())

BOXES = [
    [508, -294, 555, -247],
    [279, -294, 326, -247],
]

WHY = (
    'TYPE-C 的 0.6mm 定位柱（NPTH，不镀铜圆孔）。几何取自 Gerber.zip 的 '
    'Drill_NPTH_Through.DRL 的 T01=0.60000mm（=23.62 mil）：柱心 (531.17,-270.46) 与 '
    '(302.83,-270.46)，与 DRC 报的障碍物 bbox 中心距离 0.0 mil、bbox 24.62 比孔大 1.00 mil'
    '（每侧 0.5 mil 余量）。盒子边长 = 直径 23.62 + 2×clearance need 11.811 = 47.24 mil。'
    '安全校验：GTS 0/71、GBS 0/14、GTL 0/105、GBL 0/44 闪点在盒内 —— 不封任何焊盘出线。'
    '动机：DRC 把这 2 个不镀铜定位柱归类为 "Slot Region to Track"，'
    '反复报 4 个 Clearance Error（need 11.811）。电气上自洽：不镀铜的孔不需要任何走线连过去。'
    'pipeline3.js 的 NPTH 普查只遍历焊盘，而定位柱不是焊盘 ⇒ npthCount 恒 0，'
    '所以自动探测永远找不到它们，只能声明式补。'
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
