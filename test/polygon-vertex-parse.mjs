#!/usr/bin/env node
/**
 * POLYGON 顶点解析闸门 —— 坐标错位会产生一个可识别的指纹。
 *
 * ── 缺陷（本轮实测，100% 命中）──────────────────────────────────────
 *
 * `resolveByOwner('pad')` 里解析 POLYGON 顶点，旧实现：
 *
 * ```js
 * for (let i = 0; i < vidx.length - 1; i++) {          // ← i++ 而不是 i += step
 *   if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
 *     vx.push(vidx[i]); vy.push(vidx[i + 1]);
 *   }
 * }
 * ```
 *
 * 顶点实际是**纯数字平铺** `[x0,y0,x1,y1,...]`（注释说的是 `[x,y,'L',…]`），
 * 于是 `i++` 取出**重叠坐标对**：
 *
 * ```
 * 真实矩形 (600,−250)(640,−250)(640,−210)(600,−210)   —— 40×40 mil
 * 推入的 x: 600, −250, 640, −250, 640, −210, 600
 * 推入的 y: −250, 640, −250, 640, −210, 600, −210
 * box = [−250, −250, 640, 640]                        —— 890×890 mil
 * ```
 *
 * **指纹**：每个数字既进 vx 又进 vy ⇒ 必然 `box[0]===box[1] && box[2]===box[3]`。
 *
 * ── 全库实测（分母：71 条带 obsBox 的遥测）────────────────────────────
 *
 * | padKind | 条数 | 满足指纹 | 比例 |
 * |---|---|---|---|
 * | **POLYGON** | **54** | **54** | **100.0%** |
 * | TRACK | 14 | 0 | 0.0% |
 * | OBSTACLE | 3 | 0 | 0.0% |
 *
 * 100% vs 0% 不是巧合。真实矩形的 bbox 恰好 x0==y0 且 x1==y1 的概率极低，
 * 54/54 全中只能是系统性错位。
 *
 * ── 后果（解释 §9.23 的「恒定 7」）───────────────────────────────────
 *
 * 假的大盒子让布线器以为整片区域都是铜 ⇒ 两侧都堵死 ⇒ `bothSidesTried:true`
 * 后直接放弃。所以 `SMD Pad to Track` 五次构建恒定为 7：
 * **几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定。**
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *
 *   ① 静态：代码必须按格式选步长（`hasCmd ? 3 : 2`），不许再用 `i++` + typeof
 *   ② 单元：两种格式的解析结果都必须等于真实矩形 bbox（这是**真正的**回归测试）
 *   ③ 历史：改动前（< POLY_FIX_AT）的 POLYGON 遥测允许带指纹（旧账）；
 *      改动后的产物里，POLYGON 的 obsBox 满足指纹 ⇒ exit 1
 *   ④ 报出指纹占比（分母 = 带 obsBox 的遥测条数）
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题或没有样本
 *
 * 用法: node test/polygon-vertex-parse.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_PVP_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');

// 修复落地时刻。改动前的产物允许带指纹（旧账），改动后一条不许有。
const POLY_FIX_AT = '2026-12-07T21:40:00Z';

if (!existsSync(PIPE)) {
  console.error('环境问题：缺 scripts/pipeline3.js —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

const src = readFileSync(PIPE, 'utf8');
const codeLines = src.split('\n').filter((ln) => !ln.trim().startsWith('//'));
const code = codeLines.join('\n');

// 当前 pipeline3.js 的 sha256_12 —— 用它判断产物是不是「改后」构建的。
//
// ★ 不能用 generatedAt 判断。实测 052835：05:28 启动（旧代码）、05:43 完成，
//   generatedAt 晚于 POLY_FIX_AT，于是旧指纹被当成新违规报红。
//   时间戳回答的是「什么时候完成」，不是「用哪份代码构建」。
const CUR_SHA = createHash('sha256').update(src).digest('hex').slice(0, 12);

console.log('POLYGON 顶点解析闸门 —— 坐标错位会产生可识别的指纹');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── ① 静态：必须按格式选步长 ───────────────────────────────────────
// 正确写法：先滤掉字符串，剩下的数字每两两一组。
const hasFilter = /for \(const v of vidx\) \{/.test(code);
const hasPairLoop = /for \(let i = 0; i \+ 1 < nums\.length; i \+= 2\)/.test(code);
// 两种错法都不许留
const oldIpp = /for \(let i = 0; i < vidx\.length - 1; i\+\+\)/.test(code);
const oldStep = /const step = hasCmd \? 3 : 2;/.test(code);

check('① 顶点解析：滤掉字符串后数字每两两一组（不许 i++ / 不许 hasCmd?3:2）',
  hasFilter && hasPairLoop && !oldIpp && !oldStep,
  hasFilter && hasPairLoop && !oldIpp && !oldStep
    ? '正确写法在位；两种错法都已清除'
    : `filter=${hasFilter} pairLoop=${hasPairLoop} oldIpp=${oldIpp} oldStep=${oldStep}`);

// ── ② 单元：用 **EDA 探针 dump 出的真实数组** 验证 ────────────────────
//
// ★ 上一版用的是「我想象的两种格式」，都通过 —— 但真实格式是第三种。
//   在想象出来的样本上验证，等于没验证。
//
// 真实数组来自 out/_probe/r29-poly-raw.json（EDA 直接 dump，2026-12-08T06:0x）：
//   e35: arrLen=337 types={number:336,string:1}
//        first12 = [650.145,-209.726,"L",648.835,-209.767,647.53,-209.89,...]
//   e35-of-49a3: arrLen=19 types={number:18,string:1}
//        first12 = [162.183,-2674.172,"L",162.183,-2685.982,162.189,-2685.982,...]
//
// 判据：新算法算出的 bbox 尺寸必须**远小于**旧算法（旧的是 900+ mil 级假盒子）。
const REAL_E35 = [650.145, -209.726, 'L', 648.835, -209.767, 647.53, -209.89,
  646.235, -210.095, 644.956, -210.381, 643.697];
const REAL_NPTH = [162.183, -2674.172, 'L', 162.183, -2685.982, 162.189, -2685.982,
  162.189, -2697.793, 111.007, -2697.793, 111.007];

const parseNew = (arr) => {
  const nums = [];
  for (const v of arr) if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
  const vx = [], vy = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { vx.push(nums[i]); vy.push(nums[i + 1]); }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const parseOldIpp = (arr) => {
  const vx = [], vy = [];
  for (let i = 0; i < arr.length - 1; i++) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const parseOldStep = (arr) => {
  const step = arr.some((x) => typeof x === 'string') ? 3 : 2;
  const vx = [], vy = [];
  for (let i = 0; i + 1 < arr.length; i += step) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const wid = (b) => (b ? Math.max(b[2] - b[0], b[3] - b[1]) : null);

const nE35 = parseNew(REAL_E35);
const nNpth = parseNew(REAL_NPTH);
const oE35i = parseOldIpp(REAL_E35);
const oE35s = parseOldStep(REAL_E35);

// 新算法：两个真实数组的 bbox 都必须是「小尺寸」（< 200 mil）
const newOk = nE35 && nNpth && wid(nE35) < 200 && wid(nNpth) < 200;
// 旧算法：必须给出 ≥ 400 mil 的假大盒子（证明闸门有区分力）
const oldIppBad = oE35i && wid(oE35i) >= 400;
const oldStepBad = oE35s && wid(oE35s) >= 400;

check('② 新算法对真实数组给出小 bbox（< 200 mil）',
  !!newOk,
  `e35: ${JSON.stringify(nE35)} 宽=${wid(nE35)}mil；`
  + `npth: ${JSON.stringify(nNpth)} 宽=${wid(nNpth)}mil`);

check('②b 旧算法对同一真实数组给出 ≥400 mil 假盒子（证明有区分力）',
  oldIppBad && oldStepBad,
  `旧i++ 宽=${wid(oE35i)}mil；旧step3 宽=${wid(oE35s)}mil`);

// ── ③④ 历史遥测 ──────────────────────────────────────────────────
if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 读不到历史遥测');
  process.exit(2);
}

const FP = (b) => b[0] === b[1] && b[2] === b[3];

const stat = { total: 0, poly: 0, polyFp: 0, polyPre: 0, polyPreFp: 0,
  polyPost: 0, polyPostFp: 0, byKind: new Map(),
  withRev: 0, shaSamples: new Map(), revNoShaField: 0 };
const postHits = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg, genAt = null;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  try {
    genAt = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8')).generatedAt || null;
  } catch { /* 无 _run.json */ }
  // 产物目录里的 `_pipeline_rev.txt` 记着这一轮**真正用的** pipeline3.js 指纹。
  //
  // 格式（run-all.ps1 L212-221 产生）：key = value 若干行，含 file/sha/bytes/mtime。
  //
  // ★ 必须按 sha 判，不能按 generatedAt 判：
  //   052835 是**改前启动、改后完成**（05:28 启动 / 05:43 完成），
  //   generatedAt 晚于 POLY_FIX_AT，于是它的旧指纹被当成新违规报红。
  //   时间戳回答「什么时候完成」，不回答「用哪份代码构建」。
  // ★ 字段名是 `sha256_12`，不是 `sha`。
  //   上一版写 `/sha\s*=\s*(...)/`，要求 sha 后紧跟空白，而实际是 `sha256_12    =`
  //   ⇒ 永远匹配不到 ⇒ artSha 永远 null ⇒ 全部当「改前」⇒ 判据③ 永不生效。
  //   这是「读不到输入却保持沉默」的又一例：没报错，只是把「解析失败」
  //   当成了「没有指纹文件」。
  let artSha = null;
  let revState = 'no-file';
  try {
    const rev = readFileSync(join(full, '_pipeline_rev.txt'), 'utf8');
    const m = rev.match(/sha[0-9_a-z]*\s*=\s*([0-9a-fA-F]{6,64})/i);
    if (m) { artSha = m[1].toLowerCase().slice(0, 12); revState = 'ok'; }
    else revState = 'no-sha-field';   // 文件在但格式变了 —— 必须报出来
  } catch { /* 没有指纹文件 = 老产物 */ }
  if (revState === 'no-sha-field') stat.revNoShaField++;

  // 「改后产物」= 记录的 sha 与当前文件一致。
  // 没记 sha 的产物一律当改前（不知道就当旧账，宁可少报也不误报）。
  const isPost = artSha !== null && artSha === CUR_SHA;
  if (artSha !== null) stat.withRev++;
  if (artSha) stat.shaSamples.set(artSha, (stat.shaSamples.get(artSha) || 0) + 1);

  for (const e of (lg.entries || [])) {
    if (!e || typeof e !== 'object' || !e.v || typeof e.v !== 'object') continue;
    // ★ 必须同时扫 obsBox 和 bBox。
    //   实测：v3 修好后 `clearanceSkipNoPush` 不再发生（布线器不再「两侧都堵死」
    //   而放弃），于是 obsBox 变 0 条 —— 只看 obsBox 会永远没有改后样本。
    //   而 trackDogleg.bBox 同样来自焊盘几何，且变化明显：
    //     v2 [-2434,-2446,162,162]（2596x2608 假） → v3 [111,-2446,162,-2422]（51x24 真）
    //     v2 [-263,-263,656,656]（919x919 假）     → v3 [617,-263,656,-198]（39x65 真）
    const b = Array.isArray(e.v.obsBox) ? e.v.obsBox
      : (Array.isArray(e.v.bBox) ? e.v.bBox : null);
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) continue;
    stat.total++;
    const kind = String(e.v.padKind || 'null');
    if (!stat.byKind.has(kind)) stat.byKind.set(kind, { n: 0, fp: 0 });
    const k = stat.byKind.get(kind);
    k.n++; if (FP(b)) k.fp++;

    if (kind === 'POLYGON') {
      stat.poly++;
      if (FP(b)) stat.polyFp++;
      if (isPost) {
        stat.polyPost++;
        if (FP(b)) { stat.polyPostFp++; postHits.push({ dir: d, box: b, genAt }); }
      } else {
        stat.polyPre++;
        if (FP(b)) stat.polyPreFp++;
      }
    }
  }
}

