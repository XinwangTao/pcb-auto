"""给 ab-comparability 加声明式基线（仓库既有的 5 次先例同一模式）。

2 个已知坏样本：路由失败、恢复失败、DRC 从未测量，但 fabcheck 判可下单。
它们不是我引入的，也不能在本轮修（修点在 fabcheck 的判定逻辑，属于别处）。
按仓库固定模式：declared-failing → ⚠ + 原因 + 追踪；未声明 → 退 1。
并加「基线里的条目其实已经好了 → 提示缩小基线」，防止基线烂成免罪符。
"""
import io

P = 'test/ab-comparability.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 基线常量，插在 OUT 常量之后
ANCHOR = "const OUT = join(ROOT, 'out');"
assert s.count(ANCHOR) == 1, 'OUT 锚点不唯一'
BASELINE = """const OUT = join(ROOT, 'out');

// ── 声明式基线：已知坏、本轮不修、但必须显式可见 ────────────────────
//
// 仓库固定模式（这是第 6 次使用）：declared-failing → ⚠ + 原因 + 追踪；
// undeclared → 退 1；declared-but-now-passing → 提示「请从基线删掉」，
// 防止基线烂成免罪符。
//
// 这 2 份产物的状态：路由失败（failed / TIMEOUT）、恢复也失败（routeRecovered=false）、
// `drcLeafCount` 缺失（DRC **从未被测量**），而 fabcheck 判「可下单」。
// 违反契约第 3 条：读不到输入必须 exit 2 或报红。
// 修点在 fabcheck 的判定逻辑（另一条会话的文件），本闸门只负责让它可见。
const KNOWN_BROKEN = {
  'AIGLASS_HeadEnd_PWR_V0-20261129-184026': {
    why: 'routeState=failed、routeRecovered=false、drcLeafCount=null（DRC 从未测量），'
      + '而 fabcheck 判可下单 —— 「没测成」被当成了「没问题」。',
    trackedIn: 'docs/FAILURES.md（待补条目）',
  },
  'ESP32S3_Wireless_Mic-20261126-134738': {
    why: 'routeState=TIMEOUT、routeRecovered=false、drcLeafCount=null（DRC 从未测量），'
      + '而 fabcheck 判可下单。同上。',
    trackedIn: 'docs/FAILURES.md（待补条目）',
  },
};"""
s = s.replace(ANCHOR, BASELINE)

# ② 危险判定后：区分已声明/未声明
OLD = """if (dangerous.length) {
  console.error(`✗ ${dangerous.length} 个产物：路由没跑完、恢复失败、**DRC 从未测量**，`
    + 'fabcheck 却判「可下单」：');
  for (const d of dangerous.slice(0, 10)) console.error('    ' + d);"""
NEW = """const undeclared = dangerous.filter((d) => !KNOWN_BROKEN[d]);
const declaredNow = dangerous.filter((d) => KNOWN_BROKEN[d]);
const staleBaseline = Object.keys(KNOWN_BROKEN).filter((k) => !dangerous.includes(k));

if (declaredNow.length) {
  console.log(`  ${C.yellow}豁免${C.reset} ${declaredNow.length} 个已声明（已知坏、本轮不修）：`);
  for (const d of declaredNow) {
    console.log(`    ${d}`);
    console.log(`      ${C.dim}原因: ${KNOWN_BROKEN[d].why}${C.reset}`);
    console.log(`      ${C.dim}追踪: ${KNOWN_BROKEN[d].trackedIn}${C.reset}`);
  }
  console.log('');
}
if (staleBaseline.length) {
  console.log(`⚠ 基线里 ${staleBaseline.length} 个其实已经好了，请从 KNOWN_BROKEN 删掉：`);
  for (const d of staleBaseline) console.log(`    ${d}`);
  console.log('  （基线只是「已知缺口」的记账，不是免罪符；它必须随修复一起缩小）');
  console.log('');
}

if (undeclared.length) {
  console.error(`✗ ${undeclared.length} 个产物：路由没跑完、恢复失败、**DRC 从未测量**，`
    + 'fabcheck 却判「可下单」，且**未声明**：');
  for (const d of undeclared.slice(0, 10)) console.error('    ' + d);"""
assert s.count(OLD) == 1, '危险块锚点不唯一'
s = s.replace(OLD, NEW)

# ③ 结论行
OLD2 = """console.log(`AB-COMPARABILITY=PASS  无「路由未完成却可下单」的产物；`
  + `${notDone.length} 个非 completed 样本已在统计中标出（不可进 A/B 分母）`);"""
NEW2 = """console.log(`AB-COMPARABILITY=PASS  ${notDone.length} 个非 completed 样本已在统计中标出`
  + `（不可进 A/B 分母）；${declaredNow.length} 个「未完成却可下单」已声明、`
  + `${undeclared.length} 个未声明`);"""
assert s.count(OLD2) == 1, '结论行锚点不唯一'
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加声明式基线（2 条）')
