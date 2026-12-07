import json, os, glob

DESIGNS = ['xtal-12m','button-led','imu-mpu6050','i2s-mic','i2s-amp',
           'esp32-speaker','esp32-imu','esp32-button','esp32-mic',
           'usbc-port','esp32-usbc','esp32-usbc-esd']

print('  %-16s %-7s %-13s %-9s %-9s %s' % ('设计', 'leaves', 'route', 'exports', 'addExp', '耗时'))
bad = 0
for d in DESIGNS:
    dp = os.path.join('designs', d + '.json')
    want = json.load(open(dp, encoding='utf-8'))
    names = {want.get('name'), want.get('friendly')}
    best, best_m = None, 0
    for sub in glob.glob(os.path.join('out', '*')):
        if not os.path.isdir(sub) or os.path.basename(sub).startswith('_'):
            continue
        snap = os.path.join(sub, '_design.snapshot.json')
        rj = os.path.join(sub, '_run.json')
        if not (os.path.exists(snap) and os.path.exists(rj)):
            continue
        try:
            s = json.load(open(snap, encoding='utf-8'))
        except Exception:
            continue
        if s.get('name') in names:
            m = os.path.getmtime(rj)
            if m > best_m:
                best_m, best = m, sub
    if not best:
        print('  %-16s NO-OUTPUT' % d)
        bad += 1
        continue
    j = json.load(open(os.path.join(best, '_run.json'), encoding='utf-8'))
    g = j.get('gates') or {}
    leaves = g.get('drcLeafCount')
    route = g.get('routeState')
    ex = '%s/%s' % (g.get('exportsOk'), g.get('exportsTotal'))
    ax = '%s/%s' % (g.get('addExportsOk'), g.get('addExportsTotal'))
    el = (j.get('elapsedMs') or 0) / 1000
    ok = (leaves == 0 and route == 'completed'
          and g.get('exportsOk') == g.get('exportsTotal') == 6
          and g.get('addExportsOk') == g.get('addExportsTotal') == 2)
    if not ok:
        bad += 1
    print('  %-16s %-7s %-13s %-9s %-9s %.0fs %s'
          % (d, leaves, route, ex, ax, el, '' if ok else '  <-- 不符'))

print()
print('leaves=0 / route=completed / exports 6/6 / addExports 2/2 : %d/%d'
      % (len(DESIGNS) - bad, len(DESIGNS)))
