import json
import subprocess
import os

d = json.load(open('test/_brief-baseline.json', encoding='utf-8'))
ideas = d['ideas']

# 重新编译每一条，看哪些输出里**没有** mountingHoles 字段
no_field = []
has_field = []
for idea in ideas:
    out = subprocess.run(
        ['node', 'scripts/idea2design.js', idea, '--dry'],
        capture_output=True, text=True, encoding='utf-8'
    )
    # --dry 只打印概要，不含完整 JSON；改用 -o 到临时文件
    tmp = os.path.join('out', '_probe', '_bt.json')
    if os.path.exists(tmp):
        os.remove(tmp)
    r = subprocess.run(
        ['node', 'scripts/idea2design.js', idea, '-o', tmp],
        capture_output=True, text=True, encoding='utf-8'
    )
    if not os.path.exists(tmp):
        no_field.append((idea, 'no-design', r.returncode))
        continue
    try:
        j = json.load(open(tmp, encoding='utf-8'))
    except Exception:
        no_field.append((idea, 'bad-json', r.returncode))
        continue
    if 'mountingHoles' in j and 'enclosure' in j:
        has_field.append(idea)
    else:
        no_field.append((idea, 'missing-fields', sorted(j.keys())[:6]))

print('含新字段: %d' % len(has_field))
print('不含新字段: %d' % len(no_field))
for x in no_field:
    print('   ', x)
