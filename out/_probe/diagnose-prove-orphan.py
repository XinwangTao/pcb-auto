"""诊断 prove-orphan 的 make_tmp：为什么孤儿产物没被复制进去。"""
import json
import os

bl = json.loads(open('docs/ORPHAN-ARTIFACTS.json', encoding='utf-8').read())
orphan_name = next(iter(bl['orphans']))
print(f'基线里第一个孤儿名: {orphan_name!r}')

# 找该名字的产物目录
found = []
for d in sorted(os.listdir('out'), reverse=True):
    if d.startswith('_') or d == 'latest':
        continue
    sp = os.path.join('out', d, '_design.snapshot.json')
    if not os.path.exists(sp):
        continue
    name = json.loads(open(sp, encoding='utf-8').read()).get('name')
    if name == orphan_name:
        found.append(d)
print(f'找到 {len(found)} 个产物目录: {found[:3]}')

# make_tmp 的逻辑复刻
picked = []
for d in sorted(os.listdir('out'), reverse=True):
    if d.startswith('_') or d == 'latest':
        continue
    sp = os.path.join('out', d, '_design.snapshot.json')
    if not os.path.exists(sp):
        continue
    name = json.loads(open(sp, encoding='utf-8').read()).get('name')
    if name in ('AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_15pl29e') and len(picked) < 2:
        picked.append(d)
    if name == orphan_name and not any(x == orphan_name for x in [name]):
        picked.append(d)
        break
print(f'make_tmp 会选: {picked}')

# 关键：那个 if 条件
print()
print('问题在这里：')
print("  if name == orphan_name and not any(x == orphan_name for x in [name]):")
print("  not any(x == orphan_name for x in [name]) —— [name] 里只有一个 name，")
print("  所以 name == orphan_name 时这个条件恒为 False ⇒ 永远不 append。")
print("  ★ 我写了一个恒假的条件。")
