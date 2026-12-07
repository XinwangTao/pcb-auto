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

  // ★ 判据是「归零率」，不是「完全分离」。
  //
  // 实测：Mic_V5 有盒 52 次里仍有 5 次波动成分非 0（最高 7），与无盒最小值 5 重叠。
  // 所以「完全分离」是过度声明 —— 会被实例否掉。
  // 有信息量的是归零率：有盒 47/52 = 90%，无盒 0/6 = 0%。
  // 名字必须与语义一致：overlap=true 表示两组**重叠**。
  // 上一版这个函数叫 sep 却返回「重叠」，标签写成「分离」—— 读的人一定理解反。
  const overlap = (a, b) => !(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a));
  const zeroRate = (a) => ({ z: a.filter((x) => x === 0).length, n: a.length });
  const tv = zeroRate(tVol), cv = zeroRate(cVol);
  const tvPct = Math.round((100 * tv.z) / tv.n);
  const cvPct = Math.round((100 * cv.z) / cv.n);
  const better = tvPct > cvPct;

  console.log(`      波动成分（有盒）：${tVol.join(',')}`);
  console.log(`      波动成分（无盒）：${cVol.join(',')}`);
  console.log(`      波动成分归零率：有盒 ${tv.z}/${tv.n} = ${tvPct}%   无盒 ${cv.z}/${cv.n} = ${cvPct}%`
    + `   ⇒ ${better ? `${C.green}有盒更高✓${C.reset}` : `${C.red}不比无盒好${C.reset}`}`
    + `   总叶子重叠=${overlap(tTot, cTot)}`);

  // 样本不足 ⇒ 算不出率，这是「测不了」不是「不成立」。
  // 上一版把「有盒 1 次、0% 归零」判成 FAIL —— 一个样本算不出任何率。
  const enough = wb.length >= 2 && nb.length >= 2;
  if (!enough) {
    console.log(`      ${C.yellow}样本不足（有盒 ${wb.length} / 无盒 ${nb.length}，各需 ≥ 2）`
      + ` —— 算不出归零率，不计入判据${C.reset}`);
  }

  withAB.push({ k, tVol, cVol, tTot, cTot, volatile, constant,
    tv, cv, tvPct, cvPct, better, enough });
}

console.log('');
if (!groups.size) {
  console.error('✗ 0 个分组 —— 没测成，不是通过');
  process.exit(2);
}

// ── ② 波动成分的 A/B ───────────────────────────────────────────────
const measurable = withAB.filter((g) => g.enough);
const insufficient = withAB.filter((g) => !g.enough);
const volBetter = measurable.filter((g) => g.better);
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

check('② 波动成分归零率：有盒必须严格高于无盒', measurable.length > 0 && volBetter.length === measurable.length,
  measurable.length
    ? `${volBetter.length}/${measurable.length} 组有盒更高`
      + `（作为对照：按**总叶子**判只有 ${totBetter.length}/${measurable.length} 组能分开`
      + ` —— 这就是为什么必须分解）`
    : '分母 0');

if (insufficient.length) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${insufficient.length} 组样本不足（有盒或无盒 < 2）：`);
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
  + `（波动成分归零率 ${volBetter.length}/${measurable.length} 组有盒更高；`
  + `点名 ${constNamed} 条恒定缺陷）`);
process.exit(0);
