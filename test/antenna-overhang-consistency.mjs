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

// 深度埋入阈值：仓库已有的 ANT_BAD_MM = 8.0 mm（见 pipeline3.js 的天线常量）。
// 换算成 mil 用于与本闸门记录的 overhangMil 同单位比较。
const MM2MIL = 39.3700787;
const BAD_MIL = 8.0 * MM2MIL;   // 314.96 mil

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

  let dirMtimeMs = 0;
  try { dirMtimeMs = statSync(full).mtimeMs; } catch { /* 取不到就当最新，走严格分支 */ }
  rows.push({
    dir,
    overhangMil: v.overhangMil,
    detail: v.overhangDetail || null,
    errorList: (run && run.gates && run.gates.errorList) || [],
    dirMtimeMs,
  });
}

// 基准时刻：pipeline3.js 的 mtime。晚于它的产物属于「新语料」，判据必须过；
// 早于它的属于历史旧账，只报告不判红（fail-open，方向安全）。
// 已知弱点：mtime 会被 checkout 改写，与 §9.26 的分界同一个毛病，如实记录。
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');
let FIX_MTIME_MS = null;
try { FIX_MTIME_MS = statSync(PIPE).mtimeMs; } catch { /* 取不到就全部按新语料判 */ }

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
let deepMissed = 0;
let deepTotal = 0;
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
  // ★ 深度埋入（超过 ANT_BAD_MM）必须被报成错误。
  //   与上一条的区别：上一条只查「有没有报错」，这条还查「埋得这么深有没有被当成错误」。
  //   实测有 5 条 15.4~91.5mm 的深埋记录从未被判定过（它们在 withoutEdge 组）。
  if (r.overhangMil < -BAD_MIL) {
    deepTotal++;
    if (!/埋入|未悬出|embedded/i.test(errText)) {
      verdict += ` ${C.red}✗ 深埋却未报错${C.reset}`;
      deepMissed++;
      badRows.push({ r, why: '深埋却未报错' });
    }
  }

  console.log('  ' + r.dir.slice(0, 38).padEnd(40)
    + String(r.detail.antennaEdge).padEnd(6)
    + String(r.overhangMil).padEnd(8)
    + String(re === null ? '?' : re.toFixed(1)).padEnd(8) + verdict);
}

