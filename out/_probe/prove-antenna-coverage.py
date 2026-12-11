"""反向证明 test/antenna-coverage.mjs 会红。

三处注入，每处跑一次闸门记录退出码，然后恢复：
  ① 删掉基线文件（临时改名）→ 9 个未覆盖必须让闸门红
  ② 从某个设计的 _placement 里删掉模组位号 → 「有表但表里没模组」必须红
     （这条证明判据不是「有没有 _placement」这么粗）
  ③ 把一个已知有 _placement 的设计改回没有 → 基线里没有它 → 必须红

任何一处仍绿，说明那条断言是假的。
"""
import io
import json
import os
import shutil
import subprocess
import sys

GATE = 'test/antenna-coverage.mjs'
BASE = 'docs/ANTENNA-COVERAGE-BASELINE.json'
DESIGN = 'designs/esp32-usbc.json'
results = []


def run_gate():
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    return r.returncode, (r.stdout or '') + (r.stderr or '')


# ── ① 删基线 ─────────────────────────────────────────────────────────
shutil.copyfile(BASE, 'out/_probe/ANTENNA-BASE.keep.json')
os.remove(BASE)
code, out = run_gate()
results.append(('① 删掉基线 → 9 个未覆盖必须红', code == 1, code,
                [l.strip() for l in out.split('\n') if 'FAIL' in l][:2]))
shutil.copyfile('out/_probe/ANTENNA-BASE.keep.json', BASE)

# ── ② 表里没有模组位号 ───────────────────────────────────────────────
shutil.copyfile(DESIGN, 'out/_probe/esp32-usbc.keep.json')
d = json.load(io.open(DESIGN, encoding='utf-8'))
assert 'U1' in d['_placement'], '前提不成立：esp32-usbc._placement 里没有 U1'
del d['_placement']['U1']
io.open(DESIGN, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2))
code, out = run_gate()
results.append(('② _placement 里删掉 U1 → 必须红', code == 1, code,
                [l.strip() for l in out.split('\n') if 'FAIL' in l][:2]))
shutil.copyfile('out/_probe/esp32-usbc.keep.json', DESIGN)

# ── ③ 已知覆盖的设计变回没有，且基线里没有它 ─────────────────────────
d2 = json.load(io.open('out/_probe/esp32-usbc.keep.json', encoding='utf-8'))
del d2['_placement']
io.open(DESIGN, 'w', encoding='utf-8').write(json.dumps(d2, ensure_ascii=False, indent=2))
code, out = run_gate()
results.append(('③ 整张表删掉（基线里没它）→ 必须红', code == 1, code,
                [l.strip() for l in out.split('\n') if 'FAIL' in l][:2]))
shutil.copyfile('out/_probe/esp32-usbc.keep.json', DESIGN)

# ── 恢复后的正常态 ───────────────────────────────────────────────────
code, out = run_gate()
results.append(('恢复后 → 应 PASS', code == 0, code, []))

print('反向证明结果：')
allok = True
for label, ok, code, fails in results:
    if not ok:
        allok = False
    print('  %s  exit=%s  %s' % ('✓' if ok else '✗', code, label))
    for f in fails:
        print('      ' + f[:120])
print('')
print('全部注入都让闸门按预期变化' if allok else '有注入未按预期变化 —— 那些断言是假的')
sys.exit(0 if allok else 1)
