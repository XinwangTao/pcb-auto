#!/usr/bin/env node
/**
 * 绝对坐标 × 板尺寸 一致性闸门 —— expand 阶梯会静默毁掉所有绝对坐标。
 *
 * ── 为什么需要（本轮实测发现，是一个系统性缺陷）─────────────────────
 *
 * 有 8 个设计在 JSON 里声明了**绝对 PCB 坐标**：
 *   · `_placement[des] = {x, y, rot}`  —— 器件摆在哪
 *   · `_antennaKeepout = {x0,y0,x1,y1}` —— 天线净空区在哪
 *   · `_copperVoids[..] = {x0,y0,x1,y1}` —— 禁布盒在哪
 *
 * 而流水线的重试阶梯 `smart-fit → expand-1.25x → retry → retry2` 会**改变板尺寸**。
 * 一旦走了 `expand-1.25x`，上面这些绝对坐标就**全部指错位置**。
 *
 * 实测（2026-12-08T02:45+08:00）：
 *
 * | 设计 | 声明板尺寸 | 产物板尺寸 | 结果 |
 * |---|---|---|---|
 * | `esp32-usbc` | 1750×1375 | **1750×1375** | 一致 ⇒ 通过 |
 * | `esp32-usbc-esd` | 1750×1375 | **2188×1375** | rx=1.2503 ⇒ 坐标失效 ⇒ 报错 |
 *
 * 报错原文：`antennaKeepout: 天线未悬出板边 overhang=-608mil（板边 -1380 / 器件 -771.6）`
 *
 * 更糟的是它**可能不报错**：`explicitPlacement` 会报
 * `requested:15 moved:15 maxErrMil:0` —— 摆放"全部成功"，
 * 因为它是按原坐标摆的；但板变宽了 438 mil，所有器件的相对位置都变了。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *   ① 每个声明了绝对坐标机制的设计，都必须有产物可核（无产物 → exit 2）
 *   ② 产物板尺寸必须 = 设计声明板尺寸
 *   ③ 不相符的必须在声明式基线里登记（`docs/ABS-COORD-BASELINE.json`）
 *      - 已登记的 → ⚠ 打出来，不计失败
 *      - 未登记的 → exit 1（新出现的坐标失效）
 *      - 登记了但现已相符 → 提示缩小基线
 *
 * 退出码: 0 通过 / 1 发现未登记的坐标失效 / 2 环境问题或没有样本
 *
 * 用法: node test/absolute-coord-board-size.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_ABS_ROOT || join(HERE, '..'));
const DESIGNS = join(ROOT, 'designs');
const OUT = join(ROOT, 'out');
const BASELINE = join(ROOT, 'docs', 'ABS-COORD-BASELINE.json');

/** 声明式基线：{ "<设计名>": { "why": "...", "trackedIn": "..." } } */
function loadBaseline() {
  if (!existsSync(BASELINE)) return {};
  try {
    const j = JSON.parse(readFileSync(BASELINE, 'utf8'));
    return (j && j.known) || {};
  } catch (e) {
    console.error(`环境问题：基线文件读不动（${String(e && e.message).split('\n')[0]}）`);
    console.error('  读不到基线 ⇒ 没测成，不是通过');
    process.exit(2);
  }
}

if (!existsSync(DESIGNS) || !existsSync(OUT)) {
  console.error('环境问题：缺 designs/ 或 out/ —— 没测成，不是通过');
  process.exit(2);
}

// ── ① 找出声明了绝对坐标机制的设计 ────────────────────────────────
const withAbs = [];
const designFiles = readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'));
for (const f of designFiles) {
  let j;
  try { j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8')); } catch { continue; }
  const mech = [];
  if (j._placement && Object.keys(j._placement).length) mech.push('_placement');
  if (j._antennaKeepout) mech.push('_antennaKeepout');
  if ((j._copperVoids || []).length) mech.push('_copperVoids');
  if (!mech.length) continue;
  if (!Number.isFinite(j.boardWidthMil) || !Number.isFinite(j.boardHeightMil)) {
    console.log(`  ${C.yellow}⚠${C.reset} ${j.name || f} 声明了绝对坐标但没声明板尺寸 —— 无法核对`);
    continue;
  }
  withAbs.push({ file: f, name: j.name || f.replace(/\.json$/, ''), w: j.boardWidthMil, h: j.boardHeightMil, mech });
}

console.log('绝对坐标 × 板尺寸 一致性闸门');
console.log('='.repeat(84));
console.log(`  分母：designs/ 里声明了 _placement / _antennaKeepout / _copperVoids 的设计`
  + ` = ${withAbs.length} / ${designFiles.length}`);
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

if (!withAbs.length) {
  console.error('✗ 0 个设计声明绝对坐标 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── ② 产物索引：设计名 → 最新「带 _run.json 板尺寸」的目录 ─────────
const latest = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null, w = null, h = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    name = s.name || null;
  } catch { /* 无快照 */ }
  if (!name) { const m = d.match(/^(.+)-\d{8}-\d{6}$/); if (m) name = m[1]; }
  if (!name) continue;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    if (Number.isFinite(r.boardWidthMil)) w = r.boardWidthMil;
    if (Number.isFinite(r.boardHeightMil)) h = r.boardHeightMil;
  } catch { /* 无 _run.json = 没有可判定的板尺寸，不算候选 */ }
  if (w === null || h === null) continue;
  const prev = latest.get(name);
  if (!prev || d > prev.d) latest.set(name, { d, w, h });
}

