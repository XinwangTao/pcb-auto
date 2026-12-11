"""修 leaf-type-breakdown 两处：
① 有盒样本 < 2 的分组不该判 FAIL —— 样本不足算「测不了」，不是「不成立」
② `sep()` 返回 true 表示**重叠**，标签写成「分离」是反的

第②条是本仓库反复记的「名字与语义不一致」类错误 —— 一个叫 sep 的函数
返回「重叠」，读的人一定会理解反。改名为 overlap。
"""
import io

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

# ① sep → overlap（名字与语义一致）
s = s.replace(
    "  const sep = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));\n"
    "  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length });",
    "  // 名字必须与语义一致：overlap=true 表示两组**重叠**。\n"
    "  // 上一版这个函数叫 sep 却返回「重叠」，标签写成「分离」—— 读的人一定理解反。\n"
    "  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));\n"
    "  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length });")

s = s.replace(
    "+ `   ⇒ ${better ? `${C.green}有盒更高✓${C.reset}` : `${C.red}不比无盒好${C.reset}`}`\n"
    "    + `   总叶子分离=${sep(tTot, cTot)}`);",
    "+ `   ⇒ ${better ? `${C.green}有盒更高✓${C.reset}` : `${C.red}不比无盒好${C.reset}`}`\n"
    "    + `   总叶子重叠=${overlap(tTot, cTot)}`);")

# ② 样本不足单独处理
OLD = """  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    tv, cv, tvPct, cvPct, better });"""
NEW = """  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  // 上一版把「有盒 1 次、0% 归零」判成 FAIL —— 一个样本算不出任何率。
  const enough = wb.length >= 2 && nb.length >= 2;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ 2）`
      + ` —— 算不出归零率，不计入判据${C.reset}`);
  }

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    tv, cv, tvPct, cvPct, better, enough });"""
assert s.count(OLD) == 1, '锚点1 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ③ 汇总只看 enough 的
OLD2 = """const volBetter = withAB.filter((g) => g.better);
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

NEW2 = """const measurable = withAB.filter((g) => g.enough);
const insufficient = withAB.filter((g) => !g.enough);
const volBetter = measurable.filter((g) => g.better);
const totBetter = measurable.filter((g) => {
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return !overlap(g.tTot, g.cTot);
});

check('② 存在有同期对照且样本足够的（设计 × 板框）分组', measurable.length > 0,
  measurable.length
    ? `${measurable.length} 组可测`
      + (insufficient.length ? `（${insufficient.length} 组样本不足，不计入）` : '')
    : '没有一组有足够的有盒/无盒同期对照');

check('② 波动成分归零率：有盒必须严格高于无盒', measurable.length > 0 && volBetter.length === measurable.length,
  measurable.length
    ? `${volBetter.length}/${measurable.length} 组有盒更高`
      + `（作为对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须分解）`
    : '分母 0');

if (insufficient.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${insufficient.length} 组样本不足（有盒或无力 < 2）：`);
  for (const g of insufficient) console.log(`      ${g.k}`);
}"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ④ 总结行
s = s.replace(
    """console.log(`LEAF-TYPE-BREAKDOWN=PASS  ${withAB.length} 组对照`
  + `（波动成分归零率 ${volBetter.length}/${withAB.length} 组有盒更高；`
  + `点名 ${constNamed} 条恒定缺陷）`);""",
    """console.log(`LEAF-TYPE-BREAKDOWN=PASS  ${measurable.length} 组可测对照`
  + `（波动成分归零率 ${volBetter.length}/${measurable.length} 组有盒更高；`
  + `点名 ${constNamed} 条恒定缺陷）`);""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：样本不足另算 + sep→overlap 改名')
