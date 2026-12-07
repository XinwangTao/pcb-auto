#!/usr/bin/env node
/**
 * DRC 叶子「不稳定性」闸门 —— 叶子数是测出来的随机量，不是设计的属性。
 *
 * ── 为什么需要（本轮实测，这是一个会误导所有归因的坑）──────────────
 *
 * 同一个设计、同一段代码、同一块板框，连着构建两次：
 *
 * | 构建 | DRC 叶子 | `SMD Pad to Track` 的位置 |
 * |---|---|---|
 * | 2026-12-08T03:16 | 18 | (675,−207) (678,−209) (682,−210) (146,−2449) (146,−2449) (138,−2698) (162,−2700) |
 * | 2026-12-08T03:41 | **7** | (617,−231) (126,−2449) (126,−2449) (111,−2440) (111,−2441) (111,−2440) (110,−2446) |
 *
 * 两次的 `SMD Pad to Track` **都是 7 条，但位置集合完全不相交（相同位置 0 个）**。
 *
 * 这意味着：
 *   ① 叶子数是一个**随机变量**，不是设计的确定性属性；
 *   ② 「我把叶子从 N 降到 M」这句话，如果 N 和 M 来自不同的单次构建，
 *      就**可能只是骰子不同**，而不是真的修好了什么；
 *   ③ 本仓库 AGENTS.md 早就记着「布线是非确定性的」，但**没有任何量具
 *      量化过它** —— 于是每一句「改善」都建立在沙子上。
 *
 * 这是本 session 反复踩的错误类（正确动作 + 错误归因）的**测量层根因**：
 * 我们一直在用单次样本做因果推断。
 *
 * ── 这条闸门查什么 ─────────────────────────────────────────────────
 *
 * 对**每个有多次构建的设计**，读每次构建的 DRC 叶子数，算出：
 *   · 最小值 / 最大值 / 极差
 *   · 不同叶子数出现的次数
 * 然后：
 *
 *   ① 报告每个设计的波动幅度（作为「任何 N→M 声明必须带重复次数」的依据）
 *   ② **flag** 那些「只有单次构建」的设计 —— 它们上面的任何改善声明都不可信
 *   ③ 用声明式基线登记「已知高波动的设计」，新出现的高波动 → exit 1
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现未登记的高波动 / 2 环境问题或没有样本
 *
 * 用法: node test/drc-leaf-variance.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_VAR_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const BASELINE = join(ROOT, 'docs', 'LEAF-VARIANCE.json');

// 极差超过这个值就算「高波动」，必须在基线里登记。
// 依据实测（2026-12-07T20:2x）：23 个多次构建 Designs 的极差中位数 4、
// 最大 351；20 落在明显异常的下沿（远高于中位，又不至于漏掉中等波动）。
const HIGH_SPREAD = 20;

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}

function loadBaseline() {
  if (!existsSync(BASELINE)) {
    console.error(`环境问题：缺 ${BASELINE} —— 读不到基线 ⇒ 没测成，不是通过`);
    process.exit(2);
  }
  try {
    return (JSON.parse(readFileSync(BASELINE, 'utf8')).known) || {};
  } catch (e) {
    console.error(`环境问题：基线读不动（${String(e && e.message).split('\n')[0]}）`);
    process.exit(2);
  }
}

// ── 收集每个设计每次构建的叶子数 ──────────────────────────────────
const byDesign = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }

  let name = null;
  try {
    name = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name;
  } catch { /* 无快照 */ }
  if (!name) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) name = m[1]; }
  if (!name) continue;

  // 叶子数：优先 _run.json.gates.drcLeafCount（0 是合法值）
  let leaves = null;
  let at = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    if (Number.isFinite(r.gates && r.gates.drcLeafCount)) leaves = r.gates.drcLeafCount;
    at = r.generatedAt || null;
  } catch { /* 无 _run.json */ }

  if (leaves === null) {
    // 退路：_log.json 的 drcLeaves 事件（注意：只在 >0 时才有）
    try {
      const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
      const e = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
      if (e && e.v) {
        const sum = Object.values(e.v.byType || {}).reduce((a, b) => a + b, 0);
        leaves = sum;
      } else {
        // 没有 drcLeaves 事件 = 0 条叶子（事件只在 >0 时发出）
        leaves = 0;
      }
    } catch { continue; }
  }

  // 板框：--check-claim 必须能按板框限定范围。
  //
  // 实测：Mic_V3 的构建跨 1300×3700 / 1625×4625 / 1625×3700 三种板框，
  // 把它们合并成一个「范围 [7, 62]」后，任何改善声明都会被判不成立 ——
  // 而固定到 1625×3700 后，有盒 [7,7,7] vs 无盒 [33,18,13] **完全不重叠**。
  // 板框不同 ⇒ 布局空间不同 ⇒ 叶子数不可比。
  let W = null, H = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    W = r.boardWidthMil; H = r.boardHeightMil;
  } catch { /* 无 _run.json */ }

  if (!byDesign.has(name)) byDesign.set(name, []);
  byDesign.get(name).push({ dir: d, leaves, at, W, H });
}

