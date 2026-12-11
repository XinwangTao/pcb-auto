// 查 _log.json 里有没有 slotKeepout 事件。
//
// 为什么关心：DRC 违规是 `Clearance Error | Slot Region to Track`
//（2 条 GND 走线离槽 0.46/0.51mm）。pipeline3.js 的 7.4 节写着
// 「把板上的槽罩成禁布区，让布线器一开始就绕开」，并明确说
// 「必须记 found/created/failed/areas，不许写一句「已加禁布区」就算完」。
//
// 如果 _log.json 里没有这个事件，那么「加了禁布区」就没有任何证据，
// 而 DRC 恰好证明它没生效 —— 这正是「闸门不许静默」那条规矩。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const RUNS = [
  'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552',
  'out/AI_ESP32_C3_最小系统_13pc12u-20261207-200204',
  'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639',
];

for (const d of RUNS) {
  console.log('='.repeat(74));
  console.log(d);
  const p = join(d, '_log.json');
  let j;
  try { j = JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
    console.log('  读不到 _log.json: ' + String((e && e.message) || e).slice(0, 80));
    continue;
  }
  const L = j.entries || j.logs || [];
  console.log('  entries: ' + (Array.isArray(L) ? L.length : '(不是数组，键=' + Object.keys(j).join(',') + ')'));
  if (!Array.isArray(L) || !L.length) continue;

  // 事件名清单
  const names = [...new Set(L.map((e) => e && e.s).filter(Boolean))];
  console.log('  事件名 ' + names.length + ' 种: ' + names.join(', ').slice(0, 700));

  const slot = L.filter((e) => e && /slot|keepout|region/i.test(String(e.s || '')));
  console.log('  slot/keepout 事件: ' + (slot.length ? JSON.stringify(slot).slice(0, 400) : '**（无）**'));
}

// 全语料统计：有多少产物的 _log.json 里出现过 slotKeepout
console.log('');
console.log('='.repeat(74));
const OUT = 'out';
const dirs = readdirSync(OUT).filter((x) => {
  try { return !x.startsWith('_') && x !== 'latest' && statSync(join(OUT, x)).isDirectory(); }
  catch { return false; }
});
let withLog = 0, withSlot = 0, withSlotCreated = 0;
for (const x of dirs) {
  const p = join(OUT, x, '_log.json');
  let t;
  try { t = readFileSync(p, 'utf8'); } catch { continue; }
  withLog++;
  if (/slotKeepout/.test(t)) {
    withSlot++;
    // 找 created 计数
    const m = t.match(/"slotKeepout"[\s\S]{0,400}?"created"\s*:\s*(\d+)/);
    if (m && Number(m[1]) > 0) withSlotCreated++;
  }
}
console.log(`全语料：${dirs.length} 个产物目录，其中 ${withLog} 个有 _log.json`);
console.log(`  含 slotKeepout 事件的：${withSlot} / ${withLog}`);
console.log(`  其中 created > 0 的：${withSlotCreated} / ${withLog}`);
