// 精确量化「槽禁布区从未生效」的三重条件，为闸门基线取数。
//
// ── 根因（读 pipeline3.js 确认）────────────────────────────────────
//   7.4 节「把板上的槽罩成禁布区」只找 **MULTI 层填充**：
//       eda.pcb_PrimitiveFill.getAllPrimitiveId(12)
//   而这块板的槽是**焊盘级 SLOT 孔**（holeTypes.SLOT=4，即 USB-C 的两对槽形脚），
//   不是填充。于是 found=0 —— 对「填充」是对的，对「板上的槽」是错的。
//   禁布区因此从未罩住真正的槽位置，布线器把 GND 走线画到槽旁 → DRC
//   `Clearance Error | Slot Region to Track`。
//
//   censusEmpty 的含义（L4616）：普查的 6 个层计数全为 0 或 ERR。
//   它记录得很诚实，但**没有任何闸门读它**，所以 239/239 产物都带着这个
//   「我没找到槽」的记录继续交付。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  let log;
  try { log = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'slotKeepout');
  if (!ev) continue;
  const v = ev.v || {};
  const slotHoles = (v.holeTypes && Number(v.holeTypes.SLOT)) || 0;
  // DRC 里是否出现过 Slot Region to Track（可能出现在 drcFix / drcDetails 事件里）
  const txt = JSON.stringify(L);
  const slotDrcHits = (txt.match(/Slot Region to Track/g) || []).length;
  rows.push({
    dir: d,
    slotHoles,
    found: v.found || 0,
    created: v.created || 0,
    censusEmpty: v.censusEmpty === true,
    slotDrcHits,
    // 三重条件：板上有槽孔 + 一个禁布区都没建 + DRC 报了槽违规
    triple: slotHoles > 0 && (v.created || 0) === 0 && slotDrcHits > 0,
    // 弱条件：板上有槽孔 + 一个禁布区都没建（不论 DRC 是否已报）
    weak: slotHoles > 0 && (v.created || 0) === 0,
  });
}

const N = rows.length;
console.log(`分母：out/ 下有 slotKeepout 遥测的产物目录 = ${N}`);
console.log('（2026-12-07T22:16+08:00 实测；该集合会随 out/ 清理与在飞构建而变）');
console.log('');
const cnt = (f) => rows.filter(f).length;
console.log(`  板上有 SLOT 孔（holeTypes.SLOT>0）          : ${cnt((r) => r.slotHoles > 0)} / ${N}`);
console.log(`  禁布区创建数 created === 0                  : ${cnt((r) => r.created === 0)} / ${N}`);
console.log(`  禁布区创建数 created > 0                    : ${cnt((r) => r.created > 0)} / ${N}`);
console.log(`  弱条件：有槽孔 且 created===0               : ${cnt((r) => r.weak)} / ${N}`);
console.log(`  ★ 三重：有槽孔 且 created===0 且 DRC 报了槽违规 : ${cnt((r) => r.triple)} / ${N}`);
console.log('');

const triple = rows.filter((r) => r.triple).map((r) => r.dir).sort();
console.log('三重条件命中的产物（这就是闸门基线要声明的那批）：');
for (const d of triple) console.log('  ' + d);
console.log('');
console.log('JSON=' + JSON.stringify({ total: N, triple }, null, 1));
