"""反向证明 test/antenna-keepout-geometry.mjs 能抓到「禁区与摆放漂移」。

四处注入，每处改一个**设计文件**（模拟真实会发生的漂移方式）：
  ① 改 _placement 的 y（模组挪了，禁区没跟着改）→ y1 必须红
  ② 改 _antennaKeepout 的 y1 往焊盘区里挪 50 mil → y1 必须红（压焊盘）
  ③ 把禁区 x 整体平移 30 mil → x 中心必须红
  ④ 从 allowDesignators 里删掉模组位号 → 必须红（流水线会自伤）

每处改完都要还原。④ 特别重要：它防的是「模组把自己判成侵入者」这种自伤，
成本为零但不写就会被下一次构建打回来。
"""
import io
import json
import re
import subprocess
import sys

GATE = 'test/antenna-keepout-geometry.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run():
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def fails_of(out):
    return [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]


results = []


def inject(label, path, mutate, expect_kw):
    orig = io.open(path, encoding='utf-8').read()
    d = json.loads(orig)
    mutate(d)
    io.open(path, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2))
    code, out = run()
    fl = fails_of(out)
    hit = any(expect_kw in l for l in fl)
    results.append((label, code == 1 and hit, code,
                    '%d 条 FAIL，含「%s」=%s' % (len(fl), expect_kw, hit)))
    io.open(path, 'w', encoding='utf-8').write(orig)


# ① 模组挪了、禁区没跟着改
def m1(d):
    d['_placement']['U1']['y'] += 40
inject('① 模组 y 挪 40 mil（禁区未跟随）', 'designs/esp32-usbc.json', m1, '禁区 y1')

# ② 禁区往焊盘区里挪（压焊盘）
def m2(d):
    d['_antennaKeepout']['y1'] += 50
inject('② 禁区 y1 推进焊盘区 50 mil', 'designs/esp32-usbc.json', m2, '禁区 y1')

# ③ 禁区 x 整体平移
def m3(d):
    d['_antennaKeepout']['x0'] += 30
    d['_antennaKeepout']['x1'] += 30
inject('③ 禁区 x 整体平移 30 mil', 'designs/esp32-usbc.json', m3, 'x 中心')

# ④ allowDesignators 丢了模组
def m4(d):
    d['_antennaKeepout']['allowDesignators'] = []
inject('④ allowDesignators 删空', 'designs/esp32-usbc.json', m4, 'allowDesignators')

# 恢复后必须 PASS
code, out = run()
results.append(('恢复后 → PASS', code == 0, code, 'exit=%s' % code))

print('反向证明：禁区几何闸门能不能抓到漂移')
print('=' * 74)
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  %-38s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('四处漂移全部被抓到' if allok else '有漂移没被抓到 —— 这道闸门形同虚设')
sys.exit(0 if allok else 1)
