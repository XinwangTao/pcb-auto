"""决定性实验 C 组：完全恢复原始设计（无 noConnect、无禁布盒），看能否复现 4 叶子。

## 为什么要这一组

三组数据（见 r19-report.py）显示：A 组（有盒）和 B 组（无盒）都 0 叶子，
说明**禁布盒不是归零原因**。但 A/B 都改过 noConnect，且板尺寸不同。

要分离变量，必须回到**完全原始的设计**跑一次：
  · 如果复现 4 叶子 ⇒ noConnect 是原因（或至少「不修就跑不通」）
  · 如果也是 0 叶子 ⇒ 归因于「11-26 → 12-08 之间的其它修复」，与我的改动无关
  · 如果跑不起来（静态审计拒绝）⇒ noConnect 是**必要**的（否则流水线根本不跑）

第三种情况很可能 —— 因为 020644 那次就是因为静态审计拒绝而失败的。
那次失败证明：**不修 noConnect，流水线现在根本跑不到布线阶段。**
"""
import io
import json
import subprocess

# 完全恢复原始设计：从 git 取 HEAD 版本
r = subprocess.run(['git', 'show', 'HEAD:designs/d12-usbc-typec.json'],
                   capture_output=True, text=True, encoding='utf-8')
assert r.returncode == 0, r.stderr
orig = json.loads(r.stdout)

print('从 git HEAD 取到的原始设计：')
print(f"  name={orig.get('name')}")
print(f"  boardWidthMil={orig.get('boardWidthMil')} boardHeightMil={orig.get('boardHeightMil')}")
print(f"  _copperVoids={orig.get('_copperVoids')}")
print(f"  noConnect={orig.get('noConnect')}")
print('')

io.open('designs/d12-usbc-typec.json', 'w', encoding='utf-8').write(
    json.dumps(orig, ensure_ascii=False, indent=2) + '\n')
print('  已恢复为原始设计（C 组）')
