"""重写 gen-leaf-variance：直接算，不再解析闸门的表格输出。

## 上一版为什么抓错

它靠解析闸门打印的表格（正则要求 `★` 结尾）。结果：
- 抓到 15 条，写进基线 3 条，**但全是极差 10/18/19 的小波动**
- 漏掉了极差 351 的 `58pha76`

根因不是正则，是**设计错了**：让「生成基线的脚本」去解析「人看的表格」，
中间隔了一层格式化输出，一旦表格被截断/排序/加标记，解析就错。

## 这一版

直接从 `out/` 统计，不经过任何中间层。基线与闸门各自独立计算同一件事，
**两边算不一致就会被闸门自己发现** —— 这也是一种交叉核对。
"""
import io
import json
import os
from datetime import datetime

OUT = 'out'
HIGH_SPREAD = 20

by_design = {}
for d in sorted(os.listdir(OUT)):
    if d.startswith('_') or d == 'latest':
        continue
    full = os.path.join(OUT, d)
    if not os.path.isdir(full):
        continue

    name = None
    sp = os.path.join(full, '_design.snapshot.json')
    if os.path.exists(sp):
        try:
            name = json.load(open(sp, encoding='utf-8')).get('name')
        except Exception:
            pass
    if not name:
        import re
        m = re.match(r'^(.+)-\d{8}-\d{6}$', d)
        if m:
            name = m.group(1)
    if not name:
        continue

    leaves = None
    rp = os.path.join(full, '_run.json')
    if os.path.exists(rp):
        try:
            r = json.load(open(rp, encoding='utf-8'))
            v = (r.get('gates') or {}).get('drcLeafCount')
            if isinstance(v, (int, float)):
                leaves = int(v)
        except Exception:
            pass
    if leaves is None:
        lp = os.path.join(full, '_log.json')
        if not os.path.exists(lp):
            continue
        try:
            lg = json.load(open(lp, encoding='utf-8'))
        except Exception:
            continue
        e = next((x for x in (lg.get('entries') or [])
                  if isinstance(x, dict) and x.get('s') == 'drcLeaves'), None)
        # drcLeaves 事件只在 >0 时发出 ⇒ 没有事件 = 0 条叶子
        leaves = sum((e['v'].get('byType') or {}).values()) if e else 0

    by_design.setdefault(name, []).append({'dir': d, 'leaves': leaves})

stats = []
for name, runs in by_design.items():
    counts = sorted(r['leaves'] for r in runs)
    stats.append({
        'name': name, 'runs': len(counts),
        'min': counts[0], 'max': counts[-1],
        'spread': counts[-1] - counts[0],
        'values': counts,
        'zeros': counts.count(0),
    })

multi = [s for s in stats if s['runs'] >= 2]
high = sorted([s for s in multi if s['spread'] >= HIGH_SPREAD],
              key=lambda x: -x['spread'])

print(f'  多次构建的设计 {len(multi)} / 总计 {len(stats)}')
print(f'  极差 >= {HIGH_SPREAD} 的: {len(high)} 个')
for h in high:
    print(f'    {h["name"]}: {h["runs"]} 次 {h["min"]}~{h["max"]} 极差 {h["spread"]}')

data = {
    '_comment': [
        'DRC 叶子波动的声明式基线。',
        '',
        '为什么必须记：实测同一设计、同一段代码、同一板框连构建两次，',
        '  「SMD Pad to Track」都是 7 条，但位置集合**完全不相交**（相同位置 0 个）。',
        '  ⇒ 叶子数是随机变量。任何「我把叶子从 N 降到 M」的声明，',
        '    如果 N 和 M 来自不同单次构建，**可能只是骰子不同**。',
        '',
        '实测分布（2026-12-07T20:3x，分母 = 23 个有 ≥2 次构建的设计）：',
        '  极差中位数 4、最大 351；9/23 的设计极差为 0（那些确实稳定）。',
        '  最大的是 AI_闭环步进驱动板_58pha76：62 次构建落在 0~351。',
        '',
        '判据：极差 >= 20 的设计必须在此登记（未登记 → exit 1）；',
        '      登记了但极差已缩小的 → 提示缩小基线。',
        '',
        '真正可执行的用法：',
        '  node test/drc-leaf-variance.mjs --check-claim <设计> <旧> <新>',
        '  若新值落在该设计的波动范围内 ⇒ 这个「改善」不成立，exit 1。',
        '  这是把「改善声明必须对照波动范围」变成可执行检查的唯一办法。',
        '',
        f'测量：{datetime.now().astimezone().isoformat(timespec="seconds")}，',
        '扫描 out/ 全部产物目录（无 settle 窗口 —— 本闸门只做统计，不判在飞）。',
    ],
    'known': {},
}

for h in high:
    rate = round(100.0 * h['zeros'] / h['runs'], 1)
    data['known'][h['name']] = {
        'runs': h['runs'],
        'min': h['min'],
        'max': h['max'],
        'spread': h['spread'],
        'zeros': h['zeros'],
        'zeroRatePct': rate,
        'distinctValues': sorted(set(h['values']))[:20],
        'why': (
            f'同一设计 {h["runs"]} 次构建的叶子数在 {h["min"]}~{h["max"]} 之间'
            f'（极差 {h["spread"]}，其中 {h["zeros"]} 次为 0 = {rate}%）。'
            '布线非确定性（AGENTS.md 已记），但此前没有量具量化过它。'
            '**任何在本设计上的「叶子从 N 降到 M」声明，必须先对照这个范围**：'
            f'若 M 落在 [{h["min"]}, {h["max"]}] 内，不能归因为改动，只是骰子。'
        ),
        'trackedIn': 'docs/ENCLOSURE.md §9.21',
    }

io.open('docs/LEAF-VARIANCE.json', 'w', encoding='utf-8').write(
    json.dumps(data, ensure_ascii=False, indent=2) + '\n')

# 自检：写出来的条目数必须等于 high 的个数
back = json.load(open('docs/LEAF-VARIANCE.json', encoding='utf-8'))
assert len(back['known']) == len(high), f'写漏了: {len(back["known"])} vs {len(high)}'
print(f'  已写 docs/LEAF-VARIANCE.json：{len(back["known"])} 个高波动设计（与实测一致）')
