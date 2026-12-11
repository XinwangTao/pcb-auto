"""修 prove-abs-coord 的注入④：它依赖 15pl29e 的基线项，而那一项已因修好被移除。

改成用剩下的 ESP32S3_Wireless_Mic_V3 做「已登记项修好 → 提示缩小基线」的注入。

## 为什么这不算「为了让测试通过而改测试」

基线缩小是闸门自己要求的（判据③ 提示「请缩小」）——那是正确行为。
而这个反向证明脚本是**外部量具**，它硬编码了「哪个项在基线里」这个会变的事实。
量具应当从基线文件里读，而不是写死名字。
"""
import io

P = 'out/_probe/prove-abs-coord.py'
s = io.open(P, encoding='utf-8').read()

OLD = """def inj_fix_baseline(tmp):
    \"\"\"把已登记的不一致改回一致 → 应提示缩小基线。\"\"\"
    p = os.path.join(tmp, 'out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530/_run.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['boardWidthMil'] = 1750
    j['boardHeightMil'] = 1375
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))"""

NEW = """def inj_fix_baseline(tmp):
    \"\"\"把**基线里现有的某个登记项**改回一致 → 应提示缩小基线。

    不写死设计名：基线会随问题修好而缩小（闸门判据③ 主动要求）。
    量具从基线文件读当前登记了什么，而不是记住某一轮的名字。
    实测踩过：原来写死 15pl29e，那一项被移除后这条注入就永远失败 ——
    而失败的原因不是闸门坏了，是量具过期了。
    \"\"\"
    bp = os.path.join(tmp, 'docs/ABS-COORD-BASELINE.json')
    bl = json.loads(io.open(bp, encoding='utf-8').read())
    names = list((bl.get('known') or {}).keys())
    assert names, '基线里一条登记都没有 —— 这条注入无从做起'
    target = names[0]
    # 找到该设计的产物 _run.json
    found = False
    for d in os.listdir(os.path.join(tmp, 'out')):
        rp = os.path.join(tmp, 'out', d, '_run.json')
        sp = os.path.join(tmp, 'out', d, '_design.snapshot.json')
        if not (os.path.exists(rp) and os.path.exists(sp)):
            continue
        snap = json.loads(io.open(sp, encoding='utf-8').read())
        if snap.get('name') != target:
            continue
        # 找该设计的声明板尺寸
        for f in os.listdir(os.path.join(tmp, 'designs')):
            dp = os.path.join(tmp, 'designs', f)
            dj = json.loads(io.open(dp, encoding='utf-8').read())
            if dj.get('name') != target:
                continue
            rj = json.loads(io.open(rp, encoding='utf-8').read())
            rj['boardWidthMil'] = dj['boardWidthMil']
            rj['boardHeightMil'] = dj['boardHeightMil']
            io.open(rp, 'w', encoding='utf-8').write(json.dumps(rj, ensure_ascii=False, indent=2))
            found = True
            break
        if found:
            break
    assert found, f'找不到 {target} 的产物/设计文件'"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# make_tmp 需要把 Mic_V3 的产物也复制进去（之前只有两个）
OLD2 = """    for src, dst in [
        ('out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126', 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126'),
        ('out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530', 'out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530'),
    ]:
        os.makedirs(os.path.join(tmp, dst))
        for f in ['_run.json', '_design.snapshot.json']:
            p = os.path.join(src, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(tmp, dst, f))"""

NEW2 = """    # 复制「基线里登记的那些设计」的产物 + 一个板尺寸一致的设计作对照。
    # 从基线文件读当前登记项，不写死名字。
    bl = json.loads(io.open('docs/ABS-COORD-BASELINE.json', encoding='utf-8').read())
    wanted = set((bl.get('known') or {}).keys()) | {'AI_ESP32_C3_最小系统_13pc12u'}
    for d in os.listdir('out'):
        if d.startswith('_') or d == 'latest':
            continue
        src = os.path.join('out', d)
        snap = os.path.join(src, '_design.snapshot.json')
        if not os.path.exists(snap):
            continue
        name = json.loads(io.open(snap, encoding='utf-8').read()).get('name')
        if name not in wanted:
            continue
        dst = os.path.join(tmp, 'out', d)
        os.makedirs(dst)
        for f in ['_run.json', '_design.snapshot.json']:
            p = os.path.join(src, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(dst, f))
    # 基线里登记的设计也要有对应的 designs/*.json（注入④ 要读声明板尺寸）
    for f in os.listdir('designs'):
        if not f.endswith('.json'):
            continue
        try:
            dj = json.loads(io.open(os.path.join('designs', f), encoding='utf-8').read())
        except Exception:
            continue
        if dj.get('name') in (bl.get('known') or {}):
            shutil.copyfile(os.path.join('designs', f), os.path.join(tmp, 'designs', f))"""

assert s.count(OLD2) == 1, 'make_tmp 锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改注入④：从基线文件读当前登记项，不写死名字')
