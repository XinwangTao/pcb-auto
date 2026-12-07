#!/usr/bin/env node
/**
 * 槽禁布区遥测闸门 —— 把「流水线自己记录了失败，但没人读」这件事变成会红的检查。
 *
 * ── 这个闸门要抓的确切缺陷 ─────────────────────────────────────────
 * `scripts/pipeline3.js` 的 7.4 节写着「把板上的槽（Slot）罩成禁布区，让布线器
 * 一开始就绕开」，并且**明确承诺**：「必须记 found/created/failed/areas，
 * 不许写一句『已加禁布区』就算完」。
 *
 * 它确实记了。实测（2026-12-07T22:16+08:00，分母 = out/ 下 239 个带 _log.json 的
 * 产物目录；该集合会随 out/ 清理与在飞构建而变）：
 *
 *   板上有 SLOT 孔（holeTypes.SLOT > 0）    : 101 / 239
 *   禁布区创建数 created > 0                : **0 / 239**
 *   有槽孔 且 created===0                   : 101 / 239
 *   有槽孔 且 created===0 且 DRC 报了槽违规  : 34 / 239（涉及 10 个设计）
 *
 * —— 那段代码在**整个语料上一次都没成功创建过禁布区**。
 *
 * ── 根因（读源码确认，不是猜）──────────────────────────────────────
 * 7.4 只找 **MULTI 层填充**：`eda.pcb_PrimitiveFill.getAllPrimitiveId(12)`。
 * 而这些板的槽是**焊盘级 SLOT 孔**（holeTypes.SLOT=4，USB-C 的两对槽形脚），
 * 不是填充。于是 `found: 0` —— 对「填充」是对的，对「板上的槽」是错的。
 * 禁布区因此从未罩住真正的槽位置，布线器把 GND 走线画到槽旁，DRC 报
 * `Clearance Error | Slot Region to Track`（实测最小间距 0.46/0.51mm）。
 *
 * ── 为什么需要闸门而不是只在文档里写一句 ───────────────────────────
 * `censusEmpty: true`（普查 6 个层计数全 0）被如实记录，然后**继续交付**。
 * 239/239 产物都带着这条「我没找到槽」的记录。一个被记录、又被无视的失败，
 * 效果和没记录一样 —— 这正是 AGENTS.md 那句「一个在读不到输入时保持沉默的
 * 检查，不是检查」。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 * 对每个「板上有 SLOT 孔」的产物：
 *   · slotKeepout.created > 0                → 通过（禁布区真的建了）
 *   · 该设计在基线里声明过                    → 豁免（打印原因 + 追踪位置）
 *   · 否则                                   → **退 1**
 *
 * 基线按**设计名**记，不按产物目录名 —— out/ 会被 run-overnight 清理，
 * 按目录名记的基线会天天变脏。同一个设计重复构建仍然命中，是正确的
 * （缺陷没修，就不该假装好）。
 *
 * 另外单独报一个全局读数：`created > 0` 的产物占比。它现在是 0——
 * 这条读数若长期为 0，说明整条 keepout 路径是死的，而不是「个别板运气不好」。
 *
 * 用法: node test/slot-keepout-telemetry.mjs [--baseline <path>]
 * 退出码: 0 全部通过或已声明 / 1 有未声明的设计 / 2 环境问题（读不到 out/）
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用，见 test/gates-degrade-safely.mjs。默认行为不变。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(join(HERE, '..'));
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}
const OUT = join(ROOT, 'out');

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

// ── 基线 ─────────────────────────────────────────────────────────────
const bArg = process.argv.includes('--baseline')
  ? process.argv[process.argv.indexOf('--baseline') + 1] : null;
const baselinePath = bArg ? resolve(ROOT, bArg)
  : join(ROOT, 'docs', 'SLOT-KEEPOUT-BASELINE.json');

const declared = new Map();
let baselineWhy = '';
if (existsSync(baselinePath)) {
  try {
    const j = JSON.parse(readFileSync(baselinePath, 'utf8'));
    if (!j || !Array.isArray(j.knownBroken)) throw new Error('缺 knownBroken 数组');
    for (const e of j.knownBroken) declared.set(String(e.design), e);
  } catch (e) {
    baselineWhy = '基线读不了（' + String((e && e.message) || e).slice(0, 100) + '）';
  }
} else if (bArg) {
  console.error('✗ 指定的基线文件不存在: ' + baselinePath);
  process.exit(2);
}

// ── 扫描 ─────────────────────────────────────────────────────────────
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const runs = [];
for (const d of dirs) {
  let log;
  try { log = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'slotKeepout');
  if (!ev) continue;                     // 没有遥测的产物不计入（老格式）

  const v = ev.v || {};
  const slotHoles = (v.holeTypes && Number(v.holeTypes.SLOT)) || 0;

  // 设计名优先取 _design.snapshot.json 的 name；取不到用目录名并标记
  let design = d;
  let designFrom = 'dir';
  try {
    const snap = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    if (snap && snap.name) { design = snap.name; designFrom = 'snapshot'; }
  } catch { /* 用目录名 */ }

  runs.push({
    dir: d,
    design,
    designFrom,
    slotHoles,
    found: v.found || 0,
    created: v.created || 0,
    censusEmpty: v.censusEmpty === true,
    slotDrcHits: (JSON.stringify(L).match(/Slot Region to Track/g) || []).length,
  });
}

