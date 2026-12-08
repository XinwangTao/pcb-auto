#!/usr/bin/env node
/**
 * 叶子类型回归闸门 —— 按「产物 mtime 是否晚于 pipeline3.js」分新旧，只对新语料判。
 *
 * ── 为什么需要它 ─────────────────────────────────────────────────
 *
 * 目标里点名了一条「已知待修」：`Clearance Error | Slot Region to Track`（leaf 2/4），
 * 称它是「能不能下单的头号阻断」。这条**有没有被修掉**，此前没有闸门能回答。
 *
 * 单次构建只告诉你「这一块板还有几条叶子」，
 * 不能回答「**这个叶子类型在当前代码下还产生吗**」。
 *
 * ── 实测（2026-12-08T08:3x，分母 79 个带 drcLeaves 遥测的产物）──
 *
 * 新语料 = mtime 晚于 `pipeline3.js`。实测只有 **1 个**：`Mic_V3-073410`。
 *
 * ```
 * 叶子类型                                        总     新    历史
 * Connection Error | SMD Pad                    2365     0    2365   63.0%
 * Connection Error | TH Pad                      485     0     485   12.9%
 * Clearance Error | Track to Track               273     0     273    7.3%
 * Clearance Error | SMD Pad to Track             245     6     239    6.5%
 * Clearance Error | Slot Region to Track         154     0     154    4.1%
 * …（其余 16 类合计 231）
 * ```
 *
 * ⇒ **`Slot Region to Track` 在新语料里 0 条**，历史 154 条。
 * ⇒ 但**新语料分母只有 1 个产物**，这个证据很弱，闸门必须如实报出。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 能读到 `drcLeaves` 遥测（不是空集合）
 *   ② 报出全库叶子类型分布，且**按 总/新/历史 三列分开**
 *   ③ **新语料分母不足时明确标记证据强度**：
 *      - 新语料产物数 < 3 ⇒ 标记「证据弱」，不许把它读成「已修复」
 *      - 但也不判红（分母小不是失败，是没测够）
 *   ④ 指定 `--type <子串>` 时，报该类型在新/旧语料里的条数
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反（`--type` 指定类型且新语料里 >0）/ 2 环境问题或没有样本
 *
 * 用法: node test/leaf-type-regression.mjs [--type "Slot Region"]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_LTR_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');

// 新语料产物数低于这个值 ⇒ 证据弱，不许读成「已修复」
const MIN_NEW_DIRS = 3;

// 声明式基线：哪些类型必须为 0、哪些已知未修。
// 没有它，本闸门只打印数字不设判据 —— 那是没有闸门。
const BASELINE = join(ROOT, 'docs', 'LEAF-TYPES-BASELINE.json');

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}
let FIX_MS = null;
try { FIX_MS = statSync(PIPE).mtimeMs; } catch { /* 取不到就全部按历史 */ }

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

