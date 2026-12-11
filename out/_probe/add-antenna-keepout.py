"""给 esp32-usbc / esp32-usbc-esd 补 _antennaKeepout（天线正前方禁布区）。

依据链（每一环都可复核，不掺"我觉得"）：
  ① y1 = cy ∓ back —— 用 8 个手工配置交叉验证，**8/8 复现**
     （out/_probe/validate-keepout-y1.mjs）
  ② y0 = 板边 —— 8/8 复现（同上）
  ③ x = cx ± halfW —— 窄版公式，被 mic-esp32s3-v4/v5/v6a 三个配置逐位证实
     （那三个的禁区正好是 748×10 mil，且实测 padsInBox=0）
  ④ 离线碰撞预测：用真实产物 PnP + 封装尺寸表逐器件判，
     ±40 mil 邻域内**一个器件都没有**（out/_probe/check-unknown-parts.mjs）
  ⑤ 两个设计都有真实产物（esp32-usbc → 13pc12u-20261207-211552；
     esp32-usbc-esd → 15pl29e-20261206-141003，name 与板框均一致）

⚠ 这是**推导**，不是实测。why 字段里必须写明这一点，不能伪装成人工调过。
   与现有 8 个手工配置的区别在于：那些有 A/B 实验（240 mil vs 10 mil 的 DRC 叶子
   62 vs 33），我这两个没有。所以 why 里要明确说「未经 A/B 实测」。
"""
import io
import json

MM_PER_MIL = 0.0254
CASES = [
    {
        'path': 'designs/esp32-usbc.json',
        'mod': 'U1',
        'back_mm': 6.90, 'halfw_mm': 9.00,
        'run': 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552',
    },
    {
        'path': 'designs/esp32-usbc-esd.json',
        'mod': 'U1',
        'back_mm': 6.90, 'halfw_mm': 9.00,
        'run': 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003',
    },
]

for c in CASES:
    s = io.open(c['path'], encoding='utf-8').read()
    d = json.loads(s)
    if '_antennaKeepout' in d:
        print('  已有 _antennaKeepout，跳过: ' + c['path'])
        continue

    mod = c['mod']
    P = d['_placement'][mod]
    W, H = d['boardWidthMil'], d['boardHeightMil']
    back = round(c['back_mm'] / MM_PER_MIL)
    halfw = round(c['halfw_mm'] / MM_PER_MIL)
    rot = P['rot']

    if rot == 180:
        K = {'x0': P['x'] - halfw, 'x1': P['x'] + halfw, 'y0': -H, 'y1': P['y'] - back}
        side_txt = '-Y（板下边缘）'
    elif rot == 0:
        K = {'x0': P['x'] - halfw, 'x1': P['x'] + halfw, 'y0': P['y'] + back, 'y1': 0}
        side_txt = '+Y（板上边缘）'
    else:
        print('  rot=%s 不在 0/180，跳过: %s' % (rot, c['path']))
        continue

    why = (
        'ESP32-C3-WROOM-02 的 PCB 天线在模组短端，%s 以 rot=%d 放置使天线朝 %s。',
        ' 本条由**公式推导**，非人工 A/B 实测：\n'
        '  · y1 = cy ∓ back = %d ∓ %d（back 是焊盘中心→后端，18.02×20.00mm 实测几何）\n'
        '  · y0 = 板边 %d mil\n'
        '  · x = cx ± halfW = %d ± %d（窄版公式，被 mic-esp32s3-v4/v5/v6a 三个配置逐位证实）\n'
        ' 公式本身的证据：8 个手工配置交叉验证，y1 与 y0 均 8/8 复现\n'
        '  （out/_probe/validate-keepout-y1.mjs）。\n'
        ' 用 pcb_PrimitiveRegion(layer=12 MULTI, ruleType=[5 禁线,6 禁填充,7 禁覆铜]) 表达；\n'
        '  **故意不含 ruleType=2(禁元件)**：模组自身必须坐在这个位置上，对它禁元件会与自身冲突。\n'
        ' 【离线碰撞预测】用真实产物 PnP + 封装尺寸表逐器件判，±40mil 邻域内一个器件都没有\n'
        '  （out/_probe/check-unknown-parts.mjs）；封装未知的 H1/SW1/U2/USB1 也逐个查过坐标。\n'
        ' 【未经 A/B 实测】现有 8 个手工配置有「240mil 版 DRC 叶子 62 vs 10mil 版 33」这类实证，\n'
        '  本条没有，只有上面的推导与离线预测。首次构建后应核对 antennaKeepout 遥测的\n'
        '  intruders / padsInBox / overhangMil 三项全 0，再据实收紧或放宽。'
    )
    why = why[0] % (mod, rot, side_txt) + why[1] % (
        P['y'], back, K['y0'], P['x'], halfw)

    K['why'] = why
    K['allowDesignators'] = [mod]
    K['minGapMilToOthers'] = 0

    # 保持键序：_antennaKeepout 放在 _placement 之后
    out = {}
    for k, v in d.items():
        out[k] = v
        if k == '_placement':
            out['_antennaKeepout'] = K
    if '_antennaKeepout' not in out:
        out['_antennaKeepout'] = K

    io.open(c['path'], 'w', encoding='utf-8').write(
        json.dumps(out, ensure_ascii=False, indent=2) + '\n')
    print('  已加禁区 %s  rot=%d  [%d, %d, %d, %d]  高 %d mil' % (
        c['path'], rot, K['x0'], K['y0'], K['x1'], K['y1'], K['y1'] - K['y0']))
