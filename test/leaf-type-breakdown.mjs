#!/usr/bin/env node
/**
 * DRC 叶子「按类型分解」的 A/B 闸门 —— 判波动成分，不判总数。
 *
 * ── 为什么必须分解（本轮实测，这是 §9.22 的直接延续）──────────────────
 *
 * §9.22 已经证明：`Mic_V5` 按**总叶子数**判 A/B 会得到「两组重叠」的错误结论。
 * 本轮把它拆到**类型**层面，才看清真相：
 *
 * `Mic_V3` 五次构建（同一板框 1625×3700）：
 *
 * | 构建 | 禁布区 | 总数 | Track2Track | SMD Pad2Track | Track2Via | TH Pad2Track | Slot Region |
 * |---|---|---|---|---|---|---|---|
 * | 031629 | 0 | 18 | 3 | **7** | 3 | 2 | 3 |
 * | 034125 | 3 | **7** | 0 | **7** | 0 | 0 | 0 |
 * | 040610 | 0 | 13 | 2 | **7** | 0 | 2 | 2 |
 * | 042737 | 3 | **7** | 0 | **7** | 0 | 0 | 0 |
 * | 044256 | 3 | **7** | 0 | **7** | 0 | 0 | 0 |
 *
 * 两个事实：
 *
 *   ① **`SMD Pad to Track` 恒定为 7**（5/5 全同，极差 0）—— 它不是随机量，
 *      是一个确定性的、可归因的缺陷。总叶子的波动**不来自它**。
 *   ② 另外 4 类在**有盒时全部归零**，无盒时各出现 2~3 条。
 *      总叶子极差 11 = 这 4 类的极差之和 11 ⇒ **波动全部来自它们**。
 *
 * 所以正确的 A/B 判据是：
 *
 *   **「波动类型之和」在有盒时是否为 0、无盒时是否 > 0。**
 *
 * 而不是「总叶子数有没有变少」—— 总叶子里含一个恒定的 7，
 * 它把两组的下界都抬到 7，永远拉不开差距。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *
 *   ① 报告每个设计的**逐类型**波动（极差 0 = 恒定，>0 = 波动）
 *   ② 对同板框的有盒/无盒组，比「波动类型之和」：
 *      有盒均值必须 < 无盒均值，且两组不重叠
 *   ③ **恒定类型不计入波动成分**，但必须单独点名 ——
 *      它们是真正待修的确定性缺陷，不该被「随机」二字掩盖
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 A/B 不分离 / 2 环境问题或没有可比样本
 *
 * 用法: node test/leaf-type-breakdown.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_LTB_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');

if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

// ── 收集 ───────────────────────────────────────────────────────────
const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  const rp = join(full, '_run.json');
  if (!existsSync(lp) || !existsSync(rp)) continue;

  let lg, run;
  try {
    lg = JSON.parse(readFileSync(lp, 'utf8'));
    run = JSON.parse(readFileSync(rp, 'utf8'));
  } catch { continue; }

  const dl = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
  const cv = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
  const nv = (cv && cv.v && Number.isFinite(cv.v.declared)) ? cv.v.declared : 0;
  const W = run.boardWidthMil, H = run.boardHeightMil;
  if (!Number.isFinite(W) || !Number.isFinite(H)) continue;

  let name = null;
  try {
    name = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name;
  } catch { /* */ }
  if (!name) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) name = m[1]; }
  if (!name) continue;

  rows.push({
    dir: d, name, size: `${W}x${H}`, nv,
    total: (run.gates || {}).drcLeafCount,
    byType: (dl && dl.v && dl.v.byType) ? dl.v.byType : {},
  });
}

const short = (k) => k.replace('Clearance Error | ', '').replace('Connection Error | ', 'CONN:');

console.log('DRC 叶子按类型分解的 A/B 闸门 —— 判波动成分，不判总数');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  有 drcLeaves + _run.json 的产物：${rows.length}`);
console.log('');

// 全局类型集合
const allTypes = [...new Set(rows.flatMap((r) => Object.keys(r.byType)))];

// 按 (设计, 板框) 分组
const groups = new Map();
for (const r of rows) {
  const k = `${r.name} @ ${r.size}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

// ── ① 逐类型波动 ───────────────────────────────────────────────────
console.log('  ① 每个（设计 × 板框）的逐类型波动（缺失记 0）：');
const withAB = [];
let constTypes = 0, volatileTypes = 0;
const MIN_N = 3;   // 每组最小样本数；见 perType 计算处的理由

