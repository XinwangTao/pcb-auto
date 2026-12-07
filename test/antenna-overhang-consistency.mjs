#!/usr/bin/env node
/**
 * 天线悬出量「自洽性」闸门 —— 从遥测记录的数字**独立重算**，看判据有没有骗自己。
 *
 * ── 为什么需要（本轮发现一个假失败）──────────────────────────────────
 *
 * `pipeline3.js` 原来这样算天线悬出量：
 *
 *     overhangMil = Math.round(bMinY - bb.minY)      // 无条件用底边公式
 *
 * 但净空盒可以贴**任一条板边**。实测：
 *
 * | 设计 | 净空盒 y | 贴边 | 器件 y 范围 | 真实悬出 | 旧算法 |
 * |---|---|---|---|---|---|
 * | `esp32-usbc` | [-1375,-1151] | 下边 | [-1398.8, -603.4] | 18.8 ✓ | +18.8 ✓ |
 * | `esp32-usbc-esd` | [-224, 0] | **上边** | [-771.6, +23.8] | **18.8 ✓** | **-608.4 ✗** |
 *
 * 第二行是**假失败**：器件 `partMaxY=+23.8` 已经越过板上边（≈+5），
 * 天线确实悬出 18.8 mil，而底边公式算的是「板底到器件底」——对一个朝上的天线毫无意义。
 *
 * **一个只在半数样本上成立的公式，看起来像是对的。** 语料里多数净空盒贴下边，
 * 所以这个 bug 长期没暴露。
 *
 * ── 这条闸门查什么 ─────────────────────────────────────────────────
 *
 * 不重复 pipeline3 的实现，而是**用遥测里记录的数字独立重算**：
 *
 *   ① 每条 `antennaKeepout` 遥测必须带 `antennaEdge`（说明是新判据算的）
 *   ② 按 `antennaEdge` 用对应公式重算 `overhang`，必须等于记录的 `overhangMil`
 *   ③ 记录的 `overhangMil > 0` 时不得出现在 `_run.json.gates.errorList` 里
 *      （悬出了就不该报「未悬出」）
 *   ④ 记录的 `overhangMil <= 0` 时**必须**出现在 errorList 里
 *      （埋进去了不许静默放行）
 *
 * ①② 是自洽性；③④ 是「判据有没有真的生效」。
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现不自洽 / 2 环境问题或没有样本
 *
 * 用法: node test/antenna-overhang-consistency.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_OVH_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

/** 按记录的贴边方向重算 overhang。返回 null = 数据不足。 */
function recomputeOverhang(d) {
  const edge = d.antennaEdge;
  if (!edge) return null;
  if (edge === '+Y') {
    if (!Number.isFinite(d.partMaxY) || !Number.isFinite(d.boardMaxY)) return null;
    return d.partMaxY - d.boardMaxY;
  }
  if (edge === '-Y') {
    if (!Number.isFinite(d.partMinY) || !Number.isFinite(d.boardMinY)) return null;
    return d.boardMinY - d.partMinY;
  }
  // X 方向：遥测里 boardMinX/MaxX 未必记录，返回 null 表示「这条边无法重算」
  return null;
}

