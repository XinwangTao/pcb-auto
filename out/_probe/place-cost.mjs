// 对照三个产物：autoLayout 摆放 vs 我的天线摆放，布线质量代理指标差多少。
//
// 为什么用 place-audit 而不是再 build：
//   每次 build 要 10–15 分钟且会驱动 EDA；而 place-audit 是**只读**代理量具，
//   读 PnP + Netlist 就能算 MST 长度与交叉数。要在「改摆放算法」之前先知道
//   代价在哪，这个量具是唯一不烧 EDA 的手段。
//
// ⚠ 代理不等于布线代价：MST 是「点对点最短生成树」，不含层/过孔成本；
//   交叉数也只是无层约束的计数。它们只能回答「变得更难还是更容易」，
//   不能回答「会不会 DRC 失败」。文档里必须这么写。
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['autoLayout + 旧流水线（历史干净基线）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639'],
  ['autoLayout + 当前流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-200204'],
  ['我的天线摆放 + 当前流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
];

const rows = [];
for (const [tag, dir] of RUNS) {
  const r = spawnSync(process.execPath, ['cli/pcb.mjs', 'place-audit', dir], {
    encoding: 'utf8', timeout: 180000,
  });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* 下面统一报 */ }
  if (!j) {
    rows.push({ tag, err: (r.stdout || r.stderr || '').slice(0, 200) });
    continue;
  }
  rows.push({ tag, ok: j.ok, m: j.metrics || {}, inputs: j.inputs || {}, asOf: j.asOf });
}

console.log('布线质量代理指标对照（place-audit，只读）');
console.log('='.repeat(78));
for (const r of rows) {
  console.log(`\n[${r.tag}]`);
  if (r.err) { console.log('  读不到: ' + r.err); continue; }
  console.log('  ok=' + r.ok + '  asOf=' + r.asOf);
  const m = r.m;
  console.log('  metrics 键: ' + Object.keys(m).join(', '));
  console.log('  ' + JSON.stringify(m).slice(0, 700));
}

// 把关键指标抽成对照表
console.log('\n' + '='.repeat(78));
console.log('对照表');
const KEYS = ['mstMm', 'mstLengthMm', 'crossings', 'crossingsShuffled', 'fillRatio', 'netsAnalyzed', 'pairsAnalyzed'];
for (const k of KEYS) {
  const vals = rows.map((r) => (r.m && r.m[k] !== undefined ? r.m[k] : null));
  if (vals.every((v) => v === null)) continue;
  console.log(`  ${k.padEnd(20)} ${vals.map((v) => String(v).padStart(12)).join('')}`);
}
