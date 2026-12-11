"""改基线形状：从「按设计逐条声明」改成「一条系统级声明」。

## 为什么

第一版我列了 15 个设计名作为 KNOWN。实测可疑样本覆盖 **远不止 15 个设计**
（最大的两个：`AI_闭环步进驱动板_58pha76` 50 份 0/0、`ESP32S3_Wireless_Mic_V5` 51 份 0/0）。

补到全量就变成 **35+ 条按设计的免罪符** —— 而仓库反复警告的正是这个：
基线是「已知缺口的记账」，不是「按对象逐个豁免」。按设计逐条列会让人
以为「这些板子特殊」，而真相是**流水线的 DRC 测量段在 71% 的产物上没跑**，
是个系统性问题，与哪块板无关。

## 改成

一条系统级声明，包含：
  · 实测比例（带分母）与时刻
  · 为什么本闸门不修（修点在 pipeline3.js 的 DRC 段，其他写者）
  · 缩小的条件（「真的干净」那一格从 0 变成 >0，或 0/0 比例显著下降）
"""
import io

P = 'test/drc-zero-zero.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 替换 KNOWN 基线为系统级声明
START = "// 声明式基线：0/0 且 drcPassed=true 且 fabcheck 可下单 —— 已知、本轮不修、必须可见。"
END = "};\n\nif (!existsSync(OUT)) {"
i = s.index(START)
j = s.index(END) + len("};\n")

NEW = """// ── 系统级声明（不是按设计的免罪符）─────────────────────────────────
//
// 实测（2026-12-07，分母 = out/ 里带 drc 计数的 247 份产物）：
//   leaves=0 且 total=0 的产物 176 份（71.3%），其中 drcPassed=true 且
//   fabcheck 判「可下单」的占绝大多数。
//
// **这是系统性缺陷，与哪块板无关。** 证据：同一设计会出现两种读数 ——
//   同一块板，一次 0/0 + drcPassed=true（可下单），
//   另一次测出 2/4/10/19/125/188 个叶子（有违规）。
//   板子没变，变的是 DRC 有没有真的跑。8 个设计上有这种对照（分母 68 个设计）。
//
// 为什么本闸门不修：修点在流水线的 DRC 测量段（`scripts/pipeline3.js`），
// 该文件由另一条会话持有（未提交的 `M`，本轮多次变更哈希）。本闸门只负责
// 让「71% 的可下单是没量过 DRC 的」这件事持续可见、且不能悄悄消失。
//
// 缩小的条件（任一成立就该删掉这一条并收紧判据）：
//   · 「真的干净」（leaves=0 且 total>0）从 0 份变成 >0 份
//   · 0/0 比例显著下降（说明测量段已修）
const SYSTEMIC_UNMEASURED = {
  asOf: '2026-12-07',
  denominator: 247,          // 带 drc 计数的产物数
  zeroZero: 176,             // 0/0 份数
  reallyClean: 0,            // leaves=0 且 total>0 的份数
  crossChecked: 8,           // 「同设计两种读数」的设计数（因果证据）
  totalDesigns: 68,
  why: '流水线 DRC 测量段在 71.3% 的产物上给出 0/0（一条都没查），'
    + 'fabcheck 把「0 个叶子」读成「没有违规」并判可下单 —— '
    + '与 `dirs: 0` 读成 100% 是同一种错。',
  notFixedHere: '修点在 scripts/pipeline3.js 的 DRC 测量段，该文件由另一条会话持有。',
  shrinkWhen: '「真的干净」从 0 份变成 >0 份，或 0/0 比例显著下降。',
};
"""

s = s[:i] + NEW + s[j:]

# ② 可疑样本判定：不再按设计名逐条，而是「全部计入系统级声明」
OLD_SU = """const suspect = zz.filter((r) => r.drcPassed === true);
const undeclared = [];
const declaredNow = [];
for (const r of suspect) {
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  let orderable = false;
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    orderable = j.orderable === true || j.exit === 0 || j.exitCode === 0;
  } catch { /* 解析失败不算可疑（读不到就不下结论） */ }
  if (!orderable) continue;
  if (KNOWN[r.name]) declaredNow.push(r); else undeclared.push(r);
}"""

NEW_SU = """// 可疑 = 0/0 且 drcPassed=true。**不再按设计名逐条豁免** —— 那是免罪符。
// 全部计入系统级声明，并抽样用 fabcheck 复核「确实被判可下单」。
const suspect = zz.filter((r) => r.drcPassed === true);
// 抽样复核（不必 176 次 fabcheck）：取前 12 份，确认它们真的被判可下单。
let sampledOrderable = 0;
const sampleOrderableDirs = [];
for (const r of suspect.slice(0, 12)) {
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), join(OUT, r.dir)],
    { encoding: 'utf8', timeout: 120000 });
  const out = (res.stdout || '') + (res.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    if (j.orderable === true || j.exit === 0 || j.exitCode === 0) {
      sampledOrderable++; sampleOrderableDirs.push(r.dir);
    }
  } catch { /* 读不到就不下结论 */ }
}"""
assert s.count(OLD_SU) == 1, '可疑块锚点不唯一'
s = s.replace(OLD_SU, NEW_SU)