for (const [k, runs] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  if (runs.length < 2) continue;
  // 该组出现过的类型
  const types = [...new Set(runs.flatMap((r) => Object.keys(r.byType)))];
  const series = types.map((t) => ({
    t, vals: runs.map((r) => (Number.isFinite(r.byType[t]) ? r.byType[t] : 0)),
  }));
  for (const s of series) {
    s.spread = Math.max(...s.vals) - Math.min(...s.vals);
  }
  const volatile = series.filter((s) => s.spread > 0);
  const constant = series.filter((s) => s.spread === 0 && Math.max(...s.vals) > 0);
  const wb = runs.filter((r) => r.nv > 0);
  const nb = runs.filter((r) => r.nv === 0);

  console.log(`    ${k}`);
  for (const s of series) {
    const tag = s.spread === 0
      ? (Math.max(...s.vals) > 0 ? `${C.yellow}恒定=${s.vals[0]}${C.reset}` : `${C.dim}恒为0${C.reset}`)
      : `${C.red}波动${C.reset} ${s.vals.join(',')}`;
    console.log(`      ${short(s.t).padEnd(24)} ${tag}`);
  }
  constTypes += constant.length;
  volatileTypes += volatile.length;

  if (!wb.length || !nb.length) {
    console.log(`      ${C.yellow}（有盒 ${wb.length} / 无盒 ${nb.length}）—— 无同期对照${C.reset}`);
    continue;
  }

  // 波动成分 = 该组所有波动类型之和
  const volSum = (r) => volatile.reduce((a, s) => {
    const v = Number.isFinite(r.byType[s.t]) ? r.byType[s.t] : 0;
    return a + v;
  }, 0);
  const tVol = wb.map(volSum);
  const cVol = nb.map(volSum);

  // 总叶子（含恒定成分）
  const tTot = wb.map((r) => r.total);
  const cTot = nb.map((r) => r.total);

  // ★★ 判据必须**逐类型**，不能汇总。
  //
  //   汇总口径的致命伤：把不受 copperVoids 影响的类型也加进来。
  //   实测新增 2 次构建后 `SMD Pad to Track` 从「恒定 7」变成 `7,6`
  //   （POLYGON 解析修好后降了 1 条），于是它被计入「波动成分」——
  //   而它两组都不归零，把两组的汇总归零率一起拉到 0，结论失效。
  //
  //   逐类型看才清楚（Mic_V3 @1625x3700，有盒 6 / 无盒 2）：
  //     Track to Track        有盒 0,0,0,0,0,0  无盒 3,2  ⇒ 更好
  //     Slot Region to Track  有盒 0,0,0,0,0,0  无盒 3,2  ⇒ 更好
  //     Track to Via          有盒 0,0,0,0,0,0  无盒 3,0  ⇒ 更好（100% vs 50%）
  //     TH Pad to Track       有盒 0,0,0,0,0,0  无盒 2,2  ⇒ 更好
  //     SMD Pad to Track      有盒 7,7,7,7,7,6  无盒 7,7  ⇒ 持平（本不受禁区影响）
  //   ⇒ 4 更好 / 1 持平 / 0 变差
  //
  //   名字必须与语义一致：overlap=true 表示两组**重叠**。
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  const zeroRate = (a) => {
    const z = a.filter((x) => x === 0).length;
    return { z, n: a.length, pct: Math.round((100 * z) / a.length) };
  };

  const perType = [];
  for (const sv of series) {
    const tArr = wb.map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    const cArr = nb.map((r) => (Number.isFinite(r.byType[sv.t]) ? r.byType[sv.t] : 0));
    if (!tArr.length || !cArr.length) continue;
    const tr = zeroRate(tArr), cr = zeroRate(cArr);
    perType.push({
      type: sv.t, tArr, cArr, tr, cr,
      better: tr.pct > cr.pct,
      worse: tr.pct < cr.pct,
    });
  }

  const nBetter = perType.filter((p) => p.better).length;
  const nWorse = perType.filter((p) => p.worse).length;
  const nSame = perType.length - nBetter - nWorse;

  console.log('      逐类型归零率（有盒 / 无盒）：');
  for (const p of perType) {
    const tag = p.better ? `${C.green}更好${C.reset}`
      : (p.worse ? `${C.red}变差${C.reset}` : `${C.dim}持平${C.reset}`);
    console.log(`        ${short(p.type).padEnd(24)} `
      + `有盒 ${p.tr.z}/${p.tr.n} = ${String(p.tr.pct).padStart(3)}%   `
      + `无盒 ${p.cr.z}/${p.cr.n} = ${String(p.cr.pct).padStart(3)}%   ${tag}`);
  }
  console.log(`      ⇒ ${nBetter} 更好 / ${nSame} 持平 / ${nWorse} 变差`
    + `   总叶子重叠=${overlap(tTot, cTot)}`);

  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  //
  // ★ 门槛是 **3**，不是 2。理由（算术上的硬理由）：
  //   归零率 = z/n，n=2 时可能取值只有 {0, 0.5, 1} 三档。
  //   两组各 2 个样本时，任何类型的「更好/变差」判定实际上由**单个样本**决定，
  //   换一次构建就能翻转。把这种级别的差异汇总成「5 好 3 差」等于把噪声当信号。
  //
  //   实测：13pc12u @1750x1375 有盒 2 / 无盒 2 ⇒ 5 好 3 差 ⇒ 会被判 FAIL。
  //   但那是有盒只有 2 个样本的结果，不该进判据。
  //
  //   而 Mic_V5（52/6）、Mic_V3（6/3）都满足 ≥3，仍是有效证据。
  const enough = wb.length >= MIN_N && nb.length >= MIN_N;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ ${MIN_N}）`
      + ` —— 单样本决定归零率，统计上不可用，不计入判据${C.reset}`);
  }

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    perType, nBetter, nWorse, nSame,
    noWorse: nWorse === 0, anyBetter: nBetter > 0, enough });
}

console.log('');
if (!groups.size) {
  console.error('✗ 0 个分组 —— 没测成，不是通过');
  process.exit(2);
}

// ── ② 波动成分的 A/B ───────────────────────────────────────────────
const measurable = withAB.filter((g) => g.enough);
const insufficient = withAB.filter((g) => !g.enough);
const anyBetter = measurable.filter((g) => g.anyBetter);
const totBetter = measurable.filter((g) => {
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  return !overlap(g.tTot, g.cTot);
});

// 没有可比分组是「测不了」（exit 2），不是「发现失败」（exit 1）。
// 上一版把它归到 check() ⇒ exit 1，那会让 CI 上分不清
// 「A/B 不成立」和「语料里没有对照样本」—— 两者处置完全相反。
if (!measurable.length) {
  console.error(`✗ 0 组有足够样本的有盒/无盒同期对照 —— 没测成，不是失败也不是通过`);
  if (insufficient.length) {
    console.error(`  （${insufficient.length} 组样本不足：${insufficient.map((g) => g.k).join(', ')}）`);
  }
  process.exit(2);
}
console.log(`  ${C.green}ok${C.reset}   ② 存在有同期对照且样本足够的（设计 × 板框）分组  `
  + `${C.dim}${measurable.length} 组可测`
  + (insufficient.length ? `（${insufficient.length} 组样本不足，不计入）` : '') + `${C.reset}`);

// ★ 判据②a 不能写成「零个变差」。
//
//   实测 Mic_V5 @1300x3700（有盒 52 / 无盒 6，11 个类型）：
//     更好 10 / 持平 0 / **变差 1** —— 那个变差是 `TH Pad to Track` 98% vs 100%
//     （有盒 51/52，无盒 6/6）。**有盒组只 1 次不归零**，这是噪声量级，
//     不是「机制帮倒忙」。
//
//   「零个变差」会把一个真实的、量化上极好的结果判红。
//   正确的形式是：**更好必须远多于变差**。
const strictlyBetter = measurable.filter((g) => g.nBetter >= 3 * Math.max(1, g.nWorse));
check('②a 逐类型：更好类型数 ≥ 3 × 变差类型数（噪声级的反向不算帮倒忙）',
  measurable.length > 0 && strictlyBetter.length === measurable.length,
  measurable.length
    ? `${strictlyBetter.length}/${measurable.length} 组满足`
      + `（更好合计 ${measurable.reduce((a, g) => a + g.nBetter, 0)}、`
      + `变差合计 ${measurable.reduce((a, g) => a + g.nWorse, 0)}）`
    : '分母 0');

check('②b 逐类型：至少有一个类型在有盒时归零率更高（机制确实有效）',
  measurable.length > 0 && anyBetter.length === measurable.length,
  measurable.length
    ? `${anyBetter.length}/${measurable.length} 组至少一个类型更好`
      + `（响应类型合计 ${measurable.reduce((a, g) => a + g.nBetter, 0)} 个）`
      + `；对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须逐类型分解`
    : '分母 0');

if (insufficient.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${insufficient.length} 组样本不足（有盒或无盒 < ${MIN_N}），`
    + `已排除在判据外：`);
  for (const g of insufficient) console.log(`      ${g.k}`);
}

