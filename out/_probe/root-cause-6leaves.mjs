// 6 条叶子的根因：不是净距问题，是**拓扑**问题。
//
// 探针数据（r32-tracks.json，Mic_V3 070557）：
//   76de0e84f7d76907  (136.0645,-2461.8375) -> (126.222,-2451.995)   端距 16.01 / 6.17
//   ffd12c1113f41fe3  (108.5055,-2442.1525) -> (110.474,-2440.184)   端距  2.5  / 0.53
//   b4dc6dfcb75e629a  (122.285,-2451.995)   -> (110.474,-2440.184)   端距  6.17 / 0.53
//   e6546e719459e8fd  (108.5055,-2456.1368) -> (108.5055,-2442.1525) 端距 10.61 / 2.5
//
// 共享端点：
//   f41fe3 & 59e8fd 交于 (108.51, -2442.15)
//   f41fe3 & 5e629a 交于 (110.47, -2440.18)   ← 这个点距 GND 焊盘只有 0.53 mil
//
// ⇒ 两条 5V 走线在一个**距焊盘 0.53 mil** 的结点汇合。
//   端点被固定 ⇒ 无论中段怎么平移/绕行，那个端点仍在违规位置。
//   `clearanceSkipTooShort` 的 legB=0.53 就是这个：腿的一端钉死在焊盘上。
//
// 这不是净距参数问题，是**布线拓扑**问题。修净距公式（HALF）是对的，
// 但修不好它 —— 必须让那个结点挪开。
import { readFileSync } from 'node:fs';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-073410';
const ents = JSON.parse(readFileSync(`${D}/_log.json`, 'utf8')).entries || [];

console.log('=== 6 条叶子的 clearDiag（去重）===');
const seen = new Set();
const diags = [];
for (const e of ents) {
  if (!e || e.s !== 'clearDiag' || !e.v) continue;
  const k = `${e.v.at}|${e.v.o1}|${e.v.o2}`;
  if (seen.has(k)) continue;
  seen.add(k);
  diags.push(e.v);
}
for (const v of diags) {
  const cur = Number(v.cur);
  console.log(`  at=${JSON.stringify(v.at)}  cur=${cur.toFixed(2)}  need=${Number(v.need).toFixed(2)}`
    + `  ${cur <= 1e-4 ? '★短路' : '间距'}  o1=${String(v.o1).slice(-8)}`);
}

console.log('');
console.log('=== 那些 o1（违规走线）在 clearDiag 里的出现次数 ===');
const o1c = new Map();
for (const v of diags) o1c.set(String(v.o1), (o1c.get(String(v.o1)) || 0) + 1);
for (const [k, n] of o1c) console.log(`  ${k.slice(-8)}: ${n} 条违规`);

console.log('');
console.log('=== 探针给出的端点与端距（来自 r32-tracks.json）===');
let probe = null;
try { probe = JSON.parse(readFileSync('out/_probe/r32-tracks.json', 'utf8')).value; } catch { /* */ }
if (probe && probe.tracks) {
  const byId = new Map();
  for (const t of probe.tracks) if (t.id) byId.set(t.id.slice(-8), t);
  for (const v of diags) {
    const id = String(v.o1).slice(-8);
    const t = byId.get(id);
    if (!t) { console.log(`  ${id}: 探针无此 id`); continue; }
    console.log(`  ${id}  (${t.x1},${t.y1}) -> (${t.x2},${t.y2})  w=${t.w}`);
    console.log(`      端距 ${t.d1} / ${t.d2}   与障碍相交=${t.hitsBox}`);
  }
  console.log('');
  console.log('  共享端点:');
  for (const s of (probe.shared || [])) {
    console.log(`    ${s.a} ↔ ${s.b} @ ${JSON.stringify(s.at)}`);
  }
}

console.log('');
console.log('=== 关键判断 ===');
const minEnd = (probe && probe.tracks)
  ? Math.min(...probe.tracks.filter((t) => Number.isFinite(t.d2)).map((t) => Math.min(t.d1, t.d2)))
  : null;
console.log(`  最小端距: ${minEnd} mil（要求 need = 5.98）`);
if (minEnd !== null && minEnd < 1) {
  console.log('');
  console.log('  ★ **有走线的端点距焊盘 < 1 mil** —— 端点被固定。');
  console.log('    平移（dogleg）保持两端点不动 ⇒ 那个端点永远违规。');
  console.log('    绕行（corridor）要求两条腿都 >= NEED ⇒ 腿的一端钉在焊盘上，必然不足。');
  console.log('');
  console.log('    ⇒ 净距参数修得再准也修不好这 6 条。需要的是**让结点挪开**：');
  console.log('      要么改布局（USB1 位置/朝向），要么让布线器从这个结点重新引线。');
} else {
  console.log('  端点都不是特别近 —— 根因需要另找。');
}

console.log('');
console.log('=== HAND 的计算在 SKipTooShort 里的作用 ===');
const sk = ents.filter((e) => e && e.s === 'clearanceSkipTooShort' && e.v);
console.log(`  ${sk.length} 条。legB 分布: ${[...new Set(sk.map((e) => e.v.legB))].sort((a, b) => a - b).join(', ')}`);
console.log('  对比基准（NEED = need + HALF + 1 = 6 + 5 + 1 = 12）：');
console.log('  所有 legB < 12 的都被判「腿不足」⇒ 但这些腿里有些 legB=16.01 是够的。');
console.log('  逐条看：');
for (const e of sk.slice(0, 6)) {
  const v = e.v;
  const NEED = 12;
  console.log(`    len=${v.len} legA=${v.legA} legB=${v.legB}`
    + `  A够=${v.legA >= NEED} B够=${v.legB >= NEED}`);
}
