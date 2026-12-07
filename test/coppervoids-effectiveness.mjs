#!/usr/bin/env node
/**
 * `_copperVoids` 有效性闸门 —— 禁布区建成了，布线器真的尊重它吗？
 *
 * ── 一次实测（2026-12-08T00:10–00:19+08:00，同一设计 esp32-usbc，同一次 build-board）──
 *
 * 我给 `esp32-usbc` 加了 4 条 `_copperVoids`（`kind: 'slot'`），几何取自
 * `Gerber.zip` → `Drill_PTH_Through.DRL` 的 G85 槽段，与钻孔逐条吻合（偏差 0.47 mil）、
 * 盒内 0 焊盘。目标是消掉 4 个 `Clearance Error | Slot Region to Track`。
 *
 * 实测结果 — **更差了**：
 *
 *   | 产物 | 叶子 | `Prohibited Region to Track` | `SMD Pad to Track` | `Slot Region to Track` | 耗时 |
 *   |---|---|---|---|---|---|
 *   | 233329（无禁区） | 4 | 0 | 0 | 4 | 253 s |
 *   | 001024（有禁区） | **7** | **2** | **2** | 3 | 249 s |
 *
 * 遥测显示 `declared=4 built=4 skipped=0` —— **禁布区确实建成了**，
 * 但 DRC 报 `Prohibited Region to Track`：**走线穿过了我建的禁区**。
 *
 * 也就是说：
 *   · 禁布区被创建了（`built=4`）
 *   · 布线器**没有绕开它**（2 条走线穿过去）
 *   · 还挤压出 2 条新的 `SMD Pad to Track`
 *   · 目标类型只从 4 降到 3
 *
 * 这正是 `pipeline3.js` L4693 警告的「罩偏了会把通道堵死」—— 而我的几何是**精确的**
 * （与钻孔逐条吻合），所以问题不在于「罩偏」，而在于**布线器不尊重这个禁布区**。
 *
 * 结论（**限本几何**）：这 4 条窄槽禁区被走线穿过了，所以「用 _copperVoids 消掉
 * Slot Region to Track」这条路在**这个几何上**无效。我据此回退了设计。
 *
 * ⚠ 不要说成「布线器不尊重 _copperVoids」—— 那是把 n=1 推广成机制级判断。
 * 实测（分母 249 份产物 / 74 份有禁区）：**58 份（78.4%）是 0 叶子且 0 被穿**，
 * 也就是这条机制**多数情况下是有效的**。被穿过的只有 1 份（1.4%），就是我这次。
 * 所以准确的说法是「在这个几何上没绕开」，不是「这条机制不管用」。
 * 这正是 §9.7 / §9.8 两次栽过的同一个坑：拿一个反例宣布整条机制失效。
 *
 * ── 为什么这个闸门值得存在 ─────────────────────────────────────────
 * 「`built > 0`」看起来像成功，而它只证明**对象被创建**，不证明**行为发生**。
 * 这类「建成了但没用」的失败不会自己报错 —— 它只会让叶子数悄悄变多。
 * 必须有一道闸门盯着「建了之后有没有被穿过」。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 * 扫所有带 `copperVoids` 遥测且 `built > 0` 的产物：
 *   ① 若 DRC 叶子里有 `Prohibited Region to Track` → **禁区被穿过**（假防线）
 *   ② 统计「有禁区的产物」vs「无禁区的产物」的平均叶子数，给出方向
 *
 * 已有产物是先于本闸门产生的，其状态按声明式基线处理（第 8 次使用该模式）。
 *
 * 用法: node test/coppervoids-effectiveness.mjs
 * 退出码: 0 无「建了却被穿过」的未声明情形 / 1 有 / 2 没核到或环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');

// 声明式基线：已知「禁区建了却被穿过」的产物。
// 键是设计名（目录名受 cleanup.ps1 影响，不稳定）。
const KNOWN_PIERCED = {
  'AI_ESP32_C3_最小系统_13pc12u':
    '20261208-001024：declared=4 built=4，DRC 报 Prohibited Region to Track ×2 + '
    + 'SMD Pad to Track ×2（基线无禁区时 4 叶子、无这两类）'
    + '⇒ 这 4 条窄槽禁区没有被绕开（不是「机制无效」：74 份有禁区的产物里 58 份 0 叶子 0 被穿）。'
    + '设计已回退，产物在此保存为「built>0 ≠ 生效」的实例。',
};

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});
if (!dirs.length) {
  console.error('环境问题：out/ 里一个产物目录都没有 —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

// ── 采集 ────────────────────────────────────────────────────────────
const rows = [];
for (const d of dirs) {
  const p = join(OUT, d);
  const lp = join(p, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = lg.entries || [];

  let name = d;
  try {
    const s = JSON.parse(readFileSync(join(p, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 用目录名 */ }

  const cv = ent.find((e) => e && e.s === 'copperVoids');
  const built = cv && cv.v ? (Number(cv.v.built) || 0) : 0;

  const dl = ent.find((e) => e && e.s === 'drcLeaves');
  const byType = (dl && dl.v && dl.v.byType) || {};
  let leaves = 0;
  for (const k of Object.keys(byType)) leaves += Number(byType[k]) || 0;

  // 「禁区被穿过」：DRC 报了 Prohibited Region to Track
  let pierced = 0;
  for (const [k, v] of Object.entries(byType)) {
    if (/Prohibited Region/i.test(k)) pierced += Number(v) || 0;
  }

  rows.push({ dir: d, name, built, leaves, pierced, byType });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 drcLeaves/copperVoids 遥测 —— 这不可能，不能当成通过');
  process.exit(2);
}

