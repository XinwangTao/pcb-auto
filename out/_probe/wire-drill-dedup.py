r"""把 dropRedundantDrill 接进主流程（在第 5 节之后、acts 汇总之前）。

## 为什么放在第 5 节之后

第 5 节检查「交付清单自洽性」（`need` 里的文件是否存在、PDF 头对不对）。
钻孔去冗余只影响 `Gerber.zip` **内部**，不改变外层文件名，
所以放第 5 节之后、`acts` 汇总之前最自然：

```
// ---------- 5. 交付清单的自洽性 ----------
{ ...need 检查... }

// ---------- 7. 应用钻孔去冗余 ----------
const drillRes = dropRedundantDrill(dir);
if (drillRes) {
  if (drillRes.act) acts.push(drillRes.act);
  if (drillRes.degraded) degraded.push(drillRes.degraded);
}

for (const a of acts) ...
```

## 三种结果分别处理

- `act`（成功删除）→ 进 `acts`，打印 `[修正]`
- `degraded`（不敢删）→ 进 `degraded`，打印 `[降级]`，**不产生 problems**（exit 仍 0）
  理由：那是「我不知道该不该删」，不是「产物坏了」。把它判成 problems 会让
  整条流水线因为一个不确定项失败。
- `skip`（无需处理）→ 什么都不做

**注意**：`degraded` 不是静默。它会打印 `[降级]`，且进 JSON 的 `degraded` 数组。
"""
import io

P = 'scripts/fix-artifacts.js'
s = io.open(P, encoding='utf-8').read()

OLD = """for (const a of acts) console.log('  [修正] ' + a);
for (const d of degraded) console.log('  [降级] ' + d);"""

NEW = """// ---------- 7. 应用钻孔去冗余 ----------
// 放在第 5 节之后：它只改 Gerber.zip 内部，不动外层文件名。
// 三种结果分别处理：act 进 acts；degraded 进 degraded（不判 problems）；
// skip 什么都不做。degraded 不是静默 —— 会打印 [降级] 并进 JSON。
{
  const drillRes = dropRedundantDrill(dir);
  if (drillRes) {
    if (drillRes.act) acts.push(drillRes.act);
    if (drillRes.degraded) degraded.push(drillRes.degraded);
  }
}

for (const a of acts) console.log('  [修正] ' + a);
for (const d of degraded) console.log('  [降级] ' + d);"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)

back = io.open(P, encoding='utf-8').read()
assert back.count('dropRedundantDrill(dir)') == 1
assert back.count('function dropRedundantDrill') == 1
print('  ✓ 已接进主流程')
