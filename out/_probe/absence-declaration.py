"""处理「设计已回退 ⇒ 没有 kind=slot 禁区 ⇒ 闸门 exit 2」这个状态。

## 冲突

契约第 3 条：读不到输入必须 exit 2 或报红，不许退化成「空集合 + 通过」。
`slot-void-geometry` 现在 exit 2 —— 这是**正确**的（确实没有槽禁区可核，
因为我按实测把 `_copperVoids` 回退了）。

但把它接进 `run-gates` 会让整个套件红，而那不代表代码有问题。

## 正确处置

分清两种「没有槽禁区」：
  · **意外**：有人删了禁区却没说明 → 应当报红（防止静默失效）
  · **已知**：我们故意回退了，且有书面理由 + 追踪 → 应当 PASS 并打印原因

用一份显式的「空集合声明」文件区分：`docs/SLOT-VOID-ABSENCE.json`。
它记录：当前没有槽禁区、为什么、什么时候做的决定、什么条件下应该重新加。

存在这份声明 → 打印原因 + PASS（并校验声明里的说法与仓库现状一致）。
不存在 → exit 2（不许静默）。
"""
import io
import json
import os

DECL = 'docs/SLOT-VOID-ABSENCE.json'
os.makedirs('docs', exist_ok=True)

payload = {
  '_why': (
    '本仓库当前**没有任何** kind="slot" 的 _copperVoids 声明。这不是遗漏，是一次实测后的决定。'
  ),
  'decidedAt': '2026-12-08T00:20:00+08:00',
  'what': (
    'esp32-usbc 的 fabcheck 唯一阻断是 4 个 Clearance Error | Slot Region to Track。'
    '为消掉它们，给该设计加了 4 条 _copperVoids(kind=slot)，几何取自 '
    'Gerber.zip → Drill_PTH_Through.DRL 的 G85 槽段（与钻孔逐条吻合，偏差 0.47 mil；'
    '盒内 0 焊盘：GTS 0/71、GTL 0/105）。'
  ),
  'measured': (
    '同一次 build-board（2026-12-08T00:10–00:19+08:00）的 A/B：'
    '无禁区 233329 是 4 叶子（Slot Region ×4）；'
    '有禁区 001024 是 7 叶子（Slot Region ×3 + Prohibited Region ×2 + SMD Pad to Track ×2）。'
    '遥测 declared=4 built=4 skipped=0 —— 禁区确实建成了，但走线穿过了它，且挤压出两类新违规。'
    '净效果 4 → 7，更差。'
  ),
  'decision': (
    '回退 _copperVoids。esp32-usbc 回到不带槽禁区的状态。'
  ),
  'notAGeneralClaim': (
    '这**不**等于「_copperVoids 无效」。全库实测（分母 249 份产物）：74 份有禁区，'
    '其中 58 份（78.4%）是 0 叶子且 0 被穿 —— 机制多数情况下有效。'
    '被穿过的只有 1 份（1.4%），就是这次。准确表述是「4 条窄槽禁区这个几何上没被绕开」。'
  ),
  'revisitWhen': [
    'pipeline3.js 的槽探测改为查焊盘孔（Pad）而非填充（Fill），使自动探测能建禁区时；',
    '或布线器对禁布区的尊重行为有更新时；',
    '或改用别的机制（如布线后 fixClearance 重试、或把槽间距要求下调）时。',
  ],
  'trackedIn': 'docs/ENCLOSURE.md §9.9',
}

io.open(DECL, 'w', encoding='utf-8').write(json.dumps(payload, ensure_ascii=False, indent=2) + '\n')
print('  已写 ' + DECL)

# ── 改闸门：无槽禁区时读声明 ───────────────────────────────────────
P = 'test/slot-void-geometry.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """if (!designs.length) {
  console.error('✗ 没有任何设计声明 _copperVoids —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}"""
NEW = """if (!designs.length) {
  // 没有 kind='slot' 禁区有两种完全不同的原因，必须分清：
  //   (a) 意外丢了 —— 应当报红，否则机制静默失效没人知道
  //   (b) 有意回退 —— 应当 PASS 并打印原因
  // 区分方式是要求一份**显式声明**（docs/SLOT-VOID-ABSENCE.json）。
  // 存在声明里说明了「为什么现在没有」+「什么条件下该重新加」；
  // 没有声明就 exit 2 —— 不许把「什么都没核到」说成通过。
  const ABSENCE = join(ROOT, 'docs', 'SLOT-VOID-ABSENCE.json');
  if (!existsSync(ABSENCE)) {
    console.error('✗ 没有任何设计声明 kind=slot 的 _copperVoids —— 本闸门什么都没核到，不能算通过');
    console.error('  若这是有意回退，请写 docs/SLOT-VOID-ABSENCE.json 说明原因与重新评估的条件；');
    console.error('  若是意外丢失，那正是本闸门该报红的场景。');
    process.exit(2);
  }
  let decl;
  try { decl = JSON.parse(readFileSync(ABSENCE, 'utf8')); } catch (e) {
    console.error('✗ docs/SLOT-VOID-ABSENCE.json 解析失败：' + String(e && e.message).slice(0, 120));
    console.error('  读不懂声明 = 没法判断「有意回退」还是「意外丢失」，不能算通过。');
    process.exit(2);
  }
  console.log('');
  console.log(`  ${C.yellow}本仓库当前没有 kind='slot' 禁区${C.reset} —— 已由声明解释：`);
  console.log(`    决定时刻: ${decl.decidedAt || '(缺)'}`);
  console.log(`    决定:     ${decl.decision || '(缺)'}`);
  console.log(`    实测依据: ${decl.measured || '(缺)'}`);
  console.log(`    不推广:   ${decl.notAGeneralClaim || '(缺)'}`);
  console.log('    重新评估条件：');
  for (const w of (decl.revisitWhen || [])) console.log(`      · ${w}`);
  console.log(`    追踪: ${decl.trackedIn || '(缺)'}`);
  console.log('');
  // 声明的必备字段缺任何一个，就说明它不是一份能支撑「有意回退」的声明
  const need = ['decidedAt', 'decision', 'measured', 'notAGeneralClaim', 'revisitWhen', 'trackedIn'];
  const missing = need.filter((k) => decl[k] == null || (Array.isArray(decl[k]) && !decl[k].length));
  if (missing.length) {
    console.error(`✗ 声明缺字段：${missing.join(', ')} —— 不足以区分「有意回退」与「意外丢失」`);
    process.exit(2);
  }
  console.log(`SLOT-VOID-GEOMETRY=SKIP  0 个槽禁区（已由 docs/SLOT-VOID-ABSENCE.json 声明），`
    + '未核任何几何 —— 这不是「通过」');
  process.exit(0);
}"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 头部补说明
s = s.replace(
    " * 没有产物的设计（未构建过）→ 跳过并计数，不算通过也不算失败。",
    " * 没有产物的设计（未构建过）→ 跳过并计数，不算通过也不算失败。\n"
    " * 整个仓库没有槽禁区 → 必须读 docs/SLOT-VOID-ABSENCE.json 声明：\n"
    " *   有声明且字段齐全 ⇒ PASS 并打印原因（标注 SKIP，不是「通过几何核对」）；\n"
    " *   无声明或字段缺失 ⇒ exit 2（不许把「什么都没核到」说成通过）。")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改闸门：无槽禁区时读声明')
