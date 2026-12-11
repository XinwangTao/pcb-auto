// 为什么 need 从 10.23 变成 11.98 后，叶子数还是 6？
//
// 假设：走廊本来就被全部拒绝（reject 里有 mid/leg 不足），
//       所以把 NEED 调大只是让它们**更**被拒绝，不会改变结果。
//       真正该修的是 dogleg 的 push —— 它同样用 NEED，但 push 上限 40、
//       步长 2，若 NEED 从 10.23 涨到 11.98，push 应该多推 2mil。
//
// 判据：
//   · corridorNone 的 reject 分布：是否几乎没有「因 NEED 不足被拒」的
//   · dogleg（trackDogleg / clearanceFlippedSide / clearanceSkipNoPush）的变化
import { readFileSync } from 'node:fs';

const A = 'out/ESP32S3_Wireless_Mic_V3-20261208-070557';
const B = 'out/ESP32S3_Wireless_Mic_V3-20261208-073410';

function load(d) {
  const lg = JSON.parse(readFileSync(`${d}/_log.json`, 'utf8'));
  return lg.entries || [];
}

for (const [lbl, d] of [['修复前 070557', A], ['修复后 073410', B]]) {
  const ents = load(d);
  console.log(`=== ${lbl} ===`);

  // corridorNone 的 reject 原因聚合
  const cns = ents.filter((e) => e && e.s === 'clearanceCorridorNone' && e.v);
  const rc = new Map();
  for (const e of cns) {
    for (const r of (e.v.reject || [])) {
      const kind = String(r).replace(/[\d.]+$/, '');   // 去掉尾部数字
      rc.set(kind, (rc.get(kind) || 0) + 1);
    }
  }
  console.log(`  corridorNone ${cns.length} 条，reject 原因:`);
  for (const [k, v] of [...rc.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${k.padEnd(20)} ${v} 次`);
  }

  // dogleg 相关事件
  for (const s of ['trackDogleg', 'clearanceFlippedSide', 'clearanceSkipNoPush', 'clearanceSkipTooShort', 'clearanceSkipDegenerate', 'clearanceSkipNoPos']) {
    const list = ents.filter((e) => e && e.s === s);
    console.log(`  ${s}: ${list.length} 条`);
    for (const e of list.slice(0, 3)) {
      console.log(`    ${JSON.stringify(e.v).slice(0, 220)}`);
    }
  }
  console.log('');
}

// 关键对比：同一 track 在两个版本里的 need
console.log('=== 同一 track 的 corridorNone.need 对比 ===');
function byLine(d) {
  const m = new Map();
  for (const e of load(d)) {
    if (e && e.s === 'clearanceCorridorNone' && e.v && e.v.line) {
      if (!m.has(String(e.v.line))) m.set(String(e.v.line), []);
      m.get(String(e.v.line)).push(Number(e.v.need));
    }
  }
  return m;
}
const ma = byLine(A);
const mb = byLine(B);
const lines = [...new Set([...ma.keys(), ...mb.keys()])];
let changed = 0, same = 0;
for (const ln of lines) {
  const a = ma.get(ln) || [];
  const b = mb.get(ln) || [];
  const av = a.length ? a[0] : null;
  const bv = b.length ? b[0] : null;
  if (av !== bv) {
    changed++;
    if (changed <= 6) {
      console.log(`  ${ln.slice(-8)}: ${av} → ${bv}`);
    }
  } else same++;
}
console.log(`  need 变化: ${changed} 个 track，未变: ${same} 个`);

console.log('');
console.log('=== 判断 ===');
console.log('  若 need 变了但叶子没变 ⇒ 走廊本来就被全部拒绝，调大 NEED 只是更被拒绝。');
console.log('  真正的瓶颈不在走廊，而在 dogleg 的 push 或几何本身无解。');
