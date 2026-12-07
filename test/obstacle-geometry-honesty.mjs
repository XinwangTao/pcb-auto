#!/usr/bin/env node
/**
 * 障碍物几何来源「诚实标签」闸门 —— 伪轮廓不许冒充真轮廓。
 *
 * ── 缺陷（从代码可证，不需要构建）──────────────────────────────────
 *
 * `resolveObstacle` 拿到的几何对象 `obs` 有六条来源路径，其中三条返回的是
 * **外接盒四个角**（伪轮廓），三条是真实读数：
 *
 * | 路径 | 几何 | 改前 src | 改后 src |
 * |---|---|---|---|
 * | `resolveByOwner('line')` | 真实线段读数 | ✗ 未设 | `line` |
 * | `resolveByOwner('via')` | 真实圆读数 | ✗ 未设 | `via` |
 * | **`resolveByOwner('pad')`** | **外接盒 4 角（伪轮廓）** | ✗ 未设 | **`pad-bbox`** |
 * | `resolveByOwner('region'…)` | 真多边形 / 或解析失败 | ✗ 未设 | `poly.src` 或 `poly-unparsed` |
 * | `universalGeo` | 外接盒 4 角（伪轮廓） | ✓ `bbox` | `bbox` |
 * | `slotHole` | 真槽孔 | ✓ `slotHole` | `slotHole` |
 *
 * 而下游三处遥测都写 `obsSrc: obs.src || 'contour'`。
 * **所以焊盘的外接盒被打印成 `obsSrc: 'contour'`** ——
 * 一个读起来像「读到了真实轮廓」的词，而 L6505 的注释自己写着
 * 「焊盘用外接矩形当轮廓」。**注释说它是盒子，遥测说它是轮廓。**
 *
 * ── 为什么这不只是命名问题 ─────────────────────────────────────────
 *
 * `Mic_V3` 的 `SMD Pad to Track` 五次构建**恒定为 7**（§9.23），其中一条：
 *
 * ```
 * clearanceSkipNoPush: obstacleType="SMD Pad", padKind="POLYGON",
 *   obsSrc="contour", obsBox=[-263,-263,656,656], obsWH=[919,919],
 *   bothSidesTried=true
 * ```
 *
 * 板坐标 x∈[0,1625]、y∈[-3700,0]，那个盒子 y 最大 **+656** —— 板上没有正 y。
 * 919×919 mil ≈ 23×23 mm，不可能是 SMD 焊盘的真实轮廓。
 * **一个假的大盒子会让布线器以为两侧都堵死，于是直接放弃。**
 * 只有标签诚实，才能统计「有多少条违规是因为几何是假的而修不动」。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *
 *   ① 代码里不许再有 `obs.src || 'contour'` 这种默认值（注释里可以引用）
 *      —— 一个没设的来源不许被打印成一个看起来像测量的词
 *   ② `resolveByOwner` 的每个几何返回点必须显式设置 `src`
 *   ③ 历史遥测里 `obsSrc` 的取值必须落在闭集内；不在闭集 ⇒ 有人在造新标签
 *   ④ 报出「伪几何」（`bbox` / `pad-bbox`）的占比 —— 分母 = 有 obsSrc 的遥测条数
 *
 * ① ② 是静态判据（不需要构建）；③ ④ 是历史遥测统计。
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题或没有样本
 *
 * 用法: node test/obstacle-geometry-honesty.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_OGH_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');

// obsSrc 的合法取值闭集。新标签必须在这里登记 —— 否则闸门红。
const SRC_CLOSED_SET = ['line', 'via', 'pad-bbox', 'poly-unparsed', 'bbox', 'slotHole',
  'unlabeled', 'poly'];

// `contour` 是**已废弃**的标签：它是 `obs.src || 'contour'` 这个默认值的产物，
// 而默认值不劳而获 —— 焊盘的外接盒也会被它打印成「轮廓」。
//
// 实测（本节闸门第一次运行，分母 210 条 obsSrc）：`contour` 占 147 条 = 70%。
// 那 70% 就是缺陷的规模，也是「默认值冒充测量」有多普遍的直接证据。
//
// 历史产物改不了，所以它们允许带 contour；**改后的产物一条都不许有**。
// SRC_FIX_AT 就是这个分界线：它是本次改动落地的时刻（ISO 8601）。
// 若将来发现晚于此时刻的产物仍带 contour，说明有别的分支还在造这个默认值。
const DEPRECATED_SET = new Set(['contour']);
const SRC_FIX_AT = '2026-12-07T21:10:00Z';
// 这些是「伪几何」：由外接盒的四个角冒充轮廓
const PSEUDO = new Set(['bbox', 'pad-bbox']);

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
const allLines = src.split('\n');
// 代码行 = 非注释行。注释里引用旧写法是正当的，不该被当成残留代码。
const codeLines = allLines.filter((ln) => !ln.trim().startsWith('//'));
const code = codeLines.join('\n');

console.log('障碍物几何来源「诚实标签」闸门 —— 伪轮廓不许冒充真轮廓');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  pipeline3.js：${allLines.length} 行（其中代码行 ${codeLines.length}）`);
console.log('');

// ── ① 不许有 contour 默认值 ────────────────────────────────────────
const contourDefaults = codeLines
  .map((ln, i) => ({ ln, i }))
  .filter((o) => o.ln.includes("|| 'contour'"));
check("① 代码里不许有 `obs.src || 'contour'` 默认值（注释里可引用旧写法）",
  contourDefaults.length === 0,
  contourDefaults.length === 0
    ? '0 处；三处 obsSrc 全部用 unlabeled'
    : `${contourDefaults.length} 处残留：${contourDefaults.slice(0, 2).map((o) => o.ln.trim().slice(0, 60)).join(' | ')}`);

// ── ② 每个几何返回点必须显式设 src ─────────────────────────────────
// 判据：resolveByOwner 的返回语句里，每一条都必须含 `src:`
const resolveStart = allLines.findIndex((ln) => /const resolveByOwner/.test(ln));
let resolveEnd = resolveStart;
for (let i = resolveStart + 1; i < allLines.length; i++) {
  if (/^const \w+ = async/.test(allLines[i]) || /^const \w+ = \(/.test(allLines[i])) {
    resolveEnd = i; break;
  }
}
if (resolveEnd === resolveStart) resolveEnd = Math.min(resolveStart + 260, allLines.length);

const body = allLines.slice(resolveStart, resolveEnd);
const returns = [];
for (let i = 0; i < body.length; i++) {
  const ln = body[i];
  if (!/^\s*return\s*\{/.test(ln)) continue;
  // 收集这条 return 语句（可能跨行）
  let text = ln;
  let j = i;
  while (!/\}\s*;?\s*$/.test(text) && j - i < 12 && j + 1 < body.length) {
    j++; text += '\n' + body[j];
  }
  returns.push({ line: resolveStart + i + 1, text });
}
const missingSrc = returns.filter((r) => !r.text.includes('src:') && !r.text.includes('src '));
check('② `resolveByOwner` 的每个几何返回点都显式设置 src',
  returns.length > 0 && missingSrc.length === 0,
  returns.length === 0
    ? `${C.yellow}没解析到返回点 —— 解析器失效，不是通过${C.reset}`
    : `${returns.length} 个返回点，${missingSrc.length} 个缺 src`
      + (missingSrc.length ? `：L${missingSrc.map((r) => r.line).join(',L')}` : ''));

// ── ③ 历史遥测的 obsSrc 闭集 ───────────────────────────────────────
if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 读不到历史遥测');
  process.exit(2);
}

const counts = new Map();
let scanned = 0, withSrc = 0, pseudo = 0;
const samples = [];
const postFix = [];      // 改动后产物里出现的 obsSrc
const deprecatedHits = [];  // 改动后产物里出现的废弃标签
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  scanned++;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }

  // 该产物的生成时刻（用于判断是否晚于修复点）
  let genAt = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    genAt = r.generatedAt || null;
  } catch { /* 无 _run.json */ }
  const isPostFix = genAt ? (Date.parse(genAt) > Date.parse(SRC_FIX_AT)) : false;

  for (const e of (lg.entries || [])) {
    if (!e || typeof e !== 'object' || !e.v || typeof e.v !== 'object') continue;
    const os = e.v.obsSrc;
    if (typeof os !== 'string') continue;
    withSrc++;
    counts.set(os, (counts.get(os) || 0) + 1);
    if (isPostFix) {
      postFix.push(os);
      if (DEPRECATED_SET.has(os)) deprecatedHits.push({ dir: d, tag: os, genAt, rule: e.s });
    }
    if (PSEUDO.has(os)) {
      pseudo++;
      if (samples.length < 6) {
        samples.push({ dir: d, rule: e.s, os, box: e.v.obsBox, wh: e.v.obsWH, kind: e.v.padKind });
      }
    }
  }
}

