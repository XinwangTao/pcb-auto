"""给 designs/esp32-usbc.json 加 4 条 _copperVoids（槽孔禁布区），几何来自钻孔文件。

## 为什么现在能写（上一轮不能）

上一轮我用遥测的 `at`/`rot`/`len` 猜「len 沿哪个轴」，两种假设都不吻合
（平均偏差 26.3 / 37.5 mil），所以**没有写**。

这一轮找到了权威来源：`Gerber.zip` → `Drill_PTH_Through.DRL` 的 **G85 槽段**，
它直接给槽中心线的两个端点坐标，不需要猜。

两条交叉验证都通过了：

1. **长度关系**：G85 段长 = 遥测 `len` − 直径
     47.244 − 31.496 = 15.748 ↔ 实测 15.75 ✓
     59.055 − 31.496 = 27.559 ↔ 实测 27.56 ✓
   （遥测 `len` 是胶囊**总长**，G85 是**中心线** —— 这是 Excellon 惯例）

2. **坐标变换是恒等缩放** `pcb_mil = drill_mm × 39.3700787`，不翻转：
     drill x 6.26684  → 246.72  ↔ 遥测 247  ✓
     drill y −3.18994 → −125.59 ↔ 遥测 −126 ✓
     drill x 14.91676 → 587.28  ↔ 遥测 587  ✓
     drill y −7.36985 → −290.15 ↔ 遥测 −290 ✓

   上一轮「两种朝向都不吻合」的真因不是朝向不确定，是我拿 **mm 和 mil 直接比**
   且误以为 Y 要翻转。

## 安全校验（对应代码 L4693 的风险「罩偏了会把通道堵死」）

在 `GTS`（阻焊开窗 = 焊盘）与 `GTL` 的 D03 闪点里数落在盒内的个数：
**GTS 0/71、GTL 0/105** —— 盒子里没有焊盘，不会封死任何焊盘的出线。

## 为什么用 inflateMil: 0（最小干预）

`inflateMil` 会把盒子按工艺净距外扩。第一版**不外扩**：只罩住槽本体，
让布线器不跨越槽。这是最小改动，风险最低；若不够再按实测加。
按本轮的规矩：先用权威几何做最小改动，实测，再决定要不要放大 ——
而不是一次把余量加满。
"""
import io
import json

P = 'designs/esp32-usbc.json'
d = json.loads(io.open(P, encoding='utf-8').read())

# 权威盒子（mil，PCB 坐标，已含刀具半径 0.4mm）
BOXES = [
    [231, -149, 262, -102],   # S1  T02 d=0.8mm  x=246.7
    [231, -320, 262, -261],   # S2  T02 d=0.8mm  x=246.7
    [572, -320, 603, -261],   # S3  T02 d=0.8mm  x=587.3
    [572, -149, 603, -102],   # S4  T02 d=0.8mm  x=587.3
]

WHY = (
    'TYPE-C 壳体的 GND 长圆孔（槽孔）。几何取自 Gerber.zip 的 '
    'Drill_PTH_Through.DRL 的 G85 槽段（不是猜的）：'
    '刀具 T02 d=0.80000mm，4 段中心线均在 x=6.26684 / 14.91676 mm、竖直（Δx=0）；'
    '交叉验证：G85 段长 0.39999/0.70000 mm = 遥测 len 47.244/59.055 mil − 直径 31.496 mil '
    '（47.244−31.496=15.748 ↔ 15.75；59.055−31.496=27.559 ↔ 27.56）；'
    '坐标变换为恒等缩放 pcb_mil = drill_mm × 39.3700787，四段 x/y 全部对上遥测 at（±0.5 mil）。'
    '安全校验：GTS 闪点 0/71、GTL 闪点 0/105 落在盒内 —— 不封任何焊盘的出线。'
    '动机：pipeline3.js L4693 记录「槽是焊盘孔不是填充，按 Fill 找必然 found:0」，'
    '所以自动探测永远不会建这个禁区；而 DRC 反复报 Slot Region to Track。'
    '这条路（声明式 _copperVoids）实测 73/73 声明即建成，是活的。'
)

if isinstance(d.get('_copperVoids'), list) and d['_copperVoids']:
    print('  已有 _copperVoids，先清空重建')
d['_copperVoids'] = [
    {
        'x0': b[0], 'y0': b[1], 'x1': b[2], 'y1': b[3],
        'inflateMil': 0,
        'why': WHY,
    }
    for b in BOXES
]

io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print(f'  已写入 {len(BOXES)} 条 _copperVoids 到 {P}')

# 回读校验
back = json.loads(io.open(P, encoding='utf-8').read())
assert len(back['_copperVoids']) == 4, '回读条数不对'
for i, b in enumerate(back['_copperVoids']):
    assert b['x1'] > b['x0'] and b['y1'] > b['y0'], f'#{i} 盒子倒置'
    print(f"  回读 #{i}: [{b['x0']}, {b['y0']}, {b['x1']}, {b['y1']}] inflate={b['inflateMil']}")
print('  四条盒子均 x1>x0 且 y1>y0（代码 L4528 会拒倒置盒子）')
