"""给 mic-esp32s3-v3.json 加 3 条禁布区（2 个 NPTH 定位柱 + 1 个 MEMS 开口）。

## 几何来源（全部实测，不是估的）

### 2 条来自 0.6mm NPTH 定位柱

`Drill_NPTH_Through.DRL` 的 T01=0.60000mm（=23.62 mil）：
    (186.54, -2674.17) mil
    (186.54, -2445.83) mil

DRC 报的障碍物 bbox（slotGeoCmp）：
    [174, -2686, 199, -2662]  中心 (186.5, -2674)  wh 25×25
    [174, -2458, 199, -2434]  中心 (186.5, -2446)  wh 25×25

**中心距 < 1 mil** —— 与 §9.11 在 esp32-usbc 上查明的机制完全同构
（0.6mm NPTH 定位柱，25×25 mil 障碍物，被 DRC 记成 `Slot Region to Track`）。

禁布盒边长 = 直径 23.62 + 2×need 11.811 = 47.24 mil：
    #0 [163, -2698, 210, -2651]
    #1 [163, -2470, 210, -2423]

### 1 条来自 MEMS 硅麦的封装开口

slotGeoCmp 第 3 条：bbox [642, -240, 658, -223]  中心 (650, -231.5)  wh 17×17
这是 `_copperVoids` 机制的经典用法（§7.35 注释里 d13 的 U4 MEMS 开口就是这一类）：
封装内部自带开口，读不出来，只能由设计文件声明。

禁布盒边长 = 21 + 2×11.811 ≈ 44.6 → 取 45：
    #2 [628, -254, 673, -209]

## 为什么这次要谨慎

第 19 轮我在 `USBC_Power_ESD` 上加过同样的盒子，结果对照实验证明**无用**
（B 组无盒也 0 叶子）。那次错在：盒子坐标取自走了 expand 的旧产物坐标系。

这次不同：
- 产物板 1625×3700，设计声明 1300×3700 —— **板宽不一致**（走了 expand x-only）
- 所以**不能直接搬 slotGeoCmp 的坐标**！

等等 —— 这里必须停下来。slotGeoCmp 的坐标是**产物坐标系**（1625 宽），
而 `_copperVoids` 是**设计坐标系**（1300 宽）。两者 x 差 162.5 的一半 = 81.25 mil。

必须先确认坐标系再动手。这个脚本只做「检查」，不改文件。
"""
import io
import json

P = 'designs/mic-esp32s3-v3.json'
d = json.loads(io.open(P, encoding='utf-8').read())

print('设计声明板:', d['boardWidthMil'], 'x', d['boardHeightMil'])
print('已有 _copperVoids:', d.get('_copperVoids'))
print('已有 _antennaKeepout:', d.get('_antennaKeepout'))

# 产物板尺寸
try:
    r = json.loads(io.open('out/ESP32S3_Wireless_Mic_V3-20261208-031629/_run.json',
                           encoding='utf-8').read())
    print('产物板:', r['boardWidthMil'], 'x', r['boardHeightMil'])
    print('')
    print('★ 板宽不一致：设计', d['boardWidthMil'], 'vs 产物', r['boardWidthMil'])
    print('  比例 rx =', round(r['boardWidthMil'] / d['boardWidthMil'], 4))
    print('')
    print('X 坐标换算（设计坐标系 ← 产物坐标系）：')
    print('  两者都是 PCB 绝对坐标（x: 0..W），板中心分别在',
          d['boardWidthMil'] / 2, '和', r['boardWidthMil'] / 2)
    print('  实测：DRC 报的 NPTH 障碍物中心 x = 186.5（产物系）')
    print('       钻孔文件里柱心 x = 186.54（产物系）—— 一致')
    print('')
    print('  ⚠ 但 _copperVoids 是在**设计坐标系**里建 region 的。')
    print('     设计板宽 1300，产物板宽 1625，expand 只扩了右边？还是两边？')
    print('     这直接决定 x 要怎么换算。**不能猜。**')
except FileNotFoundError:
    print('（无产物）')

print('')
print('→ 本脚本只做检查，未修改文件。')
print('→ 下一步必须先确认 expand 的坐标基准，再决定盒子坐标。')