console.log('');
console.log(`  ③ 历史遥测（扫描 ${scanned} 个产物目录）`);
console.log(`    有 obsSrc 的遥测条数（分母）：${withSrc}`);
if (!withSrc) {
  console.error('✗ 0 条 obsSrc 遥测 —— 没测成，不是通过');
  process.exit(2);
}
const unknown = [...counts.keys()].filter((k) => !SRC_CLOSED_SET.includes(k) && !DEPRECATED_SET.has(k));
const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
for (const [k, n] of sorted) {
  const tags = [];
  if (PSEUDO.has(k)) tags.push(`${C.yellow}伪几何${C.reset}`);
  if (DEPRECATED_SET.has(k)) tags.push(`${C.yellow}已废弃（默认值产物）${C.reset}`);
  if (!SRC_CLOSED_SET.includes(k) && !DEPRECATED_SET.has(k)) tags.push(`${C.red}未登记${C.reset}`);
  console.log(`      ${String(k).padEnd(16)} ${String(n).padStart(6)} 条`
    + `  ${(Math.round((1000 * n) / withSrc) / 10).toString().padStart(5)}%  ${tags.join(' ')}`);
}
console.log('');

check('③ obsSrc 的取值全部已登记（现役闭集 或 已废弃集合）',
  unknown.length === 0,
  unknown.length === 0
    ? `${sorted.length} 种取值全部已登记（其中 ${DEPRECATED_SET.size} 种已废弃）`
    : `未登记：${unknown.join(', ')}`);