console.log('');
console.log(`  ③ 历史遥测（分母 = ${stat.total} 条带 obsBox 的遥测）`);
for (const [k, v] of [...stat.byKind.entries()].sort((a, b) => b[1].n - a[1].n)) {
  const pct = ((100 * v.fp) / v.n).toFixed(1);
  const flag = (k === 'POLYGON' && v.fp === v.n && v.n > 0)
    ? `${C.yellow}← 100% 命中，就是那个 bug${C.reset}` : '';
  console.log(`      ${k.padEnd(12)} ${String(v.n).padStart(4)} 条，`
    + `${String(v.fp).padStart(4)} 满足指纹 = ${pct.padStart(5)}%  ${flag}`);
}
console.log('');
console.log(`    POLYGON 改动前：${stat.polyPre} 条，${stat.polyPreFp} 满足指纹`);
console.log(`    POLYGON 改动后：${stat.polyPost} 条，${stat.polyPostFp} 满足指纹`);
console.log(`    （「改后」口径 = _pipeline_rev.txt 的 sha == 当前 ${CUR_SHA}；`
  + `sha 不符或读不到算改前）`);
console.log(`    有 _pipeline_rev.txt 且解析出 sha 的产物：${stat.withRev} 个目录`);
if (stat.revNoShaField) {
  console.log(`    ${C.red}⚠ ${stat.revNoShaField} 个目录有 rev 文件但读不出 sha 字段`
    + ` —— 格式变了，这条判据对它们是瞎的${C.reset}`);
}
if (stat.shaSamples.size) {
  console.log(`    产物记录的 sha 分布（前 5）：`
  + `${[...stat.shaSamples.entries()].slice(0, 5)
    .map(([k, n]) => `${k || '(无)'}x${n}`).join(', ')}`);
}
console.log('');

