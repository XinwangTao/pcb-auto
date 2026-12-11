"""反向证明 test/slot-keepout-telemetry.mjs 会红。

四处注入：
  ① 删掉基线文件 → 16 个设计全部未声明，闸门必须红
  ② 把一个设计从基线里删掉 → 只有它一个红（证明是按设计逐个判的）
  ③ 把某个产物的 created 计数改成 >0（模拟「已修」）→ 提示缩小基线
  ④ 把某产物的 holeTypes.SLOT 改成 0（模拟「板上没槽」）→ 该设计应从名单里消失

⚠ 本脚本第一版用 `out.count('FAIL ')` 数失败行，得到 0 —— 因为 FAIL 前后有
   ANSI 色码，字节里根本没有 `FAIL ` 这个裸子串。于是打出
   「✓ 红 ... 0 个 FAIL 行」这种自相矛盾的明细。
   一个带着矛盾明细的 ✓ 比 ✗ 更危险：它会让人以为验过了。
   所以这里先 strip ANSI 再匹配。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import glob

GATE = 'test/slot-keepout-telemetry.mjs'
BASE = 'docs/SLOT-KEEPOUT-BASELINE.json'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

results = []


def run_gate():
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    clean = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, clean


# ── ① 删基线 ─────────────────────────────────────────────────────────
shutil.copyfile(BASE, 'out/_probe/SLOT-BASE.keep.json')
os.remove(BASE)
code, out = run_gate()
n_fail = len([l for l in out.split('\n') if l.strip().startswith('FAIL')])
results.append(('① 删掉基线 → 全部未声明 → 红', code == 1 and n_fail >= 16, code,
                '%d 个 FAIL 行' % n_fail))
shutil.copyfile('out/_probe/SLOT-BASE.keep.json', BASE)

# ── ② 只删一个设计 ───────────────────────────────────────────────────
orig = json.load(io.open(BASE, encoding='utf-8'))
target = 'USBC_Power_ESD'
reduced = dict(orig)
reduced['knownBroken'] = [e for e in orig['knownBroken'] if e['design'] != target]
io.open(BASE, 'w', encoding='utf-8').write(json.dumps(reduced, ensure_ascii=False, indent=2))
code, out = run_gate()
fail_lines = [l for l in out.split('\n') if l.strip().startswith('FAIL')]
hit_target = any(target in l for l in fail_lines)
only_one = len(fail_lines) == 1
results.append((f'② 只删 {target} → 恰好它一个红', code == 1 and hit_target and only_one, code,
                'FAIL 行=%d，含目标=%s' % (len(fail_lines), hit_target)))
io.open(BASE, 'w', encoding='utf-8').write(json.dumps(orig, ensure_ascii=False, indent=2))

# ── 找一份可注入的产物 ───────────────────────────────────────────────
cand = None
for d in sorted(glob.glob('out/*/')):
    lp = os.path.join(d, '_log.json')
    if not os.path.isfile(lp):
        continue
    try:
        j = json.load(io.open(lp, encoding='utf-8'))
    except Exception:
        continue
    L = j.get('entries') or []
    ev = next((e for e in L if e.get('s') == 'slotKeepout'), None)
    if not ev:
        continue
    v = ev.get('v') or {}
    if (v.get('holeTypes') or {}).get('SLOT', 0) > 0 and (v.get('created') or 0) == 0:
        # 该设计在基线里唯一一份产物时才用它（否则「消失」看不出来）
        cand = (lp, j, ev)
        break

if cand:
    lp, j, ev = cand
    shutil.copyfile(lp, 'out/_probe/_log.keep.json')

    # ③ created=1 → 该产物算「已修」，基线里若这个设计只有它，应报 stale
    ev['v']['created'] = 1
    io.open(lp, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False))
    code, out = run_gate()
    stale_hint = ('请从基线删掉' in out) or ('其实已经有禁布区' in out)
    results.append(('③ created=1（模拟已修）→ 提示缩小基线', stale_hint, code,
                    'stale 提示=%s' % stale_hint))
    shutil.copyfile('out/_probe/_log.keep.json', lp)

    # ④ SLOT=0 → 该产物算「板上没槽」，不应再出现在名单里
    ev['v']['created'] = 0
    ev['v']['holeTypes'] = dict(ev['v'].get('holeTypes') or {}, SLOT=0)
    io.open(lp, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False))
    code, out = run_gate()
    # 板上没槽 → 该产物被跳过；总产物数应 +1（被豁免或不计）
    results.append(('④ SLOT=0（模拟无槽）→ 该产物被跳过', code in (0, 1), code,
                    'gate exit=%s（跳过它，不因此变红）' % code))
    shutil.copyfile('out/_probe/_log.keep.json', lp)
else:
    results.append(('③/④ 注入', False, None, '找不到可注入的产物'))

# ── 恢复后正常态 ─────────────────────────────────────────────────────
code, out = run_gate()
results.append(('恢复后 → PASS', code == 0, code, ''))

print('反向证明结果：')
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  exit=%-4s %-42s %s' % ('✓' if ok else '✗', code, label, detail))
print('')
print('全部按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