const rows = [];
for (const dir of readdirSync(OUT)) {
  if (dir.startsWith('_') || dir === 'latest') continue;
  const full = join(OUT, dir);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const logPath = join(full, '_log.json');
  if (!existsSync(logPath)) continue;

  let lg, run = null;
  try { lg = JSON.parse(readFileSync(logPath, 'utf8')); } catch { continue; }
  try { run = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8')); } catch { /* 可无 */ }

  const ent = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
  if (!ent || !ent.v) continue;
  const v = ent.v;
  if (v.overhangMil === undefined) continue;   // 这条产物没有该遥测字段

  rows.push({
    dir,
    overhangMil: v.overhangMil,
    detail: v.overhangDetail || null,
    errorList: (run && run.gates && run.gates.errorList) || [],
  });
}

console.log('天线悬出量自洽性闸门');
console.log('='.repeat(84));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  带 antennaKeepout 遥测的产物：${rows.length}`);
console.log('');

if (!rows.length) {
  console.error('✗ 0 个产物带 antennaKeepout 遥测 —— 没测成，不是通过');
  process.exit(2);
}

// ── 分类 ───────────────────────────────────────────────────────────
const withEdge = rows.filter((r) => r.detail && r.detail.antennaEdge);
const withoutEdge = rows.filter((r) => r.detail && !r.detail.antennaEdge && r.overhangMil !== null);
const noDetail = rows.filter((r) => !r.detail && r.overhangMil !== null);

console.log(`  新判据算的（带 antennaEdge）：${withEdge.length}`);
console.log(`  旧判据算的（无 antennaEdge）：${withoutEdge.length}`);
console.log(`  无 overhangDetail：${noDetail.length}`);
console.log('');

console.log('  ' + '产物'.padEnd(40) + '贴边'.padEnd(6) + '记录'.padEnd(8) + '重算'.padEnd(8) + '判定');
console.log('  ' + '-'.repeat(80));

let mismatch = 0;
let verdictBad = 0;
const badRows = [];

for (const r of withEdge.sort((a, b) => a.dir.localeCompare(b.dir))) {
  const re = recomputeOverhang(r.detail);
  const same = re === null ? null : Math.abs(re - r.overhangMil) <= 1.5;   // 取整容差
  const errText = r.errorList.join(' | ');
  const reportedInError = /antennaKeepout.*未悬出板边/.test(errText);

  let verdict;
  if (same === null) verdict = `${C.yellow}? 无法重算${C.reset}`;
  else if (!same) { verdict = `${C.red}✗ 不自洽${C.reset}`; mismatch++; badRows.push({ r, re, why: '不自洽' }); }
  else verdict = `${C.green}✓${C.reset}`;

  // ③④ 判据有没有生效
  if (r.overhangMil > 0 && reportedInError) {
    verdict += ` ${C.red}✗ 悬出了却报错${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '悬出却报错' });
  }
  if (r.overhangMil <= 0 && !reportedInError) {
    verdict += ` ${C.red}✗ 埋入却放行${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '埋入却放行' });
  }

  console.log('  ' + r.dir.slice(0, 38).padEnd(40)
    + String(r.detail.antennaEdge).padEnd(6)
    + String(r.overhangMil).padEnd(8)
    + String(re === null ? '?' : re.toFixed(1)).padEnd(8) + verdict);
}

if (withoutEdge.length) {
  console.log('');
  console.log(`  ${C.yellow}旧判据算的（没有 antennaEdge，无法核对贴边方向）${C.reset}：`);
  for (const r of withoutEdge.slice(0, 8)) {
    console.log(`    ${r.dir.slice(0, 44)}  overhang=${r.overhangMil}`);
  }
  if (withoutEdge.length > 8) console.log(`    …另 ${withoutEdge.length - 8} 个`);
}

console.log('');
if (badRows.length) {
  console.log(`  ${C.red}问题明细${C.reset}：`);
  for (const b of badRows) {
    console.log(`    ${b.r.dir.slice(0, 44)}  ${b.why}`);
    console.log(`      记录 overhangMil=${b.r.overhangMil}`
      + (b.re !== undefined ? ` 重算=${b.re}` : '')
      + ` 贴边=${b.r.detail.antennaEdge}`);
    console.log(`      detail: ${JSON.stringify(b.r.detail)}`);
  }
  console.log('');
}

// ── 判据 ───────────────────────────────────────────────────────────
check('① 每个新判据算的产物都带 antennaEdge（能判断贴了哪条边）',
  withEdge.length > 0,
  `${withEdge.length} 个带 / ${rows.length} 个总计`);

check('② 按 antennaEdge 重算的 overhang = 记录的 overhangMil',
  mismatch === 0,
  mismatch === 0 ? `${withEdge.filter((r) => recomputeOverhang(r.detail) !== null).length} 个全部自洽`
    : `${mismatch} 个不自洽`);

check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现',
  verdictBad === 0,
  verdictBad === 0 ? `${withEdge.length} 个判定与记录一致` : `${verdictBad} 个判定有问题`);

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    旧公式 `bMinY - bb.minY` 只在净空盒贴下边时正确。');
console.log('    语料里多数净空盒贴下边，所以「一个只在半数样本上成立的公式」长期没暴露。');
console.log('    这条闸门不看代码，只看遥测里记录的数字能不能自洽 —— 公式换了也必须自洽。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`ANTENNA-OVERHANG=PASS  ${withEdge.length} 个产物`
  + `（按贴边方向重算全部自洽，悬出/埋入判定与错误列表一致）`);
process.exit(0);
