"""收紧 ab-comparability 的「危险」判据：必须排除 routeRecovered=true 的合法情形。

## 第一版把合法的算成了危险

第一版判据 = `routeState !== 'completed'` 且 fabcheck 可下单 → 报危险。命中 9 个。
但核实混淆变量后：

| 产物 | routeState | routeRecovered | leaves | fabcheck |
|---|---|---|---|---|
| AI_闭环步进驱动板_58pha76 | TIMEOUT | **true** | 0 | 可下单 ← **合法**：超时后恢复了 |
| ESP32S3_Wireless_Mic_V5-234122 | TIMEOUT | **true** | 0 | 可下单 ← **合法** |
| AIGLASS_HeadEnd_PWR_V0 | failed | **false** | **null** | 可下单 ← ★ 真危险 |
| ESP32S3_Wireless_Mic-134738 | TIMEOUT | **false** | **null** | 可下单 ← ★ 真危险 |

`routeRecovered: true` = 路由超时后**重新跑通了**，最终布线是完整的，
所以 fabcheck 说可下单是**正确**的。把它算成缺陷就是又一次混淆变量误判 ——
我这一轮已经因为同类错误栽过一次（把 TIMEOUT 的 125 叶子归因给禁区）。

## 真危险的精确条件

    routeState != 'completed'
    AND routeRecovered != true
    AND drcLeafCount 是 null/undefined（DRC 从未被测量）
    AND fabcheck 判可下单

意思是：**路由没跑完、恢复也失败了、DRC 从未测量，而 fabcheck 说这块板可以下单。**
那是契约第 3 条（闸门不许静默：读不到输入必须 exit 2 或报红）的直接违反。
"""
import io

P = 'test/ab-comparability.mjs'
s = io.open(P, encoding='utf-8').read()

# ① rows 里补 routeRecovered
OLD = """  rows.push({
    dir: d,
    routeState: String(g.routeState),
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    ok: j.ok,
  });"""
NEW = """  rows.push({
    dir: d,
    routeState: String(g.routeState),
    // routeRecovered=true 表示超时后**重新跑通了**，最终布线完整 —— 那不算缺陷。
    // 第一版漏了这个字段，把 2 个合法产物算成危险（又一次混淆变量误判）。
    recovered: g.routeRecovered === true,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    ok: j.ok,
  });"""
assert s.count(OLD) == 1, 'rows 锚点不唯一'
s = s.replace(OLD, NEW)

# ② 危险判据
OLD2 = """const dangerous = [];
for (const r of rows) {
  if (r.routeState === 'completed') continue;
  // 只查少量，避免 200+ 次 fabcheck
  const res = spawnSync(process.execPath,
    [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const orderable = j.orderable === true || j.exit === 0 || j.exitCode === 0;
    if (orderable) dangerous.push(r.dir);
  } catch { /* 解析失败不影响分布统计 */ }
}"""
NEW2 = """// 危险 = 路由没跑完 且 恢复失败 且 DRC 从未测量 且 fabcheck 说可下单。
// 精确到这个条件才报，否则会把「超时后恢复成功」的合法产物也算进来。
const suspect = rows.filter((r) => r.routeState !== 'completed'
  && !r.recovered
  && r.leaves === null);
const dangerous = [];
for (const r of suspect) {
  const res = spawnSync(process.execPath,
    [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const orderable = j.orderable === true || j.exit === 0 || j.exitCode === 0;
    if (orderable) dangerous.push(r.dir);
  } catch { /* 解析失败不影响分布统计 */ }
}
console.log(`  可疑样本（未完成 + 未恢复 + DRC 从未测量）：${suspect.length} 个`);
for (const r of suspect.slice(0, 8)) {
  console.log(`    ${r.dir.padEnd(46)} routeState=${r.routeState} leaves=null`);
}
console.log('');"""
assert s.count(OLD2) == 1, '危险判据锚点不唯一'
s = s.replace(OLD2, NEW2)

# ③ 结论行说清口径
OLD3 = """  console.error(`✗ ${dangerous.length} 个产物的路由**没跑完**（routeState != completed），`
    + 'fabcheck 却判「可下单」：');"""
NEW3 = """  console.error(`✗ ${dangerous.length} 个产物：路由没跑完、恢复失败、**DRC 从未测量**，`
    + 'fabcheck 却判「可下单」：');"""
assert s.count(OLD3) == 1, '结论锚点不唯一'
s = s.replace(OLD3, NEW3)

OLD4 = """  console.error('  这意味着评审基于一份**不完整**的布线。比「不可下单」更危险：');
  console.error('  它看起来通过了。');"""
NEW4 = """  console.error('  这违反契约第 3 条：读不到输入必须 exit 2 或报红，不许退化成「空集合 + 通过」。');
  console.error('  DRC 从未测量却是「可下单」，比「不可下单」更危险 —— 它看起来通过了。');
  console.error('  处置：fabcheck 应当在 drcLeafCount 缺失 + routeState 异常时判 exit 2（没测成），');
  console.error('        而不是把它当作「没有 DRC 问题」。');"""
assert s.count(OLD4) == 1, '处置锚点不唯一'
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已收紧为精确条件（排除 routeRecovered=true）')
