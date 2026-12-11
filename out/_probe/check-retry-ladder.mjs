// 查 231232（535s，125 叶子）是否走了重试阶梯 —— 而 233329（253s，4 叶子）没有。
//
// AGENTS.md 明确记着：重试阶梯 smart-fit → expand-1.25x → retry → retry2
// **会让结果变差**（有设计第 1 次 1 个 DRC 组，第 4 次变成 2 个组、SMD 违规 1→46）。
// 所以「叶子数」这个量受重试阶梯主导，不能当成禁区好坏的证据。
import { readFileSync, existsSync } from 'node:fs';

const RUNS = [
  ['211552 无禁区', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
  ['231232 带禁区A', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-231232'],
  ['233329 带禁区B', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
];

for (const [tag, dir] of RUNS) {
  console.log('='.repeat(80));
  console.log(tag);
  if (!existsSync(dir + '/_log.json')) { console.log('  无 _log.json'); continue; }
  const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
  const ent = lg.entries || [];

  // 找所有涉及重试/扩板/heal 的事件
  const interesting = [];
  for (const e of ent) {
    if (!e || !e.s) continue;
    if (/heal|retry|expand|smart|routeState|routeRecover|relayout|attempt/i.test(e.s)) {
      interesting.push(e.s + ' ' + JSON.stringify(e.v).slice(0, 200));
    }
  }
  console.log('  重试/路由相关事件 ' + interesting.length + ' 条：');
  for (const s of interesting.slice(0, 12)) console.log('    ' + s);

  // 路由状态
  try {
    const rj = JSON.parse(readFileSync(dir + '/_run.json', 'utf8'));
    const g = rj.gates || {};
    console.log('  routeState:', g.routeState, ' routeRecovered:', g.routeRecovered);
    console.log('  layoutState:', g.layoutState, ' placementMode:', g.placementMode);
    console.log('  pouredCount:', g.pouredCount, ' pourRebuildOk:', g.pourRebuildOk);
    console.log('  drcLeafCount:', g.drcLeafCount, ' drcTotalCount:', g.drcTotalCount);
    console.log('  elapsedMs:', rj.elapsedMs);
  } catch (e) { console.log('  _run.json:', e.message); }
  console.log('');
}
