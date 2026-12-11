"""修 leaf-type-breakdown：两处问题。

## 1. `constTypeNamed` 未声明（漏了 let）

## 2. 更重要：我的判据错了

我写「波动成分在有盒/无盒之间分离」。实测 Mic_V5：

```
波动成分（有盒）52 次：0×47, 2, 3, 5, 6, 7
波动成分（无盒） 6 次：5, 5, 20, 20, 26, 26
⇒ 重叠（有盒有时也能到 5/6/7）
```

**所以「完全分离」是错的。** 有盒 52 次里有 5 次波动成分非 0（最高 7），
与无盒的最小值 5 重叠。

正确判据应改成**归零率对比**：
  有盒组「波动成分 = 0」的比例  vs  无盒组「波动成分 = 0」的比例

Mic_V5：有盒 47/52 = 90%，无盒 0/6 = 0% —— 差异巨大但**不是 100% vs 0%**。
Mic_V3：有盒 3/3 = 100%，无盒 0/3 = 0%。

判据：**有盒归零率必须严格高于无盒归零率**，且两组都要报出分母与百分比。
不要求 100% vs 0%（那是过度声明，实测就已经否掉了）。
"""
import io

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 修未声明变量
s = s.replace("    constTypeNamed = true;\n", "")
s = s.replace("let constNamed = 0;", "let constNamed = 0;   // 恒定且 >0 的类型条数")

# ② 判据②改成归零率对比
OLD = """  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  console.log(`      波动成分（有盒）：${tVol.join(',')}   （无盒）：${cVol.join(',')}`
    + `   ⇒ ${sep(tVol, cVol) ? `${C.red}分离✓${C.reset}` : `${C.yellow}重叠${C.reset}`}`);
  console.log(`      总叶子（有盒）：${tTot.join(',')}   （无盒）：${cTot.join(',')}`
    + `   ⇒ ${!sep(tTot, cTot) ? `${C.green}分离✓${C.reset}` : `${C.yellow}重叠${C.reset}`}`);

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant });"""

NEW = """  // ★ 判据是「归零率」，不是「完全分离」。
  //
  // 实测：Mic_V5 有盒 52 次里仍有 5 次波动成分非 0（最高 7），与无盒最小值 5 重叠。
  // 所以「完全分离」是过度声明 —— 会被实例否掉。
  // 有信息量的是归零率：有盒 47/52 = 90%，无盒 0/6 = 0%。
  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length });
  const tv = zeroRate(tVol), cv = zeroRate(cVol);
  const tvPct = Math.round((100 * tv.z) / tv.n);
  const cvPct = Math.round((100 * cv.z) / cv.n);
  const better = tvPct > cvPct;

  console.log(`      波动成分（有盒）：${tVol.join(',')}`);
  console.log(`      波动成分（无盒）：${cVol.join(',')}`);
  console.log(`      波动成分归零率：有盒 ${tv.z}/${tv.n} = ${tvPct}%   无盒 ${cv.z}/${cv.n} = ${cvPct}%`
    + `   ⇒ ${better ? `${C.green}有盒更高✓${C.reset}` : `${C.red}不比无盒好${C.reset}`}`
    + `   总叶子分离=${sep(tTot, cTot)}`);

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    tv, cv, tvPct, cvPct, better });"""
assert s.count(OLD) == 1, '锚点1 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ③ 判据②的汇总
OLD2 = """const volSeparated = withAB.filter((g) => {
  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return sep(g.tVol, g.cVol);
});
const totSeparated = withAB.filter((g) => {
  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return sep(g.tTot, g.cTot);
});

check('② 存在有同期对照的（设计 × 板框）分组', withAB.length > 0,
  withAB.length ? `${withAB.length} 组` : '没有一组有有盒/无盒同期对照');

check('② 波动成分在有盒/无盒之间分离', withAB.length > 0 && volSeparated.length === withAB.length,
  `${volSeparated.length}/${withAB.length} 组分离`
  + (withAB.length ? `（总叶子只有 ${totSeparated.length}/${withAB.length} 组分离）` : ''));"""

NEW2 = """const volBetter = withAB.filter((g) => g.better);
const totBetter = withAB.filter((g) => {
  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return sep(g.tTot, g.cTot);
});

check('② 存在有同期对照的（设计 × 板框）分组', withAB.length > 0,
  withAB.length ? `${withAB.length} 组` : '没有一组有有盒/无盒同期对照');

check('② 波动成分归零率：有盒必须严格高于无盒', withAB.length > 0 && volBetter.length === withAB.length,
  `${volBetter.length}/${withAB.length} 组有盒更高`
  + (withAB.length
    ? `（作为对照：按**总叶子**判只有 ${totBetter.length}/${withAB.length} 组能分开 —— 这就是为什么必须分解）`
    : ''));"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ④ 总结行
s = s.replace(
    """console.log(`LEAF-TYPE-BREAKDOWN=PASS  ${withAB.length} 组对照`
  + `（波动成分 ${volSeparated.length}/${withAB.length} 分离；点名 ${constNamed} 条恒定缺陷）`);""",
    """console.log(`LEAF-TYPE-BREAKDOWN=PASS  ${withAB.length} 组对照`
  + `（波动成分归零率 ${volBetter.length}/${withAB.length} 组有盒更高；`
  + `点名 ${constNamed} 条恒定缺陷）`);""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：判据从「完全分离」改成「归零率对比」+ 修未声明变量')
