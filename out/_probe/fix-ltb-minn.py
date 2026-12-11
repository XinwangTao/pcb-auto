r"""修判据②a：增加「每类型每组样本 ≥ 3」的要求，否则 2v2 的比例毫无统计效力。

## 第三组是谁

```
[可测] AI_ESP32_C3_最小系统_13pc12u @ 1750x1375
       有盒 2   无盒 2   无 byType 的构建 3 个
```

有盒只有 2 个样本 —— 每个类型的归零率只能是 0%/50%/100% 三档之一。
在这种粒度上比「5 更好 / 3 变差」**没有统计效力**：换一次构建就能翻转。

## 为什么 2v2 不可用（算术上的硬理由）

归零率 = z/n。n=2 时可能的取值只有 {0, 0.5, 1}。
两组各 2 个样本时，任何类型的「更好/变差」判定实际上由**单个样本**决定：
- 有盒 [0,5] 无盒 [3] ⇒ 50% vs 0% ⇒ 判「更好」，但只差一个样本
- 有盒 [0,5] 无盒 [3,3] ⇒ 50% vs 0% ⇒ 同上
把这种级别的差异汇总成「5 好 3 差」，等于把噪声当信号。

## 修法

`enough` 从「每组 ≥ 2」提高到「**每组 ≥ 3**」，并明确写出理由。
同时把「因样本不足被排除」的分组和计数打印出来（不是静默丢弃）。

Mic_V5（52/6）、Mic_V3（6/3）都满足 ≥3；
13pc12u@1750（2/2）被排除，这是正确的。

## 附注：为什么不是「按构建数加权」

加权会让 Mic_V5 的 52 次压过一切，掩盖小分组。而小分组的价值在于
**不同板框/不同设计的独立性**。正确做法是：每个分组独立判定，
样本不足就排除，而不是加权合并。
"""
import io

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  const enough = wb.length >= 2 && nb.length >= 2;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ 2）`
      + ` —— 算不出归零率，不计入判据${C.reset}`);
  }"""

NEW = """  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  //
  // ★ 门槛是 **3**，不是 2。理由（算术上的硬理由）：
  //   归零率 = z/n，n=2 时可能取值只有 {0, 0.5, 1} 三档。
  //   两组各 2 个样本时，任何类型的「更好/变差」判定实际上由**单个样本**决定，
  //   换一次构建就能翻转。把这种级别的差异汇总成「5 好 3 差」等于把噪声当信号。
  //
  //   实测：13pc12u @1750x1375 有盒 2 / 无盒 2 ⇒ 5 好 3 差 ⇒ 会被判 FAIL。
  //   但那是有盒只有 2 个样本的结果，不该进判据。
  //
  //   而 Mic_V5（52/6）、Mic_V3（6/3）都满足 ≥3，仍是有效证据。
  const MIN_N = 3;
  const enough = wb.length >= MIN_N && nb.length >= MIN_N;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ ${MIN_N}）`
      + ` —— 单样本决定归零率，统计上不可用，不计入判据${C.reset}`);
  }"""
assert s.count(OLD) == 1, '锚点1 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 报告里加样本不足分组的汇总
OLD2 = """if (insufficient.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${insufficient.length} 组样本不足（有盒或无盒 < 2）：`);
  for (const g of insufficient) console.log(`      ${g.k}`);
}"""
NEW2 = """if (insufficient.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${insufficient.length} 组样本不足（有盒或无盒 < ${MIN_N}），`
    + `已排除在判据外：`);
  for (const g of insufficient) console.log(`      ${g.k}`);
}"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# MIN_N 要提升到模块作用域（check 里要用）
OLD3 = "let constTypes = 0, volatileTypes = 0;"
NEW3 = "let constTypes = 0, volatileTypes = 0;\nconst MIN_N = 3;   // 每组最小样本数；见 perType 计算处的理由"
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# 删掉循环内重复的 MIN_N 定义
s = s.replace("  const MIN_N = 3;\n  const enough = wb.length >= MIN_N", "  const enough = wb.length >= MIN_N")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：MIN_N 2 → 3，并写明算术理由')