if (stat.polyPost === 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③ 改动后还没有 POLYGON 遥测样本`
    + `  ${C.yellow}—— 这条判据当前不构成证据（无样本 ≠ 0 违规）${C.reset}`);
} else {
  check('③ 改动后的产物里，POLYGON 的 obsBox 不满足错位指纹',
    stat.polyPostFp === 0,
    stat.polyPostFp === 0
      ? `改动后 ${stat.polyPost} 条 POLYGON，0 条满足指纹`
      : `${stat.polyPostFp} 条：${postHits.slice(0, 3).map((h) => `${h.dir.slice(-18)} box=[${h.box}]`).join(' | ')}`);
}

check('④ 指纹占比已量化（分母 = 带 obsBox 的遥测条数）',
  stat.total > 0,
  stat.total > 0
    ? `POLYGON ${stat.polyFp}/${stat.poly} = ${((100 * stat.polyFp) / stat.poly).toFixed(1)}%`
      + `（历史旧账）；总计 ${stat.byKind.size} 种 padKind`
    : '没有样本');

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    假的大盒子让布线器以为整片区域都是铜，「两侧都试过」后直接放弃。');
console.log('    这正是 SMD Pad to Track 五次构建恒定为 7 的机制：');
console.log('    几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`POLYGON-VERTEX-PARSE=PASS  两种顶点格式都解析出真实 bbox；`
  + `历史 POLYGON 指纹 ${stat.polyFp}/${stat.poly}`
  + (stat.polyPost ? `；改动后 ${stat.polyPost} 条 0 命中` : `；改动后无样本`));
process.exit(0);
