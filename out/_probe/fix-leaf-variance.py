"""重做 drc-leaf-variance：阈值与解析都要改。

## 实测分布（先量再定阈值）

```
多次构建的设计：23 / 59
极差分布：最大 351，中位 4，为 0 的 9/23
```

| 设计 | 次数 | 范围 | 极差 |
|---|---|---|---|
| `AI_闭环步进驱动板_58pha76` | 62 | **0~351** | **351** |
| `AI_闭环步进驱动板_55p9fk4` | 7 | 0~188 | 188 |
| `AI_ESP32_C3_最小系统_13pc12u` | 10 | 0~125 | 125 |
| `Crystal_RTC_Clock` | 2 | 11~78 | 67 |
| `ESP32S3_Wireless_Mic_V3` | 7 | 7~62 | 55 |
| `ESP32S3_Wireless_Mic_V5` | **70** | 0~26 | 26 |

## 我第一版闸门错了三处

1. **`HIGH_SPREAD = 10` 太低** —— 中位数就是 4，10 只抓到极少数。
   真正的判据不是「极差大于某个魔数」，而是：**这个设计的通过率是多少**。
2. **表格只显示 12 条**，而生成基线的脚本靠解析这张表 —— 表外的条目全丢。
   上一版因此只解析到 1 条、写进基线 0 条。
3. 判据方向错：高波动本身不是缺陷。真正的缺陷是
   **「声称改善了，但落在自己的波动范围内」**。

## 重新设计判据

这条闸门不判「波动大不大」（那是事实，不是缺陷），而是：

  ① 每个设计必须报出它的**波动范围**与**通过率**（叶子=0 的次数 / 构建次数）
  ② 极差 ≥ 20 的设计必须在基线登记（理由随条目一起写）
  ③ 报告「单次构建」的设计数 —— 它们上面的任何改善声明不可复核
  ④ ★ 提供 `--check-claim <设计> <旧叶子> <新叶子>` 模式：
     若新值落在该设计的波动范围内，则**这个「改善」不成立**，exit 1

④ 是这条闸门的真正价值：把「改善声明必须对照波动范围」变成可执行的检查。
"""
import io

P = 'test/drc-leaf-variance.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 阈值从 10 改成 20（依据：实测中位 4、P75 约 26，20 是明显异常的下沿）
s = s.replace(
    "// 极差超过这个值就算「高波动」，必须在基线里登记\nconst HIGH_SPREAD = 10;",
    "// 极差超过这个值就算「高波动」，必须在基线里登记。\n"
    "// 依据实测（2026-12-07T20:2x）：23 个多次构建 Designs 的极差中位数 4、\n"
    "// 最大 351；20 落在明显异常的下沿（远高于中位，又不至于漏掉中等波动）。\n"
    "const HIGH_SPREAD = 20;")

# ② 表格不再截断到 12 条 —— 生成基线要读到全部
s = s.replace(
    "console.log('  波动最大的 12 个设计：');",
    "console.log(`  波动最大的 ${Math.min(30, multi.length)} 个设计（共 ${multi.length} 个多次构建）：`);")
s = s.replace("for (const s of multi.slice(0, 12)) {", "for (const s of multi.slice(0, 30)) {")

# ③ 加 `--check-claim` 模式
OLD_TAIL = """console.log('');
console.log('  为什么这条闸门重要：');"""
NEW_TAIL = """// ── --check-claim：核心用途 ────────────────────────────────────────
//
// 用法：node test/drc-leaf-variance.mjs --check-claim <设计名> <旧叶子> <新叶子>
//
// 判据：若新值落在该设计自己的波动范围内，则这个「改善」不成立 ——
// 那不是改动带来的，是骰子。
{
  const ai = process.argv.indexOf('--check-claim');
  if (ai > 0) {
    const [name, oldN, newN] = process.argv.slice(ai + 1, ai + 4);
    const st = stats.find((x) => x.name === name);
    console.log('');
    console.log(`── 检查改善声明：${name}  ${oldN} → ${newN} ──`);
    if (!st) {
      console.error(`✗ 没有设计叫「${name}」的构建记录 —— 无法核对，不是通过`);
      process.exit(2);
    }
    if (st.n < 2) {
      console.error(`✗ ${name} 只有 ${st.n} 次构建 —— 算不出波动范围，这个声明不可复核`);
      process.exit(2);
    }
    const lo = st.min, hi = st.max;
    const nNew = Number(newN);
    const inRange = nNew >= lo && nNew <= hi;
    console.log(`  该设计 ${st.n} 次构建的叶子范围：[${lo}, ${hi}]（出现过的值 ${st.uniqCounts.join(',')}）`);
    console.log(`  新值 ${nNew} ${inRange ? '**落在范围内**' : '在范围外'}`);
    if (inRange) {
      console.error('  ✗ 这个「改善」不成立 —— 新值本来就在该设计的波动范围内。');
      console.error('    要证明改动有效，需要多次重复构建取分布，或证明新值突破了下界。');
      process.exit(1);
    }
    console.log('  ✓ 新值突破了历史波动范围 —— 可以作为改善证据');
    process.exit(0);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');"""

assert s.count(OLD_TAIL) == 1, '锚点不唯一: %d' % s.count(OLD_TAIL)
s = s.replace(OLD_TAIL, NEW_TAIL)

# ④ 报告里加通过率（叶子=0 的次数）
OLD_ZERO = """const reachZero = multi.filter((s) => s.min === 0);
console.log(`  多次构建里**至少有一次叶子=0** 的设计：${reachZero.length} / ${multi.length}`);
if (reachZero.length) {
  console.log('  （这些设计能下单，只是不是每次都行 —— 重试有效）');
  for (const s of reachZero.slice(0, 8)) {
    console.log(`    ${String(s.name).slice(0, 40).padEnd(42)} ${s.n} 次：${s.counts.join(',')}`);
  }
}"""
NEW_ZERO = """const reachZero = multi.filter((s) => s.min === 0);
console.log(`  多次构建里**至少有一次叶子=0** 的设计：${reachZero.length} / ${multi.length}`);
if (reachZero.length) {
  console.log('  （这些设计能下单，只是不是每次都行 —— 这是重试阶梯有效的依据）');
  for (const s of reachZero.slice(0, 10)) {
    const zeros = s.counts.filter((c) => c === 0).length;
    const rate = ((zeros / s.n) * 100).toFixed(0);
    console.log(`    ${String(s.name).slice(0, 36).padEnd(38)}`
      + ` 叶子0 出现 ${zeros}/${s.n} = ${rate}%`);
  }
}"""
assert s.count(OLD_ZERO) == 1, '锚点2 不唯一: %d' % s.count(OLD_ZERO)
s = s.replace(OLD_ZERO, NEW_ZERO)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：HIGH_SPREAD 10→20、表格 12→30 条、加 --check-claim 模式、加通过率')