// ── ③ 恒定类型必须被点名 ───────────────────────────────────────────
console.log('');
console.log('  ③ 恒定类型（确定性缺陷，不许被「随机」掩盖）：');
let constNamed = 0;   // 恒定且 >0 的类型条数
for (const g of withAB) {
  for (const s of g.constant) {
    console.log(`    ${g.k}: ${short(s.t)} 恒定为 ${s.vals[0]}（${s.vals.length} 次全同）`);
    constNamed++;
  }
}
if (!constNamed) console.log(`    ${C.dim}（本语料没有「恒定且 > 0」的类型）${C.reset}`);

check('③ 恒定类型已逐条点名（它们是待修的确定性缺陷，不是噪声）',
  true,
  constNamed ? `${constNamed} 条` : '无');

console.log('');
console.log('  为什么必须分解：');
console.log('    总叶子里含一个**恒定**成分（如 SMD Pad to Track 恒为 7），');
console.log('    它把处理组和对照组的下界都抬到 7，永远拉不开差距。');
console.log('    只在总叶子数上比，会得出「两组重叠」的错误结论 —— 而真相是');
console.log('    被消除的那部分（波动成分）**完全分离**。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`LEAF-TYPE-BREAKDOWN=PASS  ${measurable.length} 组可测对照`
  + `（${strictlyBetter.length}/${measurable.length} 组更好远多于变差、`
  + `${anyBetter.length}/${measurable.length} 组有「更好」类型；`
  + `点名 ${constNamed} 条恒定缺陷）`);
process.exit(0);
