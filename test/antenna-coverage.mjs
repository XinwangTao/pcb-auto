#!/usr/bin/env node
/**
 * 天线覆盖闸门：带天线模组的设计，必须要么有显式摆放表 `_placement`，
 * 要么在基线里声明「还没排」并写清原因。
 *
 * ── 为什么需要这道闸门 ──────────────────────────────────────────────
 * 「天线必须朝外」这条规则目前由 `scripts/_enclosure-verify.mjs` 守着，
 * 但那个闸门**只在有外壳产物的目录上跑**。于是有一个盲区：
 *
 *   一个带 ESP32 模组的设计，只要还没有产物、或者还没出外壳，
 *   「天线朝外」这条规则对它**一个字都不会说**。
 *
 * 实测（2026-12-07T21:53+08:00，分母 = designs/ 下 65 个 JSON）：
 *   带天线模组的设计 18 个，其中 **9 个没有 `_placement`** ——
 *   它们的模组位置完全由 autoLayout 决定，天线朝向不可控，而没有任何闸门会红。
 *
 * 这 9 个一旦构建，天线大概率埋在板内（已实测同款模组埋深 12.82–14.37mm），
 * 而发现它的成本是「先花 15 分钟 build 出一个废板」。
 *
 * ── 判据 ────────────────────────────────────────────────────────────
 * 对每个带天线模组的设计：
 *   · 有 `_placement` 且里面**包含那个模组的位号**     → 通过
 *   · 否则：在 docs/ANTENNA-COVERAGE-BASELINE.json 里声明 → 豁免（打印原因）
 *   · 否则                                             → 红（退 1）
 *
 * 基线里声明过、但其实已经有 `_placement` 的条目 → 提示缩小基线
 * （防止基线自腐成免罪符，与 fabcheck-matrix 同一套规矩）。
 *
 * ── 键名的坑（踩过）─────────────────────────────────────────────────
 * 设计 JSON 的元件形状是 `{ des, lcsc, value }`，**没有** `device` / `footprint`
 * （那两个只有 PnP.csv 才有）。第一版脚本按 device/footprint 取键，
 * 对 65 个设计全部返回「0 个带天线模组」—— 一个空集，看起来像
 * 「这条规则在本仓库不适用」。空集可以是正确答案，但这里不是。
 *
 * 用法: node test/antenna-coverage.mjs [--baseline <path>]
 * 退出码: 0 全部覆盖 / 1 有未覆盖且未声明的设计 / 2 环境问题（读不到 designs/）
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moduleGeom } from '../scripts/enclosure.mjs';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用（test/gates-degrade-safely.mjs）。
//   目的：验证本闸门在「designs/ 不存在 / 一个 JSON 都没有」时真的退 2，
//   而不是退化成「空集合 + 通过」。没有这个开关，那句承诺永远无法被验证。
//   默认行为完全不变；设置了会打一行说明，避免被误当正常用法。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(join(HERE, '..'));
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}

// 与 scripts/enclosure.mjs 的 MODULE_RE 保持一致（那边不导出，这里重复一份并注明）
const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;

const designsDir = join(ROOT, 'designs');
if (!existsSync(designsDir)) {
  console.error('环境问题：没有 designs/ 目录');
  process.exit(2);
}

const files = readdirSync(designsDir).filter((f) => f.endsWith('.json'));
if (!files.length) {
  console.error('环境问题：designs/ 里一个 .json 都没有 —— 无法测量，不是通过');
  process.exit(2);
}

// ── 基线 ─────────────────────────────────────────────────────────────
const bArg = process.argv.includes('--baseline')
  ? process.argv[process.argv.indexOf('--baseline') + 1]
  : null;
const baselinePath = bArg ? resolve(ROOT, bArg)
  : join(ROOT, 'docs', 'ANTENNA-COVERAGE-BASELINE.json');

let declared = new Map();
let baselineWhy = '';
if (existsSync(baselinePath)) {
  try {
    const j = JSON.parse(readFileSync(baselinePath, 'utf8'));
    if (!j || !Array.isArray(j.notYetPlaced)) throw new Error('缺 notYetPlaced 数组');
    for (const e of j.notYetPlaced) declared.set(String(e.design), e);
  } catch (e) {
    baselineWhy = '基线读不了（' + String((e && e.message) || e).slice(0, 100) + '）';
  }
} else if (bArg) {
  console.error('✗ 指定的基线文件不存在: ' + baselinePath);
  process.exit(2);
}

// ── 清点 ─────────────────────────────────────────────────────────────
const withModule = [];
for (const f of files) {
  let d;
  try { d = JSON.parse(readFileSync(join(designsDir, f), 'utf8')); } catch { continue; }
  const comps = Array.isArray(d.components) ? d.components : [];
  const mods = [];
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (!MODULE_RE.test(hay)) continue;
    const g = moduleGeom(hay);
    mods.push({ des: c.des, geomKnown: Boolean(g), hay: hay.slice(0, 56) });
  }
  if (!mods.length) continue;
  const base = f.replace(/\.json$/, '');
  const place = d._placement && typeof d._placement === 'object' ? d._placement : null;

  // ── 第二种机制：设计文件的 _antennaKeepout ────────────────────────
  // 这两种机制不是替代关系，是两个不同的问题：
  //   _placement      决定「模组在哪」—— 天线端贴边或悬出
  //   _antennaKeepout 决定「天线正前方那片区域不许有走线/填充/铺铜」
  // 只有前者 ⇒ 位置对，但布线器仍可把走线画到天线正前方（近场被铜短路）。
  //
  // 实测该机制是**有效的**（2026-12-07T22:32+08:00，分母 = out/ 里
  // antennaKeepout built===true 的 152 份产物）：
  //   三项全干净（无侵入 / 无焊盘 / 悬出>0）147 / 152 = 96.7%
  //   判据不通过的 4 份，_run.json.ok 全部为 false（4 / 4）——
  //   即 errors.push 真的传到了构建结果，没有「判出问题却报 ok」。
  const K = d._antennaKeepout;
  const keep = Boolean(K && typeof K === 'object' && Number.isFinite(K.x0));
  const keepWH = keep ? `${Math.round(K.x1 - K.x0)}×${Math.round(K.y1 - K.y0)}` : null;

  withModule.push({ file: f, design: base, mods, place, keep, keepWH });
}

if (!withModule.length) {
  // 空集在这里**不是**通过：65 个设计里一个带天线模组的都没有，说明扫描逻辑坏了。
  console.error('✗ 0 个设计带天线模组（分母 ' + files.length + '）—— 本仓库至少有 esp32-usbc 等板，'
    + '这个结果说明扫描逻辑坏了，不能当成通过');
  process.exit(2);
}

console.log('天线覆盖闸门');
console.log('='.repeat(72));
console.log(`  分母：designs/ 下 ${files.length} 个 JSON，其中带天线模组 ${withModule.length} 个`);
console.log('');

const covered = [];
const uncovered = [];
const stale = [];

for (const r of withModule) {
  // 「覆盖」的定义：_placement 里**包含那个模组的位号**。
  // 只判「有没有 _placement」是不够的 —— 一张只写了 U2 的表也算有表。
  const modDess = r.mods.map((m) => m.des);
  const inPlace = modDess.filter((d) => r.place && Object.prototype.hasOwnProperty.call(r.place, d));
  if (inPlace.length === modDess.length) covered.push(r);
  else uncovered.push(r);
}

for (const r of covered) {
  if (declared.has(r.design)) stale.push(r.design);
}

for (const r of covered) {
  const des = r.mods.map((m) => m.des).join(',');
  const noGeom = r.mods.filter((m) => !m.geomKnown).map((m) => m.hay);
  console.log(`  ${C.green}ok${C.reset}   ${r.design.padEnd(30)} _placement 含 ${des}`
    + (noGeom.length ? C.yellow + `  ⚠ 封装不在几何表：${noGeom.join(' | ')}` + C.reset : ''));
}

const trulyUncovered = [];
for (const r of uncovered) {
  const miss = r.mods.filter((m) => !(r.place && Object.prototype.hasOwnProperty.call(r.place, m.des)));
  const why = r.place ? `_placement 里没有 ${miss.map((m) => m.des).join(',')}` : '没有 _placement';
  if (declared.has(r.design)) {
    const e = declared.get(r.design);
    console.log(`  ${C.yellow}豁免${C.reset} ${r.design.padEnd(30)} ${why}`);
    console.log(`       ${C.dim}原因: ${e.why || '(未写原因)'}${e.trackedIn ? '  追踪: ' + e.trackedIn : ''}${C.reset}`);
  } else {
    console.log(`  ${C.red}FAIL${C.reset} ${r.design.padEnd(30)} ${why}`);
    trulyUncovered.push(r.design);
  }
}

console.log('');
if (baselineWhy) console.error(`⚠ ${baselineWhy} —— 按「没有基线」处理，所有未覆盖都算红`);

// ── 两种机制的覆盖矩阵 ────────────────────────────────────────────────
//
// 这一节回答的是「这两种保护各覆盖了多少」，而不是「有没有过闸门」。
// 它必须老实报出交叉格子 —— 上一版只报「有 _placement」，于是
// 「位置对了但天线正前方没有禁区」这一格根本看不见。
const cellOf = (r, wantPlace, wantKeep) => r.__inPlace === wantPlace && r.keep === wantKeep;
for (const r of withModule) {
  const modDess = r.mods.map((m) => m.des);
  r.__inPlace = modDess.every((d) => r.place && Object.prototype.hasOwnProperty.call(r.place, d));
  r.__hasKeep = Boolean(r.keep);
}

console.log('');
console.log('两种机制的覆盖矩阵（_placement = 模组在哪；_antennaKeepout = 天线前方无铜）');
console.log('-'.repeat(72));
const CELLS = [
  [true, true, '完整（摆放 + 禁区）'],
  [true, false, '只修了摆放：天线位置对，但天线正前方可被走线/铺铜占用'],
  [false, true, '只有禁区：模组可能埋在板内（overhang<=0 会让构建失败）'],
  [false, false, '两者都没'],
];
const matrixBad = [];
for (const [p, k, tag] of CELLS) {
  const list = withModule.filter((r) => r.__inPlace === p && r.__hasKeep === k);
  console.log(`  _placement=${String(p).padEnd(5)} _antennaKeepout=${String(k).padEnd(5)}  ${String(list.length).padStart(2)} 个   ${tag}`);
  if (!(p && k) && list.length) matrixBad.push({ p, k, tag, list });
}
console.log('-'.repeat(72));

// 「只修了摆放」这一格要单独列出来 —— 它是最容易自我感觉良好的缺口：
// 闸门绿了、天线也贴边了，但天线正前方那块铜没人在管。
const placeOnly = withModule.filter((r) => r.__inPlace && !r.__hasKeep);
if (placeOnly.length) {
  console.log('');
  console.log(`⚠ ${placeOnly.length} 个设计「有摆放、没禁区」—— 天线位置对，但天线正前方没人在管：`);
  for (const r of placeOnly) console.log(`    ${r.design.padEnd(30)} 模组 ${r.mods.map((m) => m.des).join(',')}`);
  console.log('  这些**不计入失败**（天线位置这条已经守住了），但缺口必须显式可见。');
  console.log('  为什么没有自动补：实测公式只能复现 y0（8/8），x 宽度不能（3/8）——');
  console.log('  现有 8 个配置的 x 是按设计刻意选的（整板宽 / 模组宽 / 封装宽混用），');
  console.log('  属于实测+经验值。靠公式猜会建出错禁区，而错的禁区分两种坏法都不报错：');
  console.log('  压住焊盘 ⇒ NO_WIRES 封死出线（DRC 更多）；罩不到天线 ⇒ 等于没做。');
}

if (stale.length) {
  const relBase = baselinePath.replace(ROOT + '\\', '').replace(ROOT + '/', '');
  console.log(`⚠ 基线里 ${stale.length} 条其实已经有 _placement，请从 ${relBase} 删掉：`);
  console.log('    ' + stale.join(', '));
  console.log('  （基线只是「已知缺口」的记账，不是免罪符；它必须随修复一起缩小）');
}

const exempt = withModule.length - covered.length - trulyUncovered.length;
console.log(`覆盖 ${covered.length} / 豁免 ${exempt} / 未覆盖 ${trulyUncovered.length}（分母 ${withModule.length}）`);

if (trulyUncovered.length) {
  console.error('');
  console.error(`\n✗ ${trulyUncovered.length} 个带天线模组的设计既没有 _placement 也没在基线里声明`);
  console.error('  它们的天线朝向由 autoLayout 决定，不可控；而现有闸门只在有外壳产物时才说话。');
  console.error('  处置二选一：');
  console.error('    ① 先 build 一次拿到 PnP，再跑 node scripts/antenna-placement.mjs <design> <run-dir> --apply');
  console.error('    ② 在 docs/ANTENNA-COVERAGE-BASELINE.json 里声明并写清原因与追踪位置');
  process.exit(1);
}

console.log('\nANTENNA-COVERAGE=PASS  带天线模组的设计全部有显式摆放或已声明');
process.exit(0);