console.log('DRC 叶子不稳定性闸门 —— 叶子数是随机量，不是设计的属性');
console.log('='.repeat(84));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  有叶子数可读的设计：${byDesign.size}`);
console.log('');

if (!byDesign.size) {
  console.error('✗ 0 个设计有可读的叶子数 —— 没测成，不是通过');
  process.exit(2);
}

// ── 统计 ───────────────────────────────────────────────────────────
const stats = [];
for (const [name, runs] of byDesign) {
  runs.sort((a, b) => a.dir.localeCompare(b.dir));
  const counts = runs.map((r) => r.leaves);
  const uniqCounts = [...new Set(counts)].sort((a, b) => a - b);
  stats.push({
    name, n: runs.length,
    min: Math.min(...counts), max: Math.max(...counts),
    spread: Math.max(...counts) - Math.min(...counts),
    uniqCounts, counts, runs,
  });
}
stats.sort((a, b) => b.spread - a.spread);

const multi = stats.filter((s) => s.n >= 2);
const single = stats.filter((s) => s.n === 1);

console.log(`  多次构建的设计：${multi.length}（可算波动）`);
console.log(`  单次构建的设计：${single.length}（**算不出波动** —— 上面的任何改善声明都不可复核）`);
console.log('');

console.log(`  波动最大的 ${Math.min(30, multi.length)} 个设计（共 ${multi.length} 个多次构建）：`);
console.log('  ' + '设计'.padEnd(34) + '次数'.padEnd(6) + '范围'.padEnd(12) + '极差'.padEnd(6) + '出现过的值');
console.log('  ' + '-'.repeat(84));
for (const s of multi.slice(0, 30)) {
  const flag = s.spread >= HIGH_SPREAD ? `${C.red}★${C.reset}` : '';
  console.log('  ' + String(s.name).slice(0, 32).padEnd(34)
    + String(s.n).padEnd(6)
    + `${s.min}~${s.max}`.padEnd(12)
    + String(s.spread).padEnd(6)
    + s.uniqCounts.slice(0, 8).join(',') + flag);
}
console.log('');

// 有「归零」构建的设计 —— 它们本来就能通过
const reachZero = multi.filter((s) => s.min === 0);
console.log(`  多次构建里**至少有一次叶子=0** 的设计：${reachZero.length} / ${multi.length}`);
if (reachZero.length) {
  console.log('  （这些设计能下单，只是不是每次都行 —— 这是重试阶梯有效的依据）');
  for (const s of reachZero.slice(0, 10)) {
    const zeros = s.counts.filter((c) => c === 0).length;
    const rate = ((zeros / s.n) * 100).toFixed(0);
    console.log(`    ${String(s.name).slice(0, 36).padEnd(38)}`
      + ` 叶子0 出现 ${zeros}/${s.n} = ${rate}%`);
  }
}
console.log('');

// ── 判据 ───────────────────────────────────────────────────────────
const baseline = loadBaseline();
const high = multi.filter((s) => s.spread >= HIGH_SPREAD);
const undeclared = high.filter((s) => !baseline[s.name]);
const stale = Object.keys(baseline).filter((n) => {
  const s = multi.find((x) => x.name === n);
  return !s || s.spread < HIGH_SPREAD;
});

let fails = 0;

if (high.length && undeclared.length) {
  console.log(`  ${C.red}FAIL${C.reset} ① 极差 ≥ ${HIGH_SPREAD} 的设计必须在 docs/LEAF-VARIANCE.json 登记`
    + `  — ${undeclared.length} 个未登记：`
    + undeclared.slice(0, 5).map((s) => `${s.name}(${s.min}~${s.max})`).join(', '));
  fails++;
} else {
  console.log(`  ${C.green}ok${C.reset}   ① 极差 ≥ ${HIGH_SPREAD} 的设计：${high.length} 个，全部已登记`);
}

if (stale.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ② 基线里 ${stale.length} 项极差已 < ${HIGH_SPREAD} 或不再有多次构建 —— 请缩小：${stale.slice(0, 4).join(', ')}`);
} else {
  console.log(`  ${C.green}ok${C.reset}   ② 基线无过期项`);
}