console.log('`_copperVoids` 有效性闸门：禁布区建成了，布线器尊重它吗？');
console.log('='.repeat(82));
console.log(`  分母：out/ 里带 copperVoids 遥测的产物 = ${rows.length}`);
console.log('  受 cleanup.ps1 影响；扫描时刻 2026-12-08（Asia/Shanghai）');
console.log('');

const withVoids = rows.filter((r) => r.built > 0);
const noVoids = rows.filter((r) => r.built === 0);
const piercedRows = withVoids.filter((r) => r.pierced > 0);

console.log(`  有禁布区的产物（built > 0）：${withVoids.length} / ${rows.length}`);
console.log(`  无禁布区的产物：            ${noVoids.length} / ${rows.length}`);
console.log(`  ★ 禁区被走线穿过的产物：     ${piercedRows.length} / ${withVoids.length}`
  + `（占「有禁区」样本的 ${withVoids.length ? (piercedRows.length * 100 / withVoids.length).toFixed(1) : 'n/a'}%）`);
console.log('');

if (piercedRows.length) {
  console.log(`  ${C.yellow}「建了却被穿过」的样本${C.reset}（built>0 且 DRC 报 Prohibited Region）：`);
  for (const r of piercedRows.slice(0, 8)) {
    const other = Object.entries(r.byType)
      .filter(([k]) => !/Prohibited/.test(k))
      .map(([k, v]) => `${k.split('|').pop().trim()}×${v}`).join(', ');
    console.log(`    ${r.dir.slice(0, 50).padEnd(52)} built=${r.built} 被穿=${r.pierced} 叶子=${r.leaves}`);
    if (other) console.log(`      ${C.dim}另有: ${other}${C.reset}`);
  }
  console.log('');
}

// ① 方向性读数：有禁区 vs 无禁区的平均叶子数
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const avgWith = avg(withVoids.map((r) => r.leaves));
const avgNo = avg(noVoids.map((r) => r.leaves));
console.log(`  平均叶子数：有禁区 ${avgWith === null ? 'n/a' : avgWith.toFixed(1)}（n=${withVoids.length}）`
  + ` / 无禁区 ${avgNo === null ? 'n/a' : avgNo.toFixed(1)}（n=${noVoids.length}）`);
console.log(`  ${C.dim}注意：这是跨设计的粗读数，不能当因果 —— 不同板难度不同。`
  + `真正的证据是上面的「被穿过」样本。${C.reset}`);
console.log('');

// ② 基线处理
const undeclared = piercedRows.filter((r) => !KNOWN_PIERCED[r.name]);
const declaredNow = piercedRows.filter((r) => KNOWN_PIERCED[r.name]);
const stale = Object.keys(KNOWN_PIERCED).filter((n) => !piercedRows.some((r) => r.name === n));

if (declaredNow.length) {
  console.log(`  ${C.yellow}豁免${C.reset} ${declaredNow.length} 份已声明：`);
  const seen = new Set();
  for (const r of declaredNow) {
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    console.log(`    ${r.name}`);
    console.log(`      ${C.dim}${KNOWN_PIERCED[r.name]}${C.reset}`);
  }
  console.log('');
}
if (stale.length) {
  console.log(`⚠ 基线里 ${stale.length} 个设计已不再出现「被穿过」样本，请从 KNOWN_PIERCED 删掉：`);
  for (const n of stale) console.log(`    ${n}`);
  console.log('  （基线是已知缺口的记账，不是免罪符；它必须随修复一起缩小）');
  console.log('');
}

check('① 「建了却被穿过」的样本全部已声明', undeclared.length === 0,
  undeclared.length === 0
    ? `${declaredNow.length} 份已声明`
    : `${undeclared.length} 份未声明：${undeclared.slice(0, 3).map((r) => r.dir).join(', ')}`);

// ② 若某个设计的禁区从未被穿过，说明这条机制可能在它身上有效 —— 报出来供参考
const effective = withVoids.filter((r) => r.pierced === 0 && r.leaves === 0);
check('② 统计已呈现（本闸门的价值是让「built>0 ≠ 生效」可见，不是判有效性）',
  withVoids.length >= 0,
  `有禁区且 0 叶子 0 被穿：${effective.length} 份`);

console.log('');
console.log('  本闸门要盯的：`built > 0` 只证明**对象被创建**，不证明**行为发生**。');
console.log(`  实测：${withVoids.length} 份有禁区，其中 ${piercedRows.length} 份被穿过`
  + `（${withVoids.length ? (piercedRows.length * 100 / withVoids.length).toFixed(1) : 'n/a'}%）。`);
console.log('  所以这条机制**多数情况下有效**，但不是保证 —— 必须逐例看有没有被穿。');
console.log('  esp32-usbc 那 4 条窄槽禁区属于被穿的那一侧（叶子 4→7、多出 2 条 SMD Pad to Track），');
console.log('  `_copperVoids` 已据此回退（详见 docs/ENCLOSURE.md §9.9）。');
console.log('  精确表述是「在这个几何上没绕开」，**不是**「布线器不尊重 _copperVoids」。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`COPPERVOIDS-EFFECTIVENESS=PASS  ${rows.length} 份产物：`
  + `${withVoids.length} 份有禁区、${piercedRows.length} 份禁区被穿过（全部已声明）`);
process.exit(0);