const baseline = loadBaseline();
const rows = [];
let noArtifact = 0;
for (const a of withAbs) {
  const art = latest.get(a.name);
  if (!art) { noArtifact++; rows.push({ ...a, art: null }); continue; }
  const same = art.w === a.w && art.h === a.h;
  rows.push({ ...a, art: art.d, aw: art.w, ah: art.h, same });
}

const measured = rows.filter((r) => r.art);
console.log(`  有产物（带板尺寸）可核：${measured.length} / ${withAbs.length}`);
console.log('');
console.log('  ' + '设计'.padEnd(28) + '声明'.padEnd(13) + '产物'.padEnd(13) + '判定');
console.log('  ' + '-'.repeat(80));
for (const r of rows) {
  if (!r.art) {
    console.log('  ' + String(r.name).slice(0, 26).padEnd(28) + `${r.w}×${r.h}`.padEnd(13)
      + '—'.padEnd(13) + `${C.yellow}无产物${C.reset}`);
    continue;
  }
  const tag = r.same
    ? `${C.green}✓ 一致（坐标有效）${C.reset}`
    : (baseline[r.name]
      ? `${C.yellow}⚠ 不一致（已登记）${C.reset}`
      : `${C.red}✗ 不一致（未登记）${C.reset}`);
  console.log('  ' + String(r.name).slice(0, 26).padEnd(28)
    + `${r.w}×${r.h}`.padEnd(13) + `${r.aw}×${r.ah}`.padEnd(13) + tag
    + (r.same ? '' : `  ${C.dim}${r.mech.join(',')} 失效${C.reset}`));
}
console.log('');

if (!measured.length) {
  console.error('✗ 0 个设计有可核的产物板尺寸 —— 没测成，不是通过');
  process.exit(2);
}

// ── 判据 ───────────────────────────────────────────────────────────
const bad = measured.filter((r) => !r.same);
const undeclared = bad.filter((r) => !baseline[r.name]);
const declaredButOk = measured.filter((r) => r.same && baseline[r.name]);

let fails = 0;

if (noArtifact) {
  console.log(`  ${C.red}FAIL${C.reset} ① 每个声明绝对坐标的设计都有产物可核`
    + `  — ${noArtifact} 个无产物（坐标是否有效未知）`);
  fails++;
} else {
  console.log(`  ${C.green}ok${C.reset}   ① 每个声明绝对坐标的设计都有产物可核  ${measured.length} 个`);
}

if (undeclared.length) {
  console.log(`  ${C.red}FAIL${C.reset} ② 产物板尺寸 = 声明板尺寸（否则绝对坐标全部失效）`
    + `  — ${undeclared.length} 个未登记：`
    + undeclared.map((r) => `${r.name}(${r.w}×${r.h}→${r.aw}×${r.ah})`).join(', '));
  fails++;
} else {
  console.log(`  ${C.green}ok${C.reset}   ② 产物板尺寸 = 声明板尺寸`
    + `  ${measured.length - bad.length} 个一致`
    + (bad.length ? `，${bad.length} 个不一致但已登记` : ''));
}

if (declaredButOk.length) {
  console.log(`  ${C.yellow}⚠${C.reset}  ③ 基线里 ${declaredButOk.length} 项现已相符 —— 请缩小`
    + ` docs/ABS-COORD-BASELINE.json：${declaredButOk.map((r) => r.name).join(', ')}`);
}

if (bad.length) {
  console.log('');
  console.log(`  ${C.yellow}已登记的不一致（已知问题，不计失败）${C.reset}：`);
  for (const r of bad) {
    const b = baseline[r.name] || {};
    console.log(`    ${r.name}`);
    console.log(`      声明 ${r.w}×${r.h} → 产物 ${r.aw}×${r.ah}`
      + `（rx=${(r.aw / r.w).toFixed(4)} ry=${(r.ah / r.h).toFixed(4)}）`);
    console.log(`      失效机制: ${r.mech.join(', ')}`);
    if (b.why) console.log(`      原因: ${b.why}`);
    if (b.trackedIn) console.log(`      跟踪: ${b.trackedIn}`);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    重试阶梯 expand-1.25x 会改变板尺寸，而设计里的绝对坐标不会跟着变。');
console.log('    更糟的是它**可能不报错** —— explicitPlacement 会报 moved=15 maxErrMil=0，');
console.log('    因为它是按原坐标摆的；但板变宽 438 mil，所有器件相对位置都变了。');
console.log('    这类错看起来一切都正常，只有装进壳里才发现插不进去。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`ABS-COORD=PASS  ${measured.length} 个声明绝对坐标的设计`
  + `（${measured.length - bad.length} 个板尺寸一致、${bad.length} 个不一致但已登记）`);
process.exit(0);
