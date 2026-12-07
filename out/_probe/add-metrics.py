import json

p = 'designs/_package-metrics.json'
d = json.load(open(p, encoding='utf-8'))
add = {
    "DFN-8-EP": {"hMm": 1.0, "wMm": 2.5, "dMm": 2.5},
    "QFN-56": {"hMm": 1.0, "wMm": 7.0, "dMm": 7.0},
    "THT": {"hMm": 8.5, "wMm": 5.0, "dMm": 2.54},
    "ESOP-8": {"hMm": 1.75, "wMm": 5.0, "dMm": 4.0},
    "4P 排针模组": {"hMm": 8.5, "wMm": 10.2, "dMm": 2.54},
    "PH-2P": {"hMm": 6.0, "wMm": 7.0, "dMm": 4.0},
    "SMD,WHC1265;12x12x6.5": {"hMm": 6.5, "wMm": 12.0, "dMm": 12.0},
    "插件,D6.3xL8mm": {"hMm": 8.0, "wMm": 6.3, "dMm": 6.3},
    "SMD,D6.3xL5.4mm": {"hMm": 5.4, "wMm": 6.3, "dMm": 6.3},
    "直插,D10x13mm,P=5mm": {"hMm": 13.0, "wMm": 10.0, "dMm": 10.0},
}
for k, v in add.items():
    if k not in d['packages']:
        d['packages'][k] = v
json.dump(d, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print('封装表条数:', len(d['packages']))

m = d['packages']
cat = json.load(open('designs/_catalog.json', encoding='utf-8'))['parts']
miss = [(c['lcsc'], c.get('package', '')) for c in cat if c.get('package', '') not in m]
print('目录 %d 个料号: 命中 %d, 未命中 %d' % (len(cat), len(cat) - len(miss), len(miss)))
for l, f in miss:
    print('   未命中 %-12s %s' % (l, f))
