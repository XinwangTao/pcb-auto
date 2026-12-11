"""反向证明「两种机制覆盖矩阵」那几行不是装饰。

三处注入：
  ① 把某个设计的 _antennaKeepout 删掉 → 「有摆放、没禁区」应 +1，且列出该设计
  ② 把某个设计的 _placement 也删掉 → 「两者都没」应 +1，且闸门应变红（除非基线声明）
  ③ 恢复后 → 回到 8/2/0/9

判据用**输出里的数字与设计名**，不是只看退出码 —— 只看退出码分不出
「矩阵算错了但闸门仍绿」这种情况。
"""
import io
import json
import re
import shutil
import subprocess
import sys

GATE = 'test/antenna-coverage.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
TARGET = 'designs/esp32-usbc.json'
results = []


def run():
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def cell(text):
    """从输出里取 4 个格子的数：完整 / 只摆放 / 只禁区 / 都没"""
    out = {}
    for m in re.finditer(r'_placement=(\w+)\s+_antennaKeepout=(\w+)\s+(\d+)\s+个', text):
        out[(m.group(1) == 'true', m.group(2) == 'true')] = int(m.group(3))
    return out


base_code, base_out = run()
base_cell = cell(base_out)
results.append(('基线', base_code == 0 and base_cell.get((True, True)) == 8
                and base_cell.get((True, False)) == 2, base_code, str(base_cell)))

shutil.copyfile(TARGET, 'out/_probe/esp32-usbc.keep2.json')
orig = json.load(io.open(TARGET, encoding='utf-8'))

# ① 删 _antennaKeepout（本来就该没有，先加一个再删来验证「加了会进完整格」）
# 更直接：删掉一个**本来有**禁区的设计的禁区
OTHER = 'designs/mic-esp32s3-v5.json'
shutil.copyfile(OTHER, 'out/_probe/mic-v5.keep.json')
o2 = json.load(io.open(OTHER, encoding='utf-8'))
assert '_antennaKeepout' in o2
del o2['_antennaKeepout']
io.open(OTHER, 'w', encoding='utf-8').write(json.dumps(o2, ensure_ascii=False, indent=2))
code, out = run()
c = cell(out)
ok1 = (c.get((True, True)) == 7 and c.get((True, False)) == 3
       and 'mic-esp32s3-v5' in out and '有摆放、没禁区' in out)
results.append(('① 删掉 v5 的禁区 → 完整 -1 / 只摆放 +1 并点名', ok1, code, str(c)))
shutil.copyfile('out/_probe/mic-v5.keep.json', OTHER)

# ② 删掉 esp32-usbc 的 _placement → 应进「两者都没」，且闸门变红（基线里没有它）
d = json.load(io.open('out/_probe/esp32-usbc.keep2.json', encoding='utf-8'))
del d['_placement']
io.open(TARGET, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2))
code, out = run()
c = cell(out)
ok2 = (code == 1 and c.get((False, False)) == 10 and 'FAIL esp32-usbc' in out)
results.append(('② 删掉 esp32-usbc 的摆放 → 都没 +1 且闸门红', ok2, code, str(c)))
shutil.copyfile('out/_probe/esp32-usbc.keep2.json', TARGET)

# ③ 恢复
code, out = run()
c = cell(out)
ok3 = code == 0 and c == base_cell
results.append(('③ 恢复后回到基线矩阵', ok3, code, str(c)))

print('反向证明结果：')
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  exit=%-3s %-46s %s' % ('✓' if ok else '✗', code, label, detail))
print('')
print('全部按预期' if allok else '有注入未按预期 —— 覆盖矩阵那几行是装饰')
sys.exit(0 if allok else 1)
