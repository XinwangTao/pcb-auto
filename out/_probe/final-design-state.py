"""C 组结果已出：原始设计 3 秒就被静态审计拒绝，跑不到布线。

## C 组实测

```
[1/3] 流水线…
  ✗ pipeline — run-all exit=1
  ✗ 产物目录没有 _run.json
耗时 3 秒
```

## 这说明什么（措辞要准）

**不补 noConnect，"4 叶子能不能复现"这个问题根本问不出来** ——
因为流水线在静态电气审计阶段就停了，不会产生任何 DRC 叶子。

所以之前的三组对照只能得出：
- 确定：noConnect 是**必要**条件（不补就完全不跑）
- 确定：禁布盒在 B 组不存在的情况下叶子也是 0 ⇒ **盒子不是原因**
- 无法确定：4 → 0 是 noConnect 的功劳，还是「这次布线恰好成功」

## 还能做的一个实验

A 组板 1500×1200（未走 expand），B 组板 1875×1500（走了 expand-1.25x）。
两者都 0 叶子。**这说明「板尺寸/是否走 expand」不是区分变量** ——
两种板尺寸下叶子都是 0。

所以剩下的唯一候选就是 noConnect（以及它带来的「流水线终于能跑完」）。

严格说这仍是「相关性」，不是「因果」：缺少「有 noConnect 但某次布线失败产生叶子」的样本。
**诚实的表述是：noConnect 是必要条件；禁布盒被证否；"noConnect ⇒ 0 叶子" 在两块板上成立但未做反向分离。**

## 现在的行动

恢复「只补 noConnect、不加禁布盒」的状态 —— 这是被证据支持的最小改动。
并把这个结论写进文档，明确标注哪些是确定的、哪些不是。
"""
import io
import json

P = 'designs/d12-usbc-typec.json'

# 恢复成：只有 noConnect，无 _copperVoids（B 组状态 = 有证据支持的最小改动）
d = json.loads(io.open('out/_probe/d12.with-voids.json', encoding='utf-8').read())
d.pop('_copperVoids', None)
assert d.get('noConnect') == ['J1.SBU1', 'J1.SBU2']

io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

back = json.loads(io.open(P, encoding='utf-8').read())
assert '_copperVoids' not in back, '禁布盒应已移除'
assert back['noConnect'] == ['J1.SBU1', 'J1.SBU2']
print('  已恢复为「只补 noConnect、无禁布盒」')
print('  理由：B 组证明禁布盒无效，保留它就是留下一个无用且位置错误的声明')