console.log('叶子类型回归闸门 —— 按产物 mtime 分新旧，只对新语料判');
console.log('='.repeat(90));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  分界：pipeline3.js mtime = ${FIX_MS ? new Date(FIX_MS).toISOString() : '取不到（全部按历史）'}`);
console.log('');

// ── 收集 ────────────────────────────────────────────────────────────
const typeTotal = new Map();
const typeNew = new Map();
const typeOld = new Map();
let dirs = 0;
let dirsNew = 0;
let dirsOld = 0;
const newDirs = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  let st;
  try { st = statSync(full); if (!st.isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
  if (!dl || !dl.v) continue;
  const byType = dl.v.byType || dl.v;
  if (typeof byType !== 'object' || !Object.keys(byType).length) continue;

  const isNew = FIX_MS !== null && st.mtimeMs >= FIX_MS;
  dirs++;
  if (isNew) { dirsNew++; newDirs.push(d); } else dirsOld++;

  for (const [k, v] of Object.entries(byType)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) continue;
    typeTotal.set(k, (typeTotal.get(k) || 0) + n);
    if (isNew) typeNew.set(k, (typeNew.get(k) || 0) + n);
    else typeOld.set(k, (typeOld.get(k) || 0) + n);
  }
}

// ── ① 有样本 ───────────────────────────────────────────────────────
check('① 能读到 drcLeaves 遥测（不是空集合）',
  dirs > 0,
  dirs > 0 ? `分母 = ${dirs} 个产物（新语料 ${dirsNew} / 历史 ${dirsOld}）` : '0 个产物带该遥测');

if (!dirs) {
  console.error('✗ 0 个产物带 drcLeaves —— 没测成，不是通过');
  process.exit(2);
}

// ── ② 三列分布 ─────────────────────────────────────────────────────
const tot = [...typeTotal.values()].reduce((a, b) => a + b, 0);
console.log('');
console.log(`  ② 叶子类型分布（分母 = ${tot} 条叶子 / ${dirs} 个产物）`);
console.log(`  ${'类型'.padEnd(46)} ${'总'.padStart(6)} ${'新'.padStart(5)} ${'历史'.padStart(6)}  占比`);
for (const [k, v] of [...typeTotal.entries()].sort((a, b) => b[1] - a[1])) {
  const nNew = typeNew.get(k) || 0;
  const nOld = typeOld.get(k) || 0;
  console.log(`  ${String(k).padEnd(46)} ${String(v).padStart(6)} ${String(nNew).padStart(5)}`
    + ` ${String(nOld).padStart(6)}  ${((100 * v) / tot).toFixed(1)}%`);
}

// ── ③ 证据强度 ─────────────────────────────────────────────────────
console.log('');
if (dirsNew < MIN_NEW_DIRS) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③ **证据弱**：新语料只有 ${dirsNew} 个产物`
    + `（< ${MIN_NEW_DIRS}）—— 「某类型已消失」的结论**不成立**`);
  console.log(`       新语料: ${newDirs.join(', ') || '（无）'}`);
  console.log(`       ${C.dim}分母小不是失败，是没测够。不许把它读成「已修复」。${C.reset}`);
} else {
  console.log(`  ${C.green}ok${C.reset}   ③ 新语料分母 ${dirsNew} >= ${MIN_NEW_DIRS}，结论可用`);
}

// ── ④ --type 指定类型 ──────────────────────────────────────────────
const argi = process.argv.indexOf('--type');
let target = null;
if (argi >= 0 && process.argv[argi + 1]) target = process.argv[argi + 1];
if (target) {
  const total = [...typeTotal.entries()].filter(([k]) => k.includes(target))
    .reduce((a, [, v]) => a + v, 0);
  const nNew = [...typeNew.entries()].filter(([k]) => k.includes(target))
    .reduce((a, [, v]) => a + v, 0);
  const nOld = [...typeOld.entries()].filter(([k]) => k.includes(target))
    .reduce((a, [, v]) => a + v, 0);
  console.log('');
  console.log(`  ④ 类型「${target}」：总 ${total} 条（新 ${nNew} / 历史 ${nOld}）`);
  check(`④ 指定类型「${target}」在新语料里必须为 0`,
    nNew === 0,
    nNew === 0
      ? (dirsNew < MIN_NEW_DIRS
        ? `新语料 0 条，但分母只有 ${dirsNew} 个产物 —— **证据弱，不等于已修复**`
        : `新语料 ${dirsNew} 个产物里 0 条`)
      : `新语料里仍有 ${nNew} 条 —— 未修`);
}

