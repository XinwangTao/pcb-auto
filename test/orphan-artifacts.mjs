#!/usr/bin/env node
/**
 * 孤儿产物闸门 —— 设计文件已不存在的产物，不许被算进「失败」的分母。
 *
 * ── 为什么要这条（本轮实测）────────────────────────────────────────
 *
 * 2026-12-07T19:16:39Z 扫描：
 *
 *      designs/ 里的设计名：56
 *      out/ 里有设计名的产物：288
 *        有对应设计文件：261
 *        **孤儿（设计文件不存在）：27**（涉及 18 个已不存在的设计名）
 *
 * 实测例子：`AI_闭环步进驱动板_50pafnc` / `_55p9fk4` 各有一个产物被
 * `antennaKeepout` 判为「天线埋入 783 / 1144 mil」，而 `designs/` 里
 * **根本没有这两个设计** —— 它们永远无法修复，也永远无法重建。
 *
 * 后果：任何「N 个产物里 M 个通过」的读数，如果分母含孤儿，
 * 那个百分比就**永远有一个够不到的天花板**，而读的人不知道。
 *
 * 这与本仓库反复记的错误同源：`dirs: 0` 不是「全部通过」、
 * 旧账不是现值。**分母里混进不可修的东西，通过率就失去意义。**
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *   ① 孤儿产物必须在 `docs/ORPHAN-ARTIFACTS.json` 里登记（声明式基线）
 *      - 未登记的孤儿 → exit 1（新出现的孤儿说明设计文件被误删/改名）
 *      - 登记了但已不是孤儿 → 提示缩小基线
 *   ② 输出必须给出「可重建产物」和「孤儿产物」两个明确分母
 *
 * 退出码: 0 通过 / 1 有未登记孤儿 / 2 环境问题
 *
 * 用法: node test/orphan-artifacts.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_ORPHAN_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const DESIGNS = join(ROOT, 'designs');
const BASELINE = join(ROOT, 'docs', 'ORPHAN-ARTIFACTS.json');

if (!existsSync(OUT) || !existsSync(DESIGNS)) {
  console.error('环境问题：缺 out/ 或 designs/ —— 没测成，不是通过');
  process.exit(2);
}

function loadBaseline() {
  if (!existsSync(BASELINE)) {
    console.error(`环境问题：缺 ${BASELINE} —— 读不到基线 ⇒ 没测成，不是通过`);
    process.exit(2);
  }
  try {
    const j = JSON.parse(readFileSync(BASELINE, 'utf8'));
    return (j && j.orphans) || {};
  } catch (e) {
    console.error(`环境问题：基线读不动（${String(e && e.message).split('\n')[0]}）`);
    process.exit(2);
  }
}

// ── 设计名集合 ─────────────────────────────────────────────────────
const designNames = new Set();
const designFiles = readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'));
for (const f of designFiles) {
  try {
    const j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8'));
    if (j.name) designNames.add(j.name);
  } catch { /* 坏 JSON 不算设计名 */ }
}
if (!designNames.size) {
  console.error('环境问题：designs/ 里一个设计名都读不到 —— 没测成，不是通过');
  process.exit(2);
}

// ── 产物扫描 ───────────────────────────────────────────────────────
const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    name = s.name || null;
  } catch { /* 无快照 */ }
  if (!name) { const m = d.match(/^(.+)-\d{8}-\d{6}$/); if (m) name = m[1]; }
  if (!name) continue;

  // 天线遥测（用于说明孤儿里有没有已知缺陷）
  let overhang = null;
  try {
    const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    const ak = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
    if (ak && ak.v && Number.isFinite(ak.v.overhangMil)) overhang = ak.v.overhangMil;
  } catch { /* 无遥测 */ }

  rows.push({ dir: d, name, overhang, orphan: !designNames.has(name) });
}

const orphans = rows.filter((r) => r.orphan);
const alive = rows.filter((r) => !r.orphan);

console.log('孤儿产物闸门 —— 设计文件已不存在的产物，不许算进「失败」的分母');
console.log('='.repeat(84));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  designs/ 里的设计名：${designNames.size}`);
console.log(`  out/ 里有设计名的产物：${rows.length}`);
console.log(`    可重建（有设计文件）：  ${alive.length}`);
console.log(`    孤儿（设计文件不存在）：${orphans.length}`);
console.log('');

const byName = new Map();
for (const r of orphans) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}

console.log(`  孤儿产物涉及 ${byName.size} 个已不存在的设计名：`);
console.log('  ' + '设计名'.padEnd(36) + '产物数'.padEnd(8) + '埋入'.padEnd(7) + '基线');
console.log('  ' + '-'.repeat(72));
for (const [n, arr] of [...byName.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const buried = arr.filter((r) => r.overhang !== null && r.overhang <= 0).length;
  // 基线还没加载 —— 先如实标「待校验」，打印完再对账。
  // 这样缺基线时也能看到完整清单（生成基线正需要它）。
  console.log('  ' + n.slice(0, 34).padEnd(36)
    + String(arr.length).padEnd(8) + String(buried).padEnd(7) + '待校验');
}
console.log('');

// 现在才加载基线：清单已经打印出来了，缺基线也能被看到。
const baseline = loadBaseline();

// ── 判据 ───────────────────────────────────────────────────────────
const undeclared = [...byName.keys()].filter((n) => !baseline[n]);
const stale = Object.keys(baseline).filter((n) => !byName.has(n));
let fails = 0;

if (!orphans.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ① out/ 里没有孤儿产物 —— 本闸门什么都没核到`);
} else if (undeclared.length) {
  console.log(`  ${C.red}FAIL${C.reset} ① 每个孤儿产物都必须在 docs/ORPHAN-ARTIFACTS.json 登记`
    + `  — ${undeclared.length} 个未登记：${undeclared.join(', ')}`);
  fails++;
} else {
  console.log(`  ${C.green}ok${C.reset}   ① 每个孤儿产物都已登记  ${byName.size} 个设计名 / ${orphans.length} 个产物`);
}

if (stale.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ② 基线里 ${stale.length} 项已不再是孤儿 —— 请缩小：${stale.join(', ')}`);
} else if (orphans.length) {
  console.log(`  ${C.green}ok${C.reset}   ② 基线无过期项`);
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    孤儿产物的失败**永远无法修复**，因为设计文件已经不存在。');
console.log('    任何「N 个产物里 M 个通过」的读数，如果分母含孤儿，');
console.log('    那个百分比就永远有一个够不到的天花板 —— 而读的人不知道。');
console.log('    这条闸门不阻止孤儿存在（它们只是旧账），但要求它们**被点名**。');
console.log('');
console.log(`  可重建产物的通过率**必须**用分母 ${alive.length}（不是 ${rows.length}）。`);
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`ORPHAN=PASS  可重建 ${alive.length} / 孤儿 ${orphans.length}`
  + `（涉及 ${byName.size} 个设计名，全部已登记）`);
process.exit(0);
