"""修 npth-void-generalization：产物索引必须优先选「有 DRC 遥测」的那份。

## 问题

闸门按目录名字典序取「最新」产物，于是取到了
`USBC_Power_ESD-20261208-020644`（那次构建因静态审计拒绝而失败，
只有 `_design.snapshot.json` + `_gates.independent.json`，没有 `_log.json`）。
结果两个设计都显示「无 DRC 遥测」→ 分母 0 → 退 2。

退 2 本身是对的（没测成 ≠ 通过），但选产物的策略不对：
**「最新目录」不等于「最新一次成功产出遥测的目录」**。

## 修法

索引时要求该目录**有 `_log.json` 且里面有 drcLeaves 事件**，否则不算候选。
如果某设计一个这样的产物都没有，如实计入 `noTelemetry`，不假装没有。

## 为什么不能放宽成「只要目录存在就算」

那样会让一次失败的构建把上一次的成功证据顶掉 ——
而「用一次没跑完的构建去否定已有证据」正是本 session §9.12 记的错误形状。
"""
import io

P = 'test/npth-void-generalization.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """// ── 产物索引：设计名 → 最新目录 ────────────────────────────────────
const latest = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 无快照 */ }
  if (!name) {
    // 兜底：目录名去掉 -YYYYMMDD-HHMMSS 后缀
    const m = d.match(/^(.+)-\\d{8}-\\d{6}$/);
    if (m) name = m[1];
  }
  if (!name) continue;
  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}"""

NEW = """// ── 产物索引：设计名 → 最新「带 DRC 遥测」的目录 ────────────────────
//
// 「最新目录」不等于「最新一次成功产出遥测的目录」。
// 实测踩过：一次被静态电气审计拒绝的构建留下
// `USBC_Power_ESD-20261208-020644/`（只有 _design.snapshot.json +
// _gates.independent.json，没有 _log.json），按目录名取最新就会取到它，
// 于是分母变成 0、闸门退 2。
//
// 退 2（没测成）本身是对的，但选产物的策略不对：**不能用一次没跑完的构建
// 顶掉上一次的成功证据**（docs/ENCLOSURE.md §9.12 记的就是这个错误形状）。
const latest = new Map();
const dirsWithLog = new Map();   // 设计名 → 有遥测的目录数（用于报告）
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 无快照 */ }
  if (!name) {
    const m = d.match(/^(.+)-\\d{8}-\\d{6}$/);
    if (m) name = m[1];
  }
  if (!name) continue;

  // 必须真的有 DRC 叶子遥测，否则不算候选
  let hasDrcTelemetry = false;
  try {
    const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    hasDrcTelemetry = (lg.entries || []).some((e) => e && e.s === 'drcLeaves' && e.v);
  } catch { hasDrcTelemetry = false; }
  if (!hasDrcTelemetry) continue;

  dirsWithLog.set(name, (dirsWithLog.get(name) || 0) + 1);
  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}"""

assert s.count(OLD) == 1, '索引锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 报告的「无产物」表述改成「无带遥测的产物」
OLD2 = """  console.log(`  有产物且读到 DRC 叶子遥测的：${measured.length} / ${declared.length}`
  + `（无产物 ${noArtifact} 个，不计入分母）`);"""
NEW2 = """  console.log(`  有产物且读到 DRC 叶子遥测的：${measured.length} / ${declared.length}`
    + `（无带遥测产物的 ${noArtifact} 个，不计入分母）`);"""
assert s.count(OLD2) == 1, '报告锚点不唯一'
s = s.replace(OLD2, NEW2)

OLD3 = """      + String(r.voids.length).padEnd(8) + '—'.padEnd(8) + '（无产物）');"""
NEW3 = """      + String(r.voids.length).padEnd(8) + '—'.padEnd(8) + '（无带 DRC 遥测的产物）');"""
assert s.count(OLD3) == 1, '表格锚点不唯一'
s = s.replace(OLD3, NEW3)

OLD4 = """check('① 每个声明了 slot 禁布区的设计都有产物可核',
  noArtifact === 0,
  noArtifact === 0 ? `${declared.length} 个全部有` : `${noArtifact} 个无产物（见上表）`);"""
NEW4 = """check('① 每个声明了 slot 禁布区的设计都有「带 DRC 遥测」的产物可核',
  noArtifact === 0,
  noArtifact === 0
    ? `${declared.length} 个全部有`
    : `${noArtifact} 个没有任何带 drcLeaves 遥测的产物（见上表）—— 失败的构建不能顶替证据`);"""
assert s.count(OLD4) == 1, '判据① 锚点不唯一'
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成只选「带 DRC 遥测」的产物')
