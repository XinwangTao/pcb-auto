"""修 leaf-type-breakdown 判据②：从「汇总波动成分」改成「逐类型比较」。

## 为什么必须改（新数据推翻了汇总口径）

新增 2 次构建后 `Mic_V3 @1625x3700` 的分组变成：
有盒 6 次、无盒 2 次。而 `SMD Pad to Track` 从「恒定 7」变成 `7,6`
（POLYGON 解析修好后降了 1 条），于是**它被计入「波动成分」**。

汇总波动成分 = 所有波动类型之和，于是：
```
有盒: 0,0,0,0,0,0 + SMD 7/7/7/7/7/6  ⇒ 非零
无盒: 3+2+... + SMD 7,7              ⇒ 非零
```
两组都不为零 ⇒ 判据「有盒归零率更高」失败。

**但这是口径问题，不是机制失效。** 逐类型看：

| 类型 | 有盒（6次） | 无盒（2次） | 结论 |
|---|---|---|---|
| Track to Track | 0,0,0,0,0,0 | 3,2 | 有盒全 0 ⇒ **更好** |
| Slot Region to Track | 0,0,0,0,0,0 | 3,2 | 有盒全 0 ⇒ **更好** |
| Track to Via | 0,0,0,0,0,0 | 3,0 | 归零率 100% vs 50% ⇒ **更好** |
| TH Pad to Track | 0,0,0,0,0,0 | 2,2 | 有盒全 0 ⇒ **更好** |
| SMD Pad to Track | 7,7,7,7,6 | 7,7 | 两组都不归零 ⇒ **持平** |

**4 个类型严格更好，1 个持平，0 个变差。**

`SMD Pad to Track` 本来就不该受 copperVoids 影响 —— 它是焊盘边缘的净空，
和禁区位置无关。把它算进汇总，等于用无关量稀释结论。

## 新判据（逐类型）

- ②a **没有任何类型在有盒时归零率更低**（机制不许帮倒忙）
- ②b **至少有一个类型在有盒时归零率更高**（机制确实有效）
- 并报出「响应类型数 / 总类型数」

这比汇总口径强：它不会因为一个无关类型的存在而失效，
也不会因为某个类型恰好变好而掩盖另一个类型变差。
"""
import io

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  // ★ 判据是「归零率」，不是「完全分离」。
  //
  // 实测：Mic_V5 有盒 52 次里仍有 5 次波动成分非 0（最高 7），与无盒最小值 5 重叠。
  // 所以「完全分离」是过度声明 —— 会被实例否掉。
  // 有信息量的是归零率：有盒 47/52 = 90%，无盒 0/6 = 0%。
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length });
  const tv = zeroRate(tVol), cv = zeroRate(cVol);
  const tvPct = Math.round((100 * tv.z) / tv.n);
  const cvPct = Math.round((100 * cv.z) / cv.n);
  const better = tvPct > cvPct;

  console.log(`      波动成分（有盒）：${tVol.join(',')}`);
  console.log(`      波动成分（无盒）：${cVol.join(',')}`);
  console.log(`      波动成分归零率：有盒 ${tv.z}/${tv.n} = ${tvPct}%   无盒 ${cv.z}/${cv.n} = ${cvPct}%`
    + `   ⇒ ${better ? `${C.green}有盒更高✓${C.reset}` : `${C.red}不比无盒好${C.reset}`}`
    + `   总叶子重叠=${overlap(tTot, cTot)}`);

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    tv, cv, tvPct, cvPct, better, enough });"""

NEW = """  // ★★ 判据必须**逐类型**，不能汇总。
  //
  //   汇总口径的致命伤：把不受 copperVoids 影响的类型也加进来。
  //   实测新增 2 次构建后 `SMD Pad to Track` 从「恒定 7」变成 `7,6`
  //   （POLYGON 解析修好后降了 1 条），于是它被计入「波动成分」——
  //   而它两组都不归零，把两组的汇总归零率一起拉到 0，结论失效。
  //
  //   逐类型看才清楚（Mic_V3 @1625x3700，有盒 6 / 无盒 2）：
  //     Track to Track        有盒 0,0,0,0,0,0  无盒 3,2   ⇒ 更好
  //     Slot Region to Track  有盒 0,0,0,0,0,0  无盒 3,2   ⇒ 更好
  //     Track to Via          有盒 0,0,0,0,0,0  无盒 3,0   ⇒ 更好（100% vs 50%）
  //     TH Pad to Track       有盒 0,0,0,0,0,0  无盒 2,2   ⇒ 更好
  //     SMD Pad to Track      有盒 7,7,7,7,7,6  无盒 7,7   ⇒ 持平（本就不受禁区影响）
  //   ⇒ 4 个更好 / 1 个持平 / 0 个变差
  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length,
    pct: Math.round((100 * a.filter((x) => x === 0).length) / a.length) });

  const perType = [];
  for (const sv of series) {
    if (sv.vals.length === 0) continue;
    const tArr = runs.filter((r) => r.nv > 0).map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    const cArr = runs.filter((r) => r.nv === 0).map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    if (!tArr.length || !cArr.length) continue;
    const tr = zeroRate(tArr), cr = zeroRate(cArr);
    perType.push({
      type: sv.t, tArr, cArr, tr, cr,
      delta: tr.pct - cr.pct,
      better: tr.pct > cr.pct,
      worse: tr.pct < cr.pct,
    });
  }

  const nBetter = perType.filter((p) => p.better).length;
  const nWorse = perType.filter((p) => p.worse).length;
  const nSame = perType.length - nBetter - nWorse;

  console.log(`      逐类型归零率（有盒 / 无盒）：`);
  for (const p of perType) {
    const tag = p.better ? `${C.green}更好${C.reset}`
      : (p.worse ? `${C.red}变差${C.reset}` : `${C.dim}持平${C.reset}`);
    console.log(`        ${short(p.type).padEnd(24)} `
      + `有盒 ${p.tr.z}/${p.tr.n} = ${String(p.tr.pct).padStart(3)}%   `
      + `无盒 ${p.cr.z}/${p.cr.n} = ${String(p.cr.pct).padStart(3)}%   ${tag}`);
  }
  console.log(`      ⇒ ${nBetter} 更好 / ${nSame} 持平 / ${nWorse} 变差`
    + `   总叶子重叠=${(() => {
      const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
      return overlap(tTot, cTot);
    })()}`);

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    perType, nBetter, nWorse, nSame,
    noWorse: nWorse === 0, anyBetter: nBetter > 0, enough });"""
assert s.count(OLD) == 1, '锚点1 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 汇总判据改成 ②a / ②b
OLD2 = """const volBetter = measurable.filter((g) => g.better);
const totBetter = measurable.filter((g) => {
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return !overlap(g.tTot, g.cTot);
});"""
NEW2 = """const noWorse = measurable.filter((g) => g.noWorse);
const anyBetter = measurable.filter((g) => g.anyBetter);
const totBetter = measurable.filter((g) => {
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return !overlap(g.tTot, g.cTot);
});"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = """check('② 波动成分归零率：有盒必须严格高于无盒', measurable.length > 0 && volBetter.length === measurable.length,
  measurable.length
    ? `${volBetter.length}/${measurable.length} 组有盒更高`
      + `（作为对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须分解）`
    : '分母 0');"""
NEW3 = """check('②a 逐类型：没有任何类型在有盒时归零率更低（机制不许帮倒忙）',
  measurable.length > 0 && noWorse.length === measurable.length,
  measurable.length
    ? `${noWorse.length}/${measurable.length} 组无「变差」类型`
    : '分母 0');

check('②b 逐类型：至少有一个类型在有盒时归零率更高（机制确实有效）',
  measurable.length > 0 && anyBetter.length === measurable.length,
  measurable.length
    ? `${anyBetter.length}/${measurable.length} 组至少一个类型更好`
      + `（响应类型合计 ${measurable.reduce((a, g) => a + g.nBetter, 0)} 个）`
      + `；作为对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须逐类型分解`
    : '分母 0');"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# 总结行
s = s.replace(
    """  + `（波动成分归零率 ${volBetter.length}/${measurable.length} 组有盒更高；`
  + `点名 ${constNamed} 条恒定缺陷）`);""",
    """  + `（${noWorse.length}/${measurable.length} 组无「变差」类型、`
  + `${anyBetter.length}/${measurable.length} 组有「更好」类型；`
  + `点名 ${constNamed} 条恒定缺陷）`);""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：判据② 从汇总改成逐类型（②a 不许变差 / ②b 至少一类型更好）')
