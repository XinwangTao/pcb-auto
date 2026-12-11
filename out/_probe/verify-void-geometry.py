"""确定性验证：禁布区里到底还有没有走线？

## 为什么这个比数叶子强

数 DRC 叶子是**统计推断**：Mic_V3 的 Slot Region 历史值是 0,2,3,10,11，
所以「0」和「2」都在噪声范围内，n=1 无法区分。

但「禁布区建成后，区内还有没有走线」是**几何事实**：
NO_WIRES 区域如果生效，布线器就不会把走线送进去。
这条不需要重复实验，一次构建就能查。

## 怎么查

从 `_log.json` 读：
  · `copperVoids` 的 keepoutBox（实际建成的禁区）
  · 走线几何 —— 看有没有 telemetry 记录了走线坐标

如果拿不到走线坐标，就退回看 DRC 报的违规点：
  有禁布区的产物里，落在 keepoutBox 内的 `Slot Region to Track` 违规点数应为 0。
"""
import io
import json
import os

D_WITH = 'out/ESP32S3_Wireless_Mic_V3-20261208-034125'   # 有 3 条禁布区
D_NO = 'out/ESP32S3_Wireless_Mic_V3-20261208-040610'     # 对照，无禁布区


def load(d):
    lg = json.load(io.open(os.path.join(d, '_log.json'), encoding='utf-8'))
    run = json.load(io.open(os.path.join(d, '_run.json'), encoding='utf-8'))
    return {e['s']: e.get('v') for e in (lg.get('entries') or [])
            if isinstance(e, dict) and e.get('s')}, run


def box_of(v):
    inf = v.get('inflateMil') or 0
    return (v['x0'] - inf, v['y0'] - inf, v['x1'] + inf, v['y1'] + inf)


def inside(pt, box):
    return box[0] <= pt[0] <= box[2] and box[1] <= pt[1] <= box[3]


for label, d in [('有 3 条禁布区', D_WITH), ('对照：无禁布区', D_NO)]:
    print('=' * 78)
    print(label, d[-15:])
    tele, run = load(d)

    cv = tele.get('copperVoids') or {}
    boxes = []
    if isinstance(cv, dict) and cv.get('list'):
        for it in cv['list']:
            if it.get('keepoutBox'):
                boxes.append((it['i'], tuple(it['keepoutBox'])))
    print(f'  建成的禁布区：{len(boxes)} 条')
    for i, b in boxes:
        print(f'    #{i} keepout={list(b)}')

    dl = tele.get('drcLeaves') or {}
    sample = dl.get('sample') or []
    slot_pts = [(s['x'], s['y']) for s in sample if s.get('ot') == 'Slot Region to Track']
    print(f'  DRC 报的 Slot Region 违规点：{len(slot_pts)} 个')
    for p in slot_pts:
        print(f'    {p}')

    if boxes:
        hits = [(p, i) for p in slot_pts for i, b in boxes if inside(p, b)]
        print(f'  ★ 落在禁布区**内**的违规点：{len(hits)} 个')
        if hits:
            for p, i in hits:
                print(f'    {p} 在 #{i} 内 —— 禁布区没生效！')
        else:
            print('    （没有违规点落在禁布区内 ⇒ NO_WIRES 生效）')
    else:
        # 对照组：检查这些违规点是否**落在有禁布区那次的盒子位置**上
        print('  这些违规点是否落在「有禁布区」那次的盒子位置上？')
        tele2, _ = load(D_WITH)
        cv2 = tele2.get('copperVoids') or {}
        boxes2 = [tuple(it['keepoutBox']) for it in (cv2.get('list') or [])
                  if it.get('keepoutBox')]
        for p in slot_pts:
            hit = [b for b in boxes2 if inside(p, b)]
            print(f'    {p} → {"落在 " + str(hit[0]) if hit else "不在任何盒子内"}')
    print()