// ── ⑤ 声明式基线：mustBeZero / knownOpen ────────────────────────────
console.log('');
if (!existsSync(BASELINE)) {
  console.error('环境问题：缺 docs/LEAF-TYPES-BASELINE.json —— 没有基线就没法判定，不是通过');
  process.exit(2);
}
let BL;
try {
  BL = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch (e) {
  console.error('环境问题：基线解析失败: ' + e.message);
  process.exit(2);
}
const mustZero = Array.isArray(BL.mustBeZero) ? BL.mustBeZero : [];
const knownOpen = Array.isArray(BL.knownOpen) ? BL.knownOpen : [];

// 守卫①：mustBeZero 不许为空
check('⑤a 基线里 mustBeZero 不许为空（否则本闸门是空集 + 通过）',
  mustZero.length > 0,
  `${mustZero.length} 个类型必须在当前代码下为 0`);

// 守卫②：knownOpen 每一项必须带 why 与 trackedIn（不许当万能挡箭牌）
const badEntries = knownOpen.filter((x) => !x || !x.type || !x.why || !x.trackedIn);
check('⑤b knownOpen 的每一项都必须带 why 与 trackedIn（承认未修，但要记账）',
  badEntries.length === 0,
  badEntries.length === 0
    ? `${knownOpen.length} 个已知未修类型全部有出处`
    : `${badEntries.length} 项缺 why/trackedIn`);

// 先打印清单，再验证（读的人必须先看见「哪些是已知未修」）
console.log('');
console.log(`  ⑤ 基线清单（docs/LEAF-TYPES-BASELINE.json，${BL._asOf || '无 as-of'}）`);
console.log(`     必须在当前代码下为 0（${mustZero.length} 个）:`);
for (const x of mustZero) console.log(`       - ${x.type}`);
console.log(`     已知未修（${knownOpen.length} 个）:`);
const newTypeSet = typeNew;
for (const x of knownOpen) {
  const n = newTypeSet.get(x.type) || 0;
  const tag = n > 0 ? `${C.red}新语料 ${n} 条${C.reset}` : `${C.green}新语料 0 条${C.reset}`;
  console.log(`       - ${x.type}  ${tag}`);
  console.log(`         why: ${String(x.why).slice(0, 100)}`);
  console.log(`         出处: ${x.trackedIn}`);
}

// 守卫③：mustBeZero 里任一类型在新语料出现 ⇒ 红
const violated = mustZero.filter((x) => (typeNew.get(x.type) || 0) > 0);
check('⑤c mustBeZero 里的类型在当前代码下必须为 0',
  violated.length === 0,
  violated.length === 0
    ? `${mustZero.length} 个全部为 0`
    : `${violated.length} 个仍有叶子：${violated.map((x) => `${x.type}=${typeNew.get(x.type)}`).join(', ')}`);

// 守卫④：新语料里出现的所有类型必须被两类之一覆盖
const declared = new Set([...mustZero.map((x) => x.type), ...knownOpen.map((x) => x.type)]);
const undeclared = [...typeNew.keys()].filter((k) => (typeNew.get(k) || 0) > 0 && !declared.has(k));
check('⑤d 新语料里出现的所有类型必须已被基线分类（不许「没列进去就当没看见」）',
  undeclared.length === 0,
  undeclared.length === 0
    ? `${typeNew.size} 个新语料类型全部已分类`
    : `未分类 ${undeclared.length} 个：${undeclared.join(', ')}`);

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    单次构建只告诉你「这块板还有几条叶子」，不能回答');
console.log('    「**这个叶子类型在当前代码下还产生吗**」。');
console.log('    而没有新旧分界，历史产物会永远冒充当前状态。');
console.log('    没有声明式基线，本闸门只打印数字不设判据 —— 那等于没有闸门。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
const topType = [...typeTotal.entries()].sort((a, b) => b[1] - a[1])[0];
const knownOpenHot = knownOpen.filter((x) => (typeNew.get(x.type) || 0) > 0);
console.log(`LEAF-TYPE-REGRESSION=PASS  ${dirs} 个产物 / ${tot} 条叶子；`
  + `mustBeZero ${mustZero.length} 个全为 0；`
  + `已知未修 ${knownOpenHot.length} 个仍在复现（${knownOpenHot.map((x) => x.type.replace(/^Clearance Error \| /, '')).join(', ') || '无'}）；`
  + `新语料 ${dirsNew} 个产物`
  + (dirsNew < MIN_NEW_DIRS ? `（**证据弱，无法断言已修复**）` : '')
  + `；最大类 ${topType[0]} ${topType[1]} = ${((100 * topType[1]) / tot).toFixed(1)}%`);
process.exit(0);