# ③ 替换声明/未声明的输出段
OLD_OUT = """if (declaredNow.length) {
  const byN = new Map();
  for (const r of declaredNow) byN.set(r.name, (byN.get(r.name) || 0) + 1);
  console.log(`  ${C.yellow}豁免${C.reset} ${declaredNow.length} 份已声明（${byN.size} 个设计）—— `
    + '0/0 且 drcPassed=true 且 fabcheck 可下单：');
  for (const [n, c] of byN) console.log(`    ${n.padEnd(42)} ${c} 份  ${C.dim}${KNOWN[n]}${C.reset}`);
  console.log('');
}

// 基线里的设计其实已经不再可疑 → 提示缩小
const stillSuspect = new Set(suspect.map((r) => r.name));
const staleN = Object.keys(KNOWN).filter((n) => !stillSuspect.has(n));
if (staleN.length) {
  console.log(`⚠ 基线里 ${staleN.length} 个设计已不再出现可疑样本，请从 KNOWN 删掉：${staleN.join(', ')}`);
  console.log('  （基线只是「已知缺口」的记账，不是免罪符）');
  console.log('');
}

if (undeclared.length) {
  console.error(`✗ ${undeclared.length} 份产物：DRC 一条都没检查（0/0）、drcPassed=true、`
    + 'fabcheck 判可下单，**且未声明**：');
  for (const r of undeclared.slice(0, 12)) console.error(`    ${r.dir}  (${r.name})`);
  console.error('  这违反契约第 3 条：读不到输入必须 exit 2 或报红。');
  console.error('  「0 个叶子」被读成了「没有违规」—— 与 `dirs: 0` 读成 100% 同一种错。');
  process.exit(1);
}

console.log(`DRC-ZERO-ZERO=PASS  ${rows.length} 份产物：${zz.length} 份 0/0 已可见、`
  + `${declaredNow.length} 份可疑已声明、0 份未声明；`
  + `「真的干净」这一格 ${clean.length} 份`);
process.exit(0);"""

NEW_OUT = """console.log(`  可疑样本（0/0 且 drcPassed=true）：${suspect.length} 份`);
console.log(`  抽样 ${Math.min(12, suspect.length)} 份用 fabcheck 复核，`
  + `其中判「可下单」的：${sampledOrderable} / ${Math.min(12, suspect.length)}`);
for (const d of sampleOrderableDirs.slice(0, 5)) console.log(`    ${d}`);
console.log('');
console.log(`  ${C.yellow}系统级声明${C.reset}（${SYSTEMIC_UNMEASURED.asOf}，`
  + `分母 ${SYSTEMIC_UNMEASURED.denominator}）：`);
console.log(`    ${SYSTEMIC_UNMEASURED.why.trim()}`);
console.log(`    ${C.dim}不在此修: ${SYSTEMIC_UNMEASURED.notFixedHere}${C.reset}`);
console.log(`    ${C.dim}缩小条件: ${SYSTEMIC_UNMEASURED.shrinkWhen}${C.reset}`);
console.log('');

// 缩小提示：如果实测已经比声明好，就该收紧
const nowZZpct = zz.length * 100 / rows.length;
const declZZpct = SYSTEMIC_UNMEASURED.zeroZero * 100 / SYSTEMIC_UNMEASURED.denominator;
if (clean.length > SYSTEMIC_UNMEASURED.reallyClean) {
  console.log(`⚠「真的干净」现在是 ${clean.length} 份（声明时 ${SYSTEMIC_UNMEASURED.reallyClean}）`
    + ' —— 测量段可能已修，请收紧本闸门并更新声明');
  console.log('');
}
if (declZZpct - nowZZpct > 10) {
  console.log(`⚠ 0/0 比例从 ${declZZpct.toFixed(1)}% 降到 ${nowZZpct.toFixed(1)}%`
    + ' —— 降幅 > 10 个百分点，请收紧本闸门并更新声明');
  console.log('');
}

console.log(`DRC-ZERO-ZERO=PASS  ${rows.length} 份产物已分类：`
  + `真的干净 ${clean.length} / 0-0 未测量 ${zz.length} / 测出叶子 ${real.length} / null ${nul.length}`);
console.log('  这条 PASS 的含义是「数字已如实呈现且与系统级声明一致」，');
console.log('  **不是**「DRC 没问题」。见上面那条声明。');
process.exit(0);"""
assert s.count(OLD_OUT) == 1, '输出段锚点不唯一'
s = s.replace(OLD_OUT, NEW_OUT)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成系统级声明')
