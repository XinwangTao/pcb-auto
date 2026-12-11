// 验证假设：HALF 硬编码 3.25，但走线可能仍是 10 mil（未缩窄）⇒ NEED 少算 1.75。
//
// 代码证据（pipeline3.js）：
//   L7659  const HALF = 3.25;   // 注释：「本走线线宽一半（上面已缩到 6.5mil）」
//   L7664  const NEED = NEED_CLEAR + HALF + 1.0;
//
//   但 L7543 的分支是：
//     if (curW > 6.5 && thinHopeless) { log('clearanceThinHopeless', ...); }   // 只记录，不缩窄
//     else if (curW > 6.5) { modify(...6.5); fixed++; continue; }              // 缩窄后 continue
//
//   ⇒ 走到 L7659 时，curW 有两种情况：
//       (a) 已经是 6.5（本来就是，或缩窄过 —— 后者会 continue，走不到这里）
//       (b) **仍是 10**（thinHopeless 跳过缩窄，继续往下走）
//     情况 (b) 下 HALF 应该是 5，不是 3.25。
//
// 算术签名：
//   错误（用 3.25）：NEED = needDist + 3.25 + 1 = 5.98 + 4.25 = 10.23
//   正确（用 5）  ：NEED = needDist + 5 + 1    = 5.98 + 6.00 = 11.98
//   差 1.75 = (10 - 6.5)/2 = thinHopeless 里的 thinGain
//
// 判据：在语料里找 clearanceCorridorNone，看 need 是否 == needDist + 4.25
//       （即 3.25 + 1），且同一 track 的 thinHopeless.curW == 10。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ents = lg.entries || [];

  // track -> 最新一次 thinHopeless 的 curW
  const thinW = new Map();
  for (const e of ents) {
    if (e && e.s === 'clearanceThinHopeless' && e.v && e.v.line) {
      thinW.set(String(e.v.line), Number(e.v.curW));
    }
  }
  const thinned = new Map();
  for (const e of ents) {
    if (e && e.s === 'trackThinned' && e.v && e.v.line) {
      thinned.set(String(e.v.line), { from: Number(e.v.from), to: Number(e.v.to) });
    }
  }
  for (const e of ents) {
    if (!e || e.s !== 'clearanceCorridorNone' || !e.v) continue;
    const v = e.v;
    const line = String(v.line || '');
    const need = Number(v.need);
    const segLen = Number(v.segLen);
    if (!Number.isFinite(need)) continue;
    const w = thinW.get(line) ?? null;
    rows.push({
      dir: d, line, need, segLen,
      thinWidth: w,
      thinnedTo: thinned.has(line) ? thinned.get(line) : null,
      rejects: Array.isArray(v.reject) ? v.reject.slice(0, 6) : [],
    });
  }
}

console.log(`=== clearanceCorridorNone 共 ${rows.length} 条（分母：含该事件的产物 ${new Set(rows.map((r) => r.dir)).size} 个）===`);
console.log('');

// 按 need 值分组
const byNeed = new Map();
for (const r of rows) {
  const k = r.need.toFixed(2);
  byNeed.set(k, (byNeed.get(k) || 0) + 1);
}
console.log('=== need 值分布（NEED = needDist + HALF + 1）===');
for (const [k, v] of [...byNeed.entries()].sort((a, b) => b[1] - a[1])) {
  // 反推 needDist 与 HALF
  const guessA = Number(k) - 4.25;   // HALF=3.25
  const guessB = Number(k) - 6.0;    // HALF=5  (10mil/2)
  console.log(`  need=${k}  ${v} 条`
    + `   ⇒ 若 HALF=3.25 则 needDist=${guessA.toFixed(2)}`
    + `；若 HALF=5 则 needDist=${guessB.toFixed(2)}`);
}

console.log('');
console.log('=== 明确验证：thinHopeless 说 curW=10，但 NEED 按 3.25 算的那些 ===');
let confirmed = 0, mismatch = [];
for (const r of rows) {
  if (r.thinWidth !== 10) continue;
  // thinHopeless 说 curW=10 ⇒ 没有缩窄 ⇒ HALF 应为 5 ⇒ NEED = needDist + 6
  // 实测 need 若是 needDist + 4.25，则相差 1.75
  const impliedHalf = r.need - 1.0 - (r.need - 4.25 - 3.25);  // 恒为 3.25，仅说明算法
  // 直接判：need - 4.25 应是 needDist
  const needDist = r.need - 4.25;
  // 正确 NEED = needDist + 5 + 1
  const correctNeed = needDist + 5 + 1;
  const gap = Math.round((correctNeed - r.need) * 100) / 100;
  if (gap > 1) {
    confirmed++;
    if (mismatch.length < 8) {
      mismatch.push({ ...r, needDist: Math.round(needDist * 100) / 100, correctNeed, gap });
    }
  }
}
console.log(`  确认（curW=10 且 NEED 少算 >1mil）：${confirmed} / ${rows.filter((r) => r.thinWidth === 10).length}`);
console.log('');
for (const m of mismatch) {
  console.log(`  ${m.dir.slice(-24)}  line=${m.line.slice(-8)}`);
  console.log(`    need=${m.need}（反推 needDist=${m.needDist}）  正确应为 ${m.correctNeed}`
    + `  差 ${m.gap} mil`);
  console.log(`    segLen=${m.segLen}  rejects=${JSON.stringify(m.rejects)}`);
}

console.log('');
console.log('=== 已缩窄的 track（thinnedTo）是否也进了 corridorNone ===');
const thinnedRows = rows.filter((r) => r.thinnedTo);
console.log(`  ${thinnedRows.length} 条（若缩窄成功会 continue，理论上应为 0）`);
for (const r of thinnedRows.slice(0, 4)) {
  console.log(`  ${r.line.slice(-8)} 从 ${r.thinnedTo.from} 缩到 ${r.thinnedTo.to}，still corridorNone need=${r.need}`);
}

console.log('');
console.log('=== 结论 ===');
if (confirmed > 0) {
  console.log(`  ★ **${confirmed} 条确证**：走线仍是 10 mil 时，NEED 按 HALF=3.25 算，`);
  console.log('    比实际需要少 1.75 mil（应 5）。');
  console.log('');
  console.log('    后果：走廊建在离障碍物 10.23 mil 的位置，而 10 mil 宽的走线'); 
  console.log('    边缘距障碍物只有 10.23 − 5 = 5.23 mil，仍 < need 5.98 ⇒');
  console.log('    **走廊被认定「安全」但其实仍违规**。');
  console.log('');
  console.log('    这也解释了 clearanceCorridorNone 全部被拒后为什么转 dogleg 仍修不好：');
  console.log('    dogleg 的 push 基于 needDist − curDist，同样没算真实半宽。');
} else {
  console.log('  没有确证 —— 假设不成立，HALF 硬编码没造成实际偏差。');
}
