"""修 --check-claim：必须能按板框限定，否则波动范围被污染。

## 实测暴露的问题

§9.21 我用：
```
--check-claim ESP32S3_Wireless_Mic_V3 18 7
  → 范围 [7, 62]，7 在范围内 → 「改善不成立」
```

但那个 [7,62] **混了三种板框**：
- 1300×3700：叶子 62, 33
- 1625×**4625**：叶子 33（旧 expand 把 H 也扩了）
- 1625×3700：叶子 33, 18, 13（无盒）/ 7, 7, 7（有盒）

**板框不同 ⇒ 布局空间不同 ⇒ 叶子数不可比。** 把它们的范围合并，就得到一个
谁也突破不了的宽范围，于是**任何**改善声明都会被判「不成立」。

固定到 1625×3700 后：
  有盒 3 次：Slot 0,0,0   叶子 **7, 7, 7**
  无盒 3 次：Slot 10,3,2  叶子 **33, 18, 13**
  ⇒ **不重叠**（有盒最大 7 < 无盒最小 13）

## 修法

`--check-claim` 增加可选第 4 个参数 `WxH`：
  node test/drc-leaf-variance.mjs --check-claim <设计> <旧> <新> [WxH]

给了 WxH 就只在同板框的构建上算范围；不给则：
  · 如果该设计有**多种板框**，**拒绝**（exit 2）并提示必须指定
  · 只有单一板框时才允许省略

**「拒绝」是对的**：范围被污染时给出一个结论，比不给结论危险得多。
"""
import io

P = 'test/drc-leaf-variance.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 收集时记录板框
OLD1 = """  if (!byDesign.has(name)) byDesign.set(name, []);
  byDesign.get(name).push({ dir: d, leaves, at });"""
NEW1 = """  // 板框：--check-claim 必须能按板框限定范围。
  //
  // 实测：Mic_V3 的构建跨 1300×3700 / 1625×4625 / 1625×3700 三种板框，
  // 把它们合并成一个「范围 [7, 62]」后，任何改善声明都会被判不成立 ——
  // 而固定到 1625×3700 后，有盒 [7,7,7] vs 无盒 [33,18,13] **完全不重叠**。
  // 板框不同 ⇒ 布局空间不同 ⇒ 叶子数不可比。
  let W = null, H = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    W = r.boardWidthMil; H = r.boardHeightMil;
  } catch { /* 无 _run.json */ }

  if (!byDesign.has(name)) byDesign.set(name, []);
  byDesign.get(name).push({ dir: d, leaves, at, W, H });"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② --check-claim 主体重写
OLD2 = """{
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
}"""

NEW2 = """{
  const ai = process.argv.indexOf('--check-claim');
  if (ai > 0) {
    const [name, oldN, newN, sizeArg] = process.argv.slice(ai + 1, ai + 5);
    console.log('');
    console.log(`── 检查改善声明：${name}  ${oldN} → ${newN}`
      + `${sizeArg ? `  @ ${sizeArg}` : ''} ──`);

    const allRuns = byDesign.get(name);
    if (!allRuns) {
      console.error(`✗ 没有设计叫「${name}」的构建记录 —— 无法核对，不是通过`);
      process.exit(2);
    }

    // 该设计涉及哪些板框
    const sizes = [...new Set(allRuns.map((r) => `${r.W}x${r.H}`))].sort();

    let runs = allRuns;
    if (sizeArg) {
      runs = allRuns.filter((r) => `${r.W}x${r.H}` === sizeArg);
      if (!runs.length) {
        console.error(`✗ ${name} 没有板框 ${sizeArg} 的构建（现有：${sizes.join(', ')}）`);
        process.exit(2);
      }
    } else if (sizes.length > 1) {
      // ★ 关键：范围会被板框污染时，拒绝给结论
      console.error(`✗ ${name} 有 ${sizes.length} 种板框的构建：${sizes.join(', ')}`);
      console.error('  把它们合并成一个波动范围是**错的** —— 板框不同，布局空间不同，');
      console.error('  叶子数不可比。合并后的宽范围会让任何改善声明都被判「不成立」。');
      console.error('  请指定板框：--check-claim <设计> <旧> <新> <WxH>');
      process.exit(2);
    }

    const counts = runs.map((r) => r.leaves).sort((a, b) => a - b);
    if (counts.length < 2) {
      console.error(`✗ ${sizeArg || ''} 只有 ${counts.length} 次构建 —— 算不出波动范围`);
      process.exit(2);
    }
    const lo = counts[0], hi = counts[counts.length - 1];
    const uniq = [...new Set(counts)];
    const nNew = Number(newN);
    const inRange = nNew >= lo && nNew <= hi;
    console.log(`  ${counts.length} 次构建的叶子范围：[${lo}, ${hi}]（出现过的值 ${uniq.join(',')}）`);
    console.log(`  新值 ${nNew} ${inRange ? '**落在范围内**' : '在范围外'}`);
    if (inRange) {
      console.error('  ✗ 这个「改善」不成立 —— 新值本来就在该设计的波动范围内。');
      console.error('    要证明改动有效，需要多次重复构建取分布，或证明新值突破了下界。');
      process.exit(1);
    }
    console.log('  ✓ 新值突破了历史波动范围 —— 可以作为改善证据');
    process.exit(0);
  }
}"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：--check-claim 支持 WxH 参数；多板框时不指定则拒绝（exit 2）')
