import json, os, subprocess, glob

DESIGNS = ['xtal-12m','button-led','imu-mpu6050','i2s-mic','i2s-amp',
           'esp32-speaker','esp32-imu','esp32-button','esp32-mic',
           'usbc-port','esp32-usbc','esp32-usbc-esd',
           'osc-60m','osc-ldo','osc-20m']

rows = []
for d in DESIGNS:
    dp = os.path.join('designs', d + '.json')
    if not os.path.exists(dp):
        rows.append((d, '-', 'MISSING-DESIGN', '', ''))
        continue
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
        rows.append((d, want.get('name'), 'NO-OUTPUT', '', ''))
        continue
    r = subprocess.run(['node', 'scripts/fabcheck.js', best, '--quiet'],
                       capture_output=True, text=True, encoding='utf-8')
    note = (r.stdout or '').strip().replace('\n', ' ')
    note = note.split('—', 1)[-1].strip() if '—' in note else note
    j = json.load(open(os.path.join(best, '_run.json'), encoding='utf-8'))
    g = j.get('gates') or {}
    met = 'leaves=%s route=%s exp=%s/%s add=%s/%s' % (
        g.get('drcLeafCount'), g.get('routeState'),
        g.get('exportsOk'), g.get('exportsTotal'),
        g.get('addExportsOk'), g.get('addExportsTotal'))
    rows.append((d, os.path.basename(best), r.returncode, note, met))

for d, dirn, code, note, met in rows:
    print('  %-16s exit=%-10s %-42s %s' % (d, code, dirn[:42], note[:40]))
    if met:
        print('  %-16s   %s' % ('', met))

ok = sum(1 for r in rows if r[2] == 0)
print()
print('fabcheck 通过 %d / %d' % (ok, len(rows)))