if (!runs.length) {
  // 空集**不是**通过：仓库里明明有大量产物。这是扫描坏了。
  console.error('✗ out/ 下没有任何产物带 slotKeepout 遥测（扫描到 ' + dirs.length + ' 个目录）');
  console.error('  这不可能 —— 说明遥测字段名变了或 _log.json 结构变了。不能当成通过。');
  process.exit(2);
}

const withSlots = runs.filter((r) => r.slotHoles > 0);
const createdOk = runs.filter((r) => r.created > 0);

console.log('槽禁布区遥测闸门');
console.log('='.repeat(74));
console.log(`  分母：out/ 下带 slotKeepout 遥测的产物 ${runs.length} 个`
  + '（会随 out/ 清理与在飞构建而变）');
console.log('');
console.log(`  板上有 SLOT 孔                : ${withSlots.length} / ${runs.length}`);
console.log(`  禁布区 created > 0（真的建了）: ${createdOk.length} / ${runs.length}`
  + (createdOk.length === 0
    ? C.red + '   ← 整条 keepout 路径是死的' + C.reset
    : ''));
console.log('');

// ── 按设计汇总 ───────────────────────────────────────────────────────
const byDesign = new Map();
for (const r of withSlots) {
  if (r.created > 0) continue;                 // 已修
  if (!byDesign.has(r.design)) byDesign.set(r.design, []);
  byDesign.get(r.design).push(r);
}

const unDeclared = [];
const stale = [];
for (const [design, list] of [...byDesign.entries()].sort()) {
  const n = list.length;
  const withDrc = list.filter((r) => r.slotDrcHits > 0).length;
  const tail = `${n} 个产物，其中 ${withDrc} 个 DRC 已报槽违规`;
  if (declared.has(design)) {
    const e = declared.get(design);
    console.log(`  ${C.yellow}豁免${C.reset} ${design.padEnd(34)} ${tail}`);
    console.log(`       ${C.dim}原因: ${e.why || '(未写原因)'}${e.trackedIn ? '  追踪: ' + e.trackedIn : ''}${C.reset}`);
  } else {
    console.log(`  ${C.red}FAIL${C.reset} ${design.padEnd(34)} ${tail}`);
    unDeclared.push({ design, n, withDrc, dirs: list.map((r) => r.dir) });
  }
}

// 基线里声明过、但其实已经有 created>0 的设计 → 提示缩小
for (const design of declared.keys()) {
  const hit = withSlots.find((r) => r.design === design && r.created > 0);
  if (hit) stale.push(design);
}
if (stale.length) {
  console.log('');
  console.log(`⚠ 基线里 ${stale.length} 个设计其实已经有禁布区，请从基线删掉：${stale.join(', ')}`);
}

console.log('');
const exempt = byDesign.size - unDeclared.length;
console.log(`有槽孔的 ${withSlots.length} 个产物涉及 ${new Set(withSlots.map((r) => r.design)).size} 个设计`
  + ` → 已修 ${new Set(withSlots.filter((r) => r.created > 0).map((r) => r.design)).size}`
  + ` / 豁免 ${exempt} / 未声明 ${unDeclared.length}`);

if (baselineWhy) console.error(`⚠ ${baselineWhy} —— 按「没有基线」处理，全部算红`);

if (unDeclared.length) {
  console.error('');
  console.error(`\n✗ ${unDeclared.length} 个设计「板上有槽孔但一个禁布区都没建」，且未在基线里声明`);
  console.error('  根因：7.4 只查 MULTI 层填充（PrimitiveFill layer 12），而这些槽是焊盘级 SLOT 孔。');
  console.error('  后果：布线器不知道槽在哪，走线画到槽旁 → Clearance Error | Slot Region to Track。');
  console.error('  处置二选一：');
  console.error('    ① 修 pipeline3.js 的 7.4（把焊盘级 SLOT 也纳入禁布区）');
  console.error('    ② 在 docs/SLOT-KEEPOUT-BASELINE.json 里声明并写清原因与追踪位置');
  for (const u of unDeclared) {
    console.error(`    ${u.design.padEnd(34)} ${u.n} 个产物（${u.withDrc} 个已出现槽违规）`);
  }
  process.exit(1);
}

console.log('\nSLOT-KEEPOUT=PASS  有槽孔的产物全部建了禁布区，或在基线里声明');
process.exit(0);
