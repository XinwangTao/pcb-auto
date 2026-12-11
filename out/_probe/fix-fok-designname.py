r"""给 fab-ok-rate 的三层口径加「同名分组有效性」核查。

## 为什么必须加

§9.34 的三层口径依赖一个**假设**：

> 同一 `designName` 的产物属于同一设计。

我没有验证它，只在提交信息的边界里写了「未核实」。本轮核实了：

| 检查项 | 结果 |
|---|---|
| 器件集合一致的分组 | **23 / 23（100%）** |
| 板尺寸一致的分组 | 9 / 23 |
| **板尺寸不一致的分组** | **14 / 23 = 60.9%** |

**结论：假设成立**，但有一个必须写出来的细节 ——
板尺寸会变，原因是有意设计在跑的**重试阶梯**
（`smart-fit → expand-1.25x → retry → retry2`，见 AGENTS.md 的「已知的坑」）。

器件集合 100% 一致 ⇒ 同一批元件 ⇒ 同一设计。
板尺寸不同 ⇒ 同一设计的第 N 次尝试把板子放大了。

## 这带来两个后果

1. **`designName` 作为分组键是成立的** —— §9.34 的「46 个过期快照」站得住。
2. **但「同名的旧失败快照」不一定是同一个板子** —— 它可能是更小尺寸的那次尝试。
   「已被取代」这个判断仍然正确（同一设计后来成功了），
   但不能说「同一个板子后来通过了」。

## 修法

在三层口径里加一段核查，**每次跑闸门都重新验证这个假设**，
而不是让它留在提交信息的边界里当脚注。
假设不被检查，就会在数据变化时悄悄失效。
"""
import hashlib
import io

P = 'test/fab-ok-rate.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 在 byDesign 收集时同时记录器件集合签名
OLD_A = """  const t = Date.parse(String(j.generatedAt || ''));
  byDesign.get(des).push({ dir: d, at: Number.isFinite(t) ? t : 0, iso: String(j.generatedAt || '') });"""
NEW_A = """  const t = Date.parse(String(j.generatedAt || ''));
  // 器件集合签名：用来验证「同一 designName = 同一设计」这个假设。
  // 不验证就等于让口径建在一个没被检查的前提上。
  const compsSig = Array.isArray(j.components)
    ? j.components.map((c) => String((c && (c.des || c.designator)) || '')).filter(Boolean).sort().join(',')
    : '';
  const sizeSig = `${Number(j.boardWidthMil)}x${Number(j.boardHeightMil)}`;
  byDesign.get(des).push({
    dir: d, at: Number.isFinite(t) ? t : 0, iso: String(j.generatedAt || ''),
    compsSig, sizeSig,
  });"""
assert s.count(OLD_A) == 1, 'A %d' % s.count(OLD_A)
s = s.replace(OLD_A, NEW_A)

# 在 ⑥ 报告末尾加「同名分组有效性」
OLD_B = """  if (blockedList.length) {
    console.log('');
    console.log('       阻断设计明细:');
    for (const b of blockedList.slice(0, 12)) {
      console.log(`         ${b.isOld ? '[旧代码·未测]' : '[新代码·真阻断]'} ${b.des.slice(0, 40)}`);
    }
  }
}"""
NEW_B = """  if (blockedList.length) {
    console.log('');
    console.log('       阻断设计明细:');
    for (const b of blockedList.slice(0, 12)) {
      console.log(`         ${b.isOld ? '[旧代码·未测]' : '[新代码·真阻断]'} ${b.des.slice(0, 40)}`);
    }
  }

  // ★ 同名分组有效性：口径② 建在「同一 designName = 同一设计」这个假设上。
  //   必须每次都验，不许让它留在文档脚注里 —— 假设不被检查，
  //   就会在数据变化时悄悄失效，而读的人不会知道。
  let multi = 0;
  let compsSame = 0;
  let sizeDiff = 0;
  for (const [, list] of byDesign) {
    if (list.length < 2) continue;
    multi++;
    const compsSig = new Set(list.map((x) => x.compsSig));
    const sizeSig = new Set(list.map((x) => x.sizeSig));
    if (compsSig.size === 1) compsSame++;
    if (sizeSig.size > 1) sizeDiff++;
  }
  console.log('');
  console.log(`       同名分组有效性（${multi} 个有 >=2 个产物的 designName）:`);
  console.log(`         器件集合一致: ${compsSame} / ${multi} = ${multi ? ((100 * compsSame) / multi).toFixed(1) : '—'}%`
    + `  ← 「同一 designName = 同一设计」的**依据**`);
  console.log(`         板尺寸不一致: ${sizeDiff} / ${multi} = ${multi ? ((100 * sizeDiff) / multi).toFixed(1) : '—'}%`
    + `  ← 重试阶梯（smart-fit → expand-1.25x → retry → retry2）会改板尺寸`);
  if (multi && compsSame < multi) {
    console.log(`         ${C.yellow}⚠${C.reset} 有 ${multi - compsSame} 个同名分组的器件集合不同`
      + ` —— 那些是**不同设计被起了同名**，口径② 对它们不成立`);
  }
  check('⑦ 同名分组的器件集合必须一致（口径② 的前提）',
    !multi || compsSame === multi,
    !multi ? '没有 >=2 个产物的 designName，无法验证' : `${compsSame} / ${multi} 一致`);
}"""
assert s.count(OLD_B) == 1, 'B %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 已加同名分组有效性核查 + 判据⑦')
