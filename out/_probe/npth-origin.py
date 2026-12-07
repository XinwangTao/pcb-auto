import json
import re
import sys
import zipfile

# 检查既有 NPTH 文件里的孔是什么（哪个设计产生的、什么尺寸）
p = 'out/AI_USB_C_入口板_8pvva6-20261206-145233'
z = zipfile.ZipFile(p + '/Gerber.zip')
txt = z.read('Drill_NPTH_Through.DRL').decode('utf-8', 'replace')
print('=== 既有 NPTH 文件 ===')
print(txt)
print('=== 孔坐标 ===')
pts = re.findall(r'X(-?\d+\.?\d*)Y(-?\d+\.?\d*)', txt)
print('孔数:', len(pts))
for a, b in pts:
    print('  (%.4f, %.4f)' % (float(a), float(b)))

# 对照设计里的器件：有没有安装孔类元件？
d = json.load(open(p + '/_design.snapshot.json', encoding='utf-8'))
print()
print('=== 该设计的器件 ===')
for c in d.get('components', []):
    print('  %-6s %-12s %s' % (c.get('des'), c.get('lcsc'), c.get('value')))
print()
print('noConnect:', d.get('noConnect'))