// ★ 缺 antennaEdge 的记录**也必须判埋入**。
//   `antennaEdge` 缺失只影响「能不能按贴边方向重算悬出量」，
//   完全不影响「记录值 <= 0 是不是埋入」—— 后者用记录值本身就能判。
//   旧实现在这里只打印前 8 条、一条都不判，于是 92.6% 的记录从未被判定。
let noEdgeBad = 0;
let noEdgeDeep = 0;
if (withoutEdge.length) {
  console.log('');
  console.log(`  ${C.yellow}缺 antennaEdge 的记录（无法重算悬出量，但埋入仍可判）${C.reset}：`);
  for (const r of withoutEdge) {
    const errText = r.errorList.join(' | ');
    const reportedInError = /antennaKeepout.*未悬出板边/.test(errText);
    const isDeep = r.overhangMil < -BAD_MIL;
    if (isDeep) noEdgeDeep++;
    // 埋入却放行
    if (r.overhangMil <= 0 && !reportedInError) {
      noEdgeBad++;
      badRows.push({ r, why: '埋入却放行（缺 antennaEdge）' });
    }
    // 深埋却没被报成错误
    if (isDeep && !/埋入|未悬出|embedded/i.test(errText)) {
      deepMissed++;
      badRows.push({ r, why: '深埋却未报错（缺 antennaEdge）' });
    }
  }
  console.log(`    共 ${withoutEdge.length} 条；其中埋入 ${withoutEdge.filter((r) => r.overhangMil <= 0).length} 条`
    + `、深度埋入 ${noEdgeDeep} 条`);
  if (noEdgeBad) console.log(`    ${C.red}✗ 埋入却放行 ${noEdgeBad} 条${C.reset}`);
  const shown = withoutEdge.filter((r) => r.overhangMil < -BAD_MIL).slice(0, 10);
  for (const r of shown) {
    console.log(`    ${C.red}深埋${C.reset} ${r.dir.slice(0, 44)}  overhang=${r.overhangMil} mil`
      + ` = ${(r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
  if (withoutEdge.length > shown.length) {
    console.log(`    …（其余 ${withoutEdge.length - shown.length} 条未逐条列出）`);
  }
  verdictBad += noEdgeBad;
  deepTotal += noEdgeDeep;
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

// ③ 与 ④ 必须共用同一套历史/新语料分界，否则同一份数据在一条判据下是「报告」、
//    在另一条下是「红」—— 那是口径分裂，读的人无法判断哪个才是真结论。
const verboseBadRows = badRows.filter((b) => b.why === '埋入却放行' || b.why === '埋入却放行（缺 antennaEdge）'
  || b.why === '悬出却报错');
const verboseBadNew = verboseBadRows.filter((b) => FIX_MTIME_MS === null || b.r.dirMtimeMs >= FIX_MTIME_MS);
const verboseBadOld = verboseBadRows.filter((b) => FIX_MTIME_MS !== null && b.r.dirMtimeMs < FIX_MTIME_MS);

if (verboseBadOld.length) {
  console.log('');
  console.log(`  ${C.yellow}⚠${C.reset}   历史旧账（判据③）：${verboseBadOld.length} 条埋入/悬出判定与错误列表不一致`
    + ` —— **报告，不判红**`);
  for (const b of verboseBadOld) {
    console.log(`      ${b.r.dir.slice(0, 46)}  overhang=${b.r.overhangMil} mil  ${b.why}`);
  }
}

check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现（只看新语料）',
  verboseBadNew.length === 0,
  verboseBadNew.length === 0
    ? `${withEdge.length + withoutEdge.length} 个判定中，新语料全部一致`
      + (verboseBadOld.length ? `；历史旧账 ${verboseBadOld.length} 条已报告` : '')
    : `${verboseBadNew.length} 条**新语料**判定有问题`);

// ⑤ 分母可见：不许用 PASS 掩盖大量未判定
//
// ★ 无 `overhangDetail` 的记录也**必须**查深埋。
//   「没有 detail」不等于「没有 overhangMil」—— 实测 ESP32S3_Wireless_Mic_V2
//   的记录里 overhangMil=-3603（天线埋入 91.52mm）且 errorList 为空，
//   而它没有 detail，于是旧实现在这里被静默跳过。
let noDetailBad = 0;
for (const r of noDetail) {
  const errText = r.errorList.join(' | ');
  if (r.overhangMil < -BAD_MIL && !/埋入|未悬出|embedded/i.test(errText)) {
    noDetailBad++;
    deepMissed++;
    badRows.push({ r, why: '深埋却未报错（无 overhangDetail）' });
  }
}
if (noDetailBad) {
  console.log('');
  console.log(`  ${C.red}无 overhangDetail 但深度埋入却未报错：${noDetailBad} 条${C.reset}`);
  for (const r of noDetail.filter((x) => x.overhangMil < -BAD_MIL).slice(0, 5)) {
    console.log(`    ${r.dir.slice(0, 44)}  overhang=${r.overhangMil} mil`
      + ` = ${(r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
}

// ★ ④ 深度埋入必须被报成错误。按 mtime 分出历史旧账 / 新语料：
//   历史旧账只报告（一次失败的构建不会因为闸门红而变对，但也不该让闸门永久红）；
//   新语料必须过 —— 那才说明当前代码守规矩。
const deepBadRows = badRows.filter((b) => b.why === '深埋却未报错' || b.why === '深埋却未报错（缺 antennaEdge）'
  || b.why === '深埋却未报错（无 overhangDetail）');
const deepBadNew = deepBadRows.filter((b) => FIX_MTIME_MS === null || b.r.dirMtimeMs >= FIX_MTIME_MS);
const deepBadOld = deepBadRows.filter((b) => FIX_MTIME_MS !== null && b.r.dirMtimeMs < FIX_MTIME_MS);

const deepTotalAll = deepTotal + noDetail.filter((r) => r.overhangMil < -BAD_MIL).length;
if (deepBadOld.length) {
  console.log('');
  console.log(`  ${C.yellow}⚠${C.reset}   历史旧账（目录 mtime 早于 pipeline3.js）：`
    + `${deepBadOld.length} 条深埋未被报错 —— **报告，不判红**`);
  for (const b of deepBadOld) {
    console.log(`      ${b.r.dir.slice(0, 46)}  overhang=${b.r.overhangMil} mil`
      + ` = ${(b.r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
  console.log(`      ${C.dim}这不是「已修复」，只是「不在本轮判据范围内」${C.reset}`);
}
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList（只看新语料）',
  deepBadNew.length === 0,
  deepBadNew.length === 0
    ? `${deepTotalAll} 条深埋：新语料 ${deepTotalAll - deepBadOld.length} 条全部被报出`
      + `；历史旧账 ${deepBadOld.length} 条已报告`
    : `${deepBadNew.length} 条**新语料**深埋没有被报成错误 —— 天线被板子盖住却显示正常`);

const judged = withEdge.length + withoutEdge.length;
const unjudged = noDetail.length;
console.log('');
console.log(`  ⑤ 判定分母：判定 ${judged} 条 / 无 overhangDetail 未判定 ${unjudged} 条`
  + ` / 总计 ${rows.length} 条`);
check('⑤ 判定覆盖率必须报出分母（未判定不许静默）',
  judged + unjudged === rows.length,
  `${judged} + ${unjudged} = ${rows.length}`
  + (unjudged > 0 ? `；那 ${unjudged} 条**没被判定**，不算通过` : ''));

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
// ★ 摘要行必须用**真实判定分母**，不是「能重算悬出量」的那个子集。
//   旧写法 `${withEdge.length} 个产物` 里的 12 只是 withEdge，
//   而实际判定 175 条 —— 结论行的分母撒谎，等于没修干净。
const summaryJudged = withEdge.length + withoutEdge.length;
console.log(`ANTENNA-OVERHANG=PASS  ${rows.length} 个产物 / 判定 ${summaryJudged} 条`
  + `（重算悬出量的 ${withEdge.length} 条全部自洽；深埋 ${deepTotalAll} 条`
  + (deepBadOld.length ? `，历史旧账 ${deepBadOld.length} 条已报告未判红` : '，全部被报出')
  + `）`);
process.exit(0);