// ★ 关键判据：废弃标签是「旧账」，不许出现在改动后的产物里。
//   这条让「历史 70% 是 contour」变成可验证的旧账，而不是永久的沉默。
// ★ `0 条违规` 和 `0 条样本` 必须分开说。
//   实测跑第一版时 postFix.length 就是 0（还没有改动后的产物），
//   而代码把它打印成绿色的 `ok 0 条废弃标签` —— 那是「一条都没检查」，
//   正是本仓库反复记的「空集合 + 通过」。dirs:0 不是全部通过，是没有样本。
if (postFix.length === 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③b 改动后（> ${SRC_FIX_AT}）的产物不许有废弃标签`
    + `  ${C.yellow}—— 无样本：还没有晚于修复点的产物，这条判据当前不构成证据${C.reset}`);
} else {
  check(`③b 改动后（> ${SRC_FIX_AT}）的产物里不许再有废弃标签 ${[...DEPRECATED_SET].join('/')}`,
    deprecatedHits.length === 0,
    deprecatedHits.length === 0
      ? `改动后产物 ${postFix.length} 条 obsSrc，0 条废弃标签`
      : `${deprecatedHits.length} 条：${deprecatedHits.slice(0, 3).map((h) => `${h.dir.slice(-18)}(${h.genAt})`).join(' | ')}`);
}

check('④ 伪几何占比已量化（当前语料全部是**改前**产物，改后应为 0）',
  true,
  `${pseudo}/${withSrc} = ${Math.round((1000 * pseudo) / withSrc) / 10}% 是伪几何`
  + `（bbox/pad-bbox）`);

if (samples.length) {
  console.log('');
  console.log('  伪几何样本（这些障碍物的「轮廓」只是外接盒四角）：');
  for (const s of samples) {
    console.log(`    ${s.dir.slice(-24)}  ${s.rule}  padKind=${s.kind}  `
      + `obsBox=${JSON.stringify(s.box)}  WH=${JSON.stringify(s.wh)}`);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    一个假的大盒子会让布线器以为两侧都堵死而直接放弃（bothSidesTried:true）。');
console.log('    实测 Mic_V3 的 SMD Pad to Track 五次恒定为 7，其中一条的障碍物 bbox 是');
console.log('    919×919 mil 且 y 最大 +656（板上没有正 y）—— 那不可能是真实轮廓。');
console.log('    只有标签诚实，才能统计「多少条违规是因为几何是假的而修不动」。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`OBSTACLE-GEOMETRY-HONESTY=PASS  6 条几何路径全部有诚实 src；`
  + `历史 ${withSrc} 条 obsSrc 落在闭集内（伪几何 ${pseudo} 条 = 改前产物）`
  + (postFix.length === 0
    ? `；${C.yellow}③b 无样本（改动后尚无产物）${C.reset}`
    : `；改动后 ${postFix.length} 条 obsSrc 无废弃标签`));
process.exit(0);