if (single.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③ ${single.length} 个设计只有单次构建 —— 它们的叶子数**不代表稳定值**，`
    + `任何「改善/恶化」声明都不可复核。`);
}

// ── --check-claim：核心用途 ────────────────────────────────────────
//
// 用法：node test/drc-leaf-variance.mjs --check-claim <设计名> <旧叶子> <新叶子>
//
// 判据：若新值落在该设计自己的波动范围内，则这个「改善」不成立 ——
// 那不是改动带来的，是骰子。
// ── --ab-claim：真正的 A/B ─────────────────────────────────────────
//
// 用法：node test/drc-leaf-variance.mjs --ab-claim <设计名> [WxH]
//
// 用 `_copperVoids` 遥测自动分组（declared > 0 = 处理组，= 0 = 对照组），
// 比较两组的叶子分布是否**分离**。
//
// 为什么必须有这个模式：`--check-claim` 把新值与「全部历史值」比，
// 而「全部历史值」里本来就有处理组自己的值 —— 于是处理组的值必然「在范围内」，
// 任何改善都会被判不成立。实测就是这样：
//   Mic_V3 @1625x3700 有盒 [7,7,7] vs 无盒 [33,18,13]
//   --check-claim 看到的范围是 [7,33]（两组混在一起）⇒ 判不成立（错）
//   --ab-claim    看到 7 < 13 ⇒ 分离 ⇒ 成立（对）
{
  const ai = process.argv.indexOf('--ab-claim');
  if (ai > 0) {
    const [name, sizeArg] = process.argv.slice(ai + 1, ai + 3);

    // 重新扫一遍，带 _copperVoids 声明数
    const runsWithVoid = [];
    for (const d of readdirSync(OUT)) {
      if (d.startsWith('_') || d === 'latest') continue;
      const full = join(OUT, d);
      try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
      let nm = null;
      try { nm = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name; } catch { /* */ }
      if (!nm) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) nm = m[1]; }
      if (nm !== name) continue;

      let W = null, H = null, leaves = null;
      try {
        const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
        W = r.boardWidthMil; H = r.boardHeightMil;
        leaves = (r.gates || {}).drcLeafCount;
      } catch { continue; }
      if (!Number.isFinite(leaves)) continue;

      let nv = 0;
      try {
        const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
        const e = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
        if (e && e.v && Number.isFinite(e.v.declared)) nv = e.v.declared;
      } catch { /* 无遥测 = 0 */ }

      if (sizeArg && `${W}x${H}` !== sizeArg) continue;
      runsWithVoid.push({ dir: d, nv, leaves, size: `${W}x${H}` });
    }

    console.log('');
    console.log(`── A/B：${name}${sizeArg ? ` @ ${sizeArg}` : ''} ──`);
    if (!runsWithVoid.length) {
      console.error(`✗ ${name} 没有可读的构建 —— 无法比对`);
      process.exit(2);
    }
    const sizes = [...new Set(runsWithVoid.map((r) => r.size))].sort();
    if (!sizeArg && sizes.length > 1) {
      console.error(`✗ 该设计有 ${sizes.length} 种板框：${sizes.join(', ')}`);
      console.error('  板框不同则布局空间不同，叶子数不可比。请指定：--ab-claim <设计> <WxH>');
      process.exit(2);
    }

    const treat = runsWithVoid.filter((r) => r.nv > 0).map((r) => r.leaves).sort((a, b) => a - b);
    const ctrl = runsWithVoid.filter((r) => r.nv === 0).map((r) => r.leaves).sort((a, b) => a - b);

    console.log(`  处理组（有 _copperVoids）${treat.length} 次：${treat.join(',') || '（无）'}`);
    console.log(`  对照组（无 _copperVoids）${ctrl.length} 次：${ctrl.join(',') || '（无）'}`);

    if (treat.length < 2 || ctrl.length < 2) {
      console.error('');
      console.error(`✗ 样本不足（处理组 ${treat.length} / 对照组 ${ctrl.length}，各需 ≥ 2）`);
      console.error('  这**不是**「没改善」，是「算不出来」—— 不许当结论用。');
      process.exit(2);
    }

    const tMin = treat[0], tMax = treat[treat.length - 1];
    const cMin = ctrl[0], cMax = ctrl[ctrl.length - 1];
    const overlap = !(tMax < cMin || cMax < tMin);

    console.log('');
    console.log(`  处理组范围 [${tMin}, ${tMax}]`);
    console.log(`  对照组范围 [${cMin}, ${cMax}]`);
    if (!overlap) {
      console.log(`  ⇒ **两组不重叠**（${tMax < cMin ? `处理组最大 ${tMax} < 对照组最小 ${cMin}` : `对照组最大 ${cMax} < 处理组最小 ${tMin}`}）`);
      console.log('  ✓ 分离成立 —— 可以作为改动有效的证据');
      process.exit(0);
    }
    console.error(`  ✗ 两组**重叠**于 [${Math.max(tMin, cMin)}, ${Math.min(tMax, cMax)}]`);
    console.error('    重叠 ⇒ 不能归因为改动，可能只是骰子。');
    process.exit(1);
  }
}

{
  const ai = process.argv.indexOf('--check-claim');
  if (ai > 0) {
    const [name, oldN, newN, sizeArg] = process.argv.slice(ai + 1, ai + 5);
    console.log('');
    console.log(`── 检查改善声明：${name}  ${oldN} → ${newN}`
      + `${sizeArg ? `  @ ${sizeArg}` : ''} ──`);

    const allRuns = byDesign.get(name);
    if (!allRuns) {
      console.error(`✗ 没有设计叫「${name}」的构建记录 —— 无法核对，不是通过`);
      process.exit(2);
    }

    // 该设计涉及哪些板框
    const sizes = [...new Set(allRuns.map((r) => `${r.W}x${r.H}`))].sort();

    let runs = allRuns;
    if (sizeArg) {
      runs = allRuns.filter((r) => `${r.W}x${r.H}` === sizeArg);
      if (!runs.length) {
        console.error(`✗ ${name} 没有板框 ${sizeArg} 的构建（现有：${sizes.join(', ')}）`);
        process.exit(2);
      }
    } else if (sizes.length > 1) {
      // ★ 关键：范围会被板框污染时，拒绝给结论
      console.error(`✗ ${name} 有 ${sizes.length} 种板框的构建：${sizes.join(', ')}`);
      console.error('  把它们合并成一个波动范围是**错的** —— 板框不同，布局空间不同，');
      console.error('  叶子数不可比。合并后的宽范围会让任何改善声明都被判「不成立」。');
      console.error('  请指定板框：--check-claim <设计> <旧> <新> <WxH>');
      process.exit(2);
    }

    const counts = runs.map((r) => r.leaves).sort((a, b) => a - b);
    if (counts.length < 2) {
      console.error(`✗ ${sizeArg || ''} 只有 ${counts.length} 次构建 —— 算不出波动范围`);
      process.exit(2);
    }
    const lo = counts[0], hi = counts[counts.length - 1];
    const uniq = [...new Set(counts)];
    const nNew = Number(newN);
    const inRange = nNew >= lo && nNew <= hi;
    console.log(`  ${counts.length} 次构建的叶子范围：[${lo}, ${hi}]（出现过的值 ${uniq.join(',')}）`);
    console.log(`  新值 ${nNew} ${inRange ? '**落在范围内**' : '在范围外'}`);
    if (inRange) {
      console.error('  ✗ 这个「改善」不成立 —— 新值本来就在该设计的波动范围内。');
      console.error('    要证明改动有效，需要多次重复构建取分布，或证明新值突破了下界。');
      process.exit(1);
    }
    console.log('  ✓ 新值突破了历史波动范围 —— 可以作为改善证据');
    console.log('');
    console.log('  ⚠ 注意本模式的职责边界：它问的是「这个新值在该设计历史上常不常见」，');
    console.log('    不是「改动是否有效」。若该设计有处理组/对照组两组构建，');
    console.log('    请用 --ab-claim 直接比两组分布。');
    process.exit(0);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    实测同一设计两次构建：SMD Pad to Track 都是 7 条，但位置集合**完全不相交**。');
console.log('    所以「叶子从 18 降到 7」这句话，如果两次来自不同单次构建，可能只是骰子不同。');
console.log('    这条闸门给每个设计报出它自己的波动范围 —— 让每一句改善声明都能被复核。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`DrcLeafVariance=PASS  ${multi.length} 个多次构建的设计`
  + `（${high.length} 个极差 ≥ ${HIGH_SPREAD} 已登记，${reachZero.length} 个曾达到叶子 0）`);
process.exit(0);
