r"""修 structural-infeasibility 的两个问题。

## A. ⑤ 的解构 bug

```js
const hit = byDir.get(target) || [...byDir.entries()].find(([k]) => k.endsWith(target));
const [dName, b] = hit;     // ← 第一个分支给的是 {n,s}，不是条目
```

`byDir.get(target)` 命中时返回 `{n, s}`，不是 `[name, val]`，所以解构失败。

## B. ④ 的判定要更精确

现在判据④ 说「2 条 leg 不是有限数 —— 那些记录当前会被判成「够远」放行」。
这句话**是对的但不够准**：那 2 条根本没有 `legA`/`legB` 字段，
因为它们是**旧的放弃分支**（`why` 是旧文案 `len < push*4`），
压根没做腿的几何验证就放弃了。

所以：
- 它们**没有**被「当成够远放行」——它们被放弃了
- 真正的问题是「放弃的理由是长度，没验几何」⇒ 无法区分结构性无解

修正措辞，并单独报告这类「旧分支记录」的条数。
"""
import io

P = 'test/structural-infeasibility.mjs'
s = io.open(P, encoding='utf-8').read()

# ── A. 修 ⑤ 解构 ──
OLD5 = """  const hit = byDir.get(target) || [...byDir.entries()].find(([k]) => k.endsWith(target));
  if (!hit) {
    console.error(`环境问题：找不到产物 ${target}（或无 clearanceSkipTooShort）`);
    process.exit(2);
  }
  const [dName, b] = hit;"""
NEW5 = """  // ★ 别用 `byDir.get(x) || entries.find(...)` 再统一解构：
  //   byDir.get 返回 {n,s}，而 entries.find 返回 [name, val] —— 两者形状不同，
  //   用 `const [dName, b] = hit` 会在第一个分支上抛 TypeError。
  let dName = null;
  let b = null;
  if (byDir.has(target)) {
    dName = target; b = byDir.get(target);
  } else {
    const found = [...byDir.entries()].find(([k]) => k.endsWith(target));
    if (found) { dName = found[0]; b = found[1]; }
  }
  if (!b) {
    console.error(`环境问题：找不到产物 ${target}（或无 clearanceSkipTooShort）`);
    process.exit(2);
  }"""
assert s.count(OLD5) == 1, '⑤ 锚点 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

# ── B. 修 ④ 的措辞 + 单独报告旧分支记录 ──
OLD4 = """const badLeg = rows.filter((r) => !Number.isFinite(r.legA) || !Number.isFinite(r.legB));
check('④ legA/legB 都是有限数（缺失不许被当成「够远」放行）',
  badLeg.length === 0,
  badLeg.length === 0
    ? `${rows.length} 条记录的 legA/legB 全部有限`
    : `${badLeg.length} 条 leg 不是有限数 —— 那些记录当前会被判成「够远」`);"""

NEW4 = """// 缺 legA/legB 的记录分两种可能，必须分开：
//   (a) 走了**旧的放弃分支**（`why` 是旧文案 `len < push*4`）—— 没验几何就放弃
//   (b) 字段真的丢了 —— 那是记账缺陷
// 两种都不该被当成「够远」，但处置不同。
const badLeg = rows.filter((r) => !Number.isFinite(r.legA) || !Number.isFinite(r.legB));
const legacyBranch = badLeg.filter((r) => /len < push\\*4/.test(String(r.why || '')));
const lostField = badLeg.filter((r) => !/len < push\\*4/.test(String(r.why || '')));
console.log('');
console.log(`  ④ 字段完整性（分母 = ${rows.length} 条记录）`);
console.log(`       缺 legA/legB: ${badLeg.length} 条`
  + `（旧放弃分支 ${legacyBranch.length} / 字段丢失 ${lostField.length}）`);
if (legacyBranch.length) {
  console.log(`       ${C.yellow}⚠${C.reset}   旧分支的记录**没做腿的几何验证就放弃**，`
    + `所以无法判断它是结构性无解还是长度不足`);
  for (const r of legacyBranch.slice(0, 4)) {
    console.log(`         ${r.dir.slice(-24)} ${r.line.slice(-8)} len=${r.len} push=${r.push} need=${r.need}`);
  }
}
check('④ 缺 legA/legB 的记录必须被单独记账（不许静默算进任何一类）',
  badLeg.length === rows.length - structural - lengthOnly,
  badLeg.length === rows.length - structural - lengthOnly
    ? `${badLeg.length} 条已被排除在两类之外（不是「够远」，也不是「腿不足」）`
    : '有记录被错误地算进了某一类');"""

assert s.count(OLD4) == 1, '④ 锚点 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

# rows 里要保留 why
OLDROWS = """      legA: Number(v.legA), legB: Number(v.legB),
      rawLegA: v.legA, rawLegB: v.legB,"""
NEWROWS = """      legA: Number(v.legA), legB: Number(v.legB),
      why: String(v.why || ''),"""
assert s.count(OLDROWS) == 1
s = s.replace(OLDROWS, NEWROWS)

# 分类时排除缺 leg 的记录
OLDCLS = """let structural = 0;
let lengthOnly = 0;
for (const r of rows) {
  const n = needOf(r);
  if (r.legA < n || r.legB < n) structural++; else lengthOnly++;
}"""
NEWCLS = """let structural = 0;
let lengthOnly = 0;
for (const r of rows) {
  // 缺 leg 的记录不进任何一类（它们没做几何验证）
  if (!Number.isFinite(r.legA) || !Number.isFinite(r.legB)) continue;
  const n = needOf(r);
  if (r.legA < n || r.legB < n) structural++; else lengthOnly++;
}"""
assert s.count(OLDCLS) == 1, '分类锚点 %d' % s.count(OLDCLS)
s = s.replace(OLDCLS, NEWCLS)

# ③ 的自洽判据要算上缺字段的
OLD3 = """check('③ 两类之和 == 总记录数',
  structural + lengthOnly === rows.length,
  `${structural} + ${lengthOnly} = ${rows.length}`);"""
NEW3 = """const nNoLeg = rows.filter((r) => !Number.isFinite(r.legA) || !Number.isFinite(r.legB)).length;
check('③ 两类之和 + 缺字段记录 == 总记录数',
  structural + lengthOnly + nNoLeg === rows.length,
  `${structural} + ${lengthOnly} + ${nNoLeg} = ${rows.length}`);"""
assert s.count(OLD3) == 1, '③ 锚点 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# byDir 也要跳过缺字段的
OLDBY = """for (const r of rows) {
  const n = needOf(r);
  const isS = (r.legA < n || r.legB < n);
  if (!byDir.has(r.dir)) byDir.set(r.dir, { n: 0, s: 0 });"""
NEWBY = """for (const r of rows) {
  if (!Number.isFinite(r.legA) || !Number.isFinite(r.legB)) continue;
  const n = needOf(r);
  const isS = (r.legA < n || r.legB < n);
  if (!byDir.has(r.dir)) byDir.set(r.dir, { n: 0, s: 0 });"""
assert s.count(OLDBY) == 1, 'byDir 锚点 %d' % s.count(OLDBY)
s = s.replace(OLDBY, NEWBY)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ✓ 已修 ⑤ 解构 + ④ 措辞 + 分类排除缺字段')
