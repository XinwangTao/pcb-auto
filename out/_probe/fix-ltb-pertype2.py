r"""修 leaf-type-breakdown 判据②：汇总口径 → 逐类型口径。

## 新数据推翻了汇总口径

新增 2 次构建后 `Mic_V3 @1625x3700` 变成有盒 6 次 / 无盒 2 次，
而 `SMD Pad to Track` 从「恒定 7」变成 `7,6`（POLYGON 解析修好后降 1 条），
于是它被计入「波动成分」。汇总后两组都不归零 ⇒ 判据失败。

**但这是口径问题，不是机制失效。** 逐类型看（有盒 6 / 无盒 2）：

| 类型 | 有盒 | 无盒 | 结论 |
|---|---|---|---|
| Track to Track | 0,0,0,0,0,0 | 3,2 | 更好 |
| Slot Region to Track | 0,0,0,0,0,0 | 3,2 | 更好 |
| Track to Via | 0,0,0,0,0,0 | 3,0 | 更好（100% vs 50%） |
| TH Pad to Track | 0,0,0,0,0,0 | 2,2 | 更好 |
| SMD Pad to Track | 7,7,7,7,7,6 | 7,7 | 持平（本就不受禁区影响） |

⇒ **4 更好 / 1 持平 / 0 变差**。

`SMD Pad to Track` 是焊盘边缘净空，与禁区位置无关。把它算进汇总，
等于用无关量稀释结论 —— 这正是「指标选错」的第三次出现。

## 新判据

- ②a 没有任何类型在有盒时归零率更低（机制不许帮倒忙）
- ②b 至少有一个类型更好（机制确实有效）
"""
import io

P = 'test/leaf-type-breakdown.mjs'
lines = io.open(P, encoding='utf-8').read().split('\n')

# 文件是 CRLF —— 所有比较前先 rstrip('\r')
lines = [ln.rstrip('\r') for ln in lines]

# 定位：从「判据是『归零率』」注释开始，到 withAB.push 语句**结束**（含）
start = None
end = None
for i, ln in enumerate(lines):
    if start is None and '判据是「归零率」' in ln:
        start = i
    if start is not None and 'withAB.push({ k, tVol' in ln:
        end = i
        break
assert start is not None, '找不到起点'
assert end is not None, '找不到终点'

# ★ 用 endswith('});') 而不是 startswith ——
#   `withAB.push({` 那一行不闭合，下一行才是 `    tv, cv, ... enough });`。
#   我上一版用 startswith 所以永远找不到。
push_end = None
for i in range(end, min(end + 10, len(lines))):
    if lines[i].strip().endswith('});'):
        push_end = i
        break
assert push_end is not None, '找不到 withAB.push 结尾'

NEW_BLOCK = r'''  // ★★ 判据必须**逐类型**，不能汇总。
  //
  //   汇总口径的致命伤：把不受 copperVoids 影响的类型也加进来。
  //   实测新增 2 次构建后 `SMD Pad to Track` 从「恒定 7」变成 `7,6`
  //   （POLYGON 解析修好后降了 1 条），于是它被计入「波动成分」——
  //   而它两组都不归零，把两组的汇总归零率一起拉到 0，结论失效。
  //
  //   逐类型看才清楚（Mic_V3 @1625x3700，有盒 6 / 无盒 2）：
  //     Track to Track        有盒 0,0,0,0,0,0  无盒 3,2  ⇒ 更好
  //     Slot Region to Track  有盒 0,0,0,0,0,0  无盒 3,2  ⇒ 更好
  //     Track to Via          有盒 0,0,0,0,0,0  无盒 3,0  ⇒ 更好（100% vs 50%）
  //     TH Pad to Track       有盒 0,0,0,0,0,0  无盒 2,2  ⇒ 更好
  //     SMD Pad to Track      有盒 7,7,7,7,7,6  无盒 7,7  ⇒ 持平（本不受禁区影响）
  //   ⇒ 4 更好 / 1 持平 / 0 变差
  //
  //   名字必须与语义一致：overlap=true 表示两组**重叠**。
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  const zeroRate = (a) => {
    const z = a.filter((x) => x === 0).length;
    return { z, n: a.length, pct: Math.round((100 * z) / a.length) };
  };

  const perType = [];
  for (const sv of series) {
    const tArr = wb.map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    const cArr = nb.map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    if (!tArr.length || !cArr.length) continue;
    const tr = zeroRate(tArr), cr = zeroRate(cArr);
    perType.push({
      type: sv.t, tArr, cArr, tr, cr,
      better: tr.pct > cr.pct,
      worse: tr.pct < cr.pct,
    });
  }

  const nBetter = perType.filter((p) => p.better).length;
  const nWorse = perType.filter((p) => p.worse).length;
  const nSame = perType.length - nBetter - nWorse;

  console.log('      逐类型归零率（有盒 / 无盒）：');
  for (const p of perType) {
    const tag = p.better ? `${C.green}更好${C.reset}`
      : (p.worse ? `${C.red}变差${C.reset}` : `${C.dim}持平${C.reset}`);
    console.log(`        ${short(p.type).padEnd(24)} `
      + `有盒 ${p.tr.z}/${p.tr.n} = ${String(p.tr.pct).padStart(3)}%   `
      + `无盒 ${p.cr.z}/${p.cr.n} = ${String(p.cr.pct).padStart(3)}%   ${tag}`);
  }
  console.log(`      ⇒ ${nBetter} 更好 / ${nSame} 持平 / ${nWorse} 变差`
    + `   总叶子重叠=${overlap(tTot, cTot)}`);

  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  const enough = wb.length >= 2 && nb.length >= 2;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ 2）`
      + ` —— 算不出归零率，不计入判据${C.reset}`);
  }

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    perType, nBetter, nWorse, nSame,
    noWorse: nWorse === 0, anyBetter: nBetter > 0, enough });'''

lines[start:push_end + 1] = NEW_BLOCK.split('\n')
s = '\n'.join(lines)

# ② 汇总判据替换
OLD2 = """const volBetter = measurable.filter((g) => g.better);"""
NEW2 = """const noWorse = measurable.filter((g) => g.noWorse);
const anyBetter = measurable.filter((g) => g.anyBetter);"""
assert s.count(OLD2) == 1, '锚点 volBetter %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# 找并替换原来那条 check
import re
m = re.search(r"check\('② 波动成分归零率：有盒必须严格高于无盒'[\s\S]*?\n\s*: '分母 0'\);", s)
assert m, '找不到 ② 的 check'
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
      + `；对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须逐类型分解`
    : '分母 0');"""
s = s[:m.start()] + NEW3 + s[m.end():]

# 总结行
s = s.replace(
    "  + `（波动成分归零率 ${volBetter.length}/${measurable.length} 组有盒更高；`",
    "  + `（${noWorse.length}/${measurable.length} 组无「变差」类型、`\n"
    "  + `${anyBetter.length}/${measurable.length} 组有「更好」类型；`")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：判据② 逐类型化（②a 不许变差 / ②b 至少一类型更好）')
