// 抽取 place-audit 的关键数字做对照表（mstLengthMm / crossings 是对象，要展开）。
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['A autoLayout+旧流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639'],
  ['B autoLayout+当前流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-200204'],
  ['C 我的天线摆放+当前', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
];

function audit(dir) {
  const r = spawnSync(process.execPath, ['cli/pcb.mjs', 'place-audit', dir], { encoding: 'utf8', timeout: 180000 });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

const out = [];
for (const [tag, dir] of RUNS) {
  const j = audit(dir);
  out.push({ tag, dir, j });
}

// 先看清 mstLengthMm / crossings 的内部形状
const sample = out[0].j;
console.log('mstLengthMm 形状：', JSON.stringify(sample.metrics.mstLengthMm).slice(0, 300));
console.log('');
console.log('crossings 形状：', JSON.stringify(sample.metrics.crossings).slice(0, 300));
console.log('');
console.log('fill 形状：', JSON.stringify(sample.metrics.fill).slice(0, 200));
console.log('');

// 板框（从 _run.json 读，这才知道 MST 长度是不是可比）
console.log('='.repeat(78));
for (const o of out) {
  const j = o.j;
  if (!j) { console.log(`\n[${o.tag}] 读不到`); continue; }
  const m = j.metrics;
  console.log(`\n[${o.tag}]  ${o.dir.split('/').pop()}`);
  const mst = m.mstLengthMm;
  const cr = m.crossings;
  const sb = m.shuffledBaseline;
  console.log('  MST      ' + JSON.stringify(mst));
  console.log('  交叉     ' + JSON.stringify(cr));
  if (sb) console.log('  打乱基线 ' + JSON.stringify(sb).slice(0, 200));
  console.log('  可分析信号网 ' + (m.nets.analyzed) + '/' + m.nets.signal);
}
