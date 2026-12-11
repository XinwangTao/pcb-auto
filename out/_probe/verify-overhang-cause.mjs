// 关键核查：overhang 只看 Y，而 expand 只改了 W —— 那 expand 就不是原因。
// 同时查 antennaKeepout 在哪条边（y0/y1 是顶部还是底部）。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const NEW = 'out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530';
const OLD = 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003';
const OK = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126';

console.log('=== 三者对比：板尺寸 + antennaKeepout 实测 + overhang ===');
for (const d of [OLD, NEW, OK]) {
  console.log('='.repeat(78));
  console.log(d.slice(-32));
  if (!existsSync(join(d, '_log.json'))) { console.log('  无 _log.json'); continue; }

  // 板尺寸
  try {
    const r = JSON.parse(readFileSync(join(d, '_run.json'), 'utf8'));
    console.log(`  板: ${r.boardWidthMil} × ${r.boardHeightMil}`);
  } catch { console.log('  无 _run.json'); }

  // antennaKeepout 遥测
  const lg = JSON.parse(readFileSync(join(d, '_log.json'), 'utf8'));
  const ak = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
  if (!ak || !ak.v) { console.log('  无 antennaKeepout 遥测'); continue; }
  const v = ak.v;
  console.log(`  净空盒: [${v.box}]  （x0,y0,x1,y1）`);
  console.log(`  盒高度: ${v.box ? v.box[3] - v.box[1] : '?'} mil`);
  console.log(`  overhangMil: ${v.overhangMil}`);
  console.log(`  overhangDetail: ${JSON.stringify(v.overhangDetail)}`);
  console.log(`  intruders: ${JSON.stringify(v.intruders)}  padsInBox: ${v.padsInBox}`);
  if (v.overhangDetail) {
    const od = v.overhangDetail;
    console.log(`  → 器件 ${od.des} y 范围 [${od.partMinY}, ${od.partMaxY}]`);
    console.log(`  → 板下边 bMinY = ${od.boardMinY}`);
    console.log(`  → 上边掩埋量（若天线朝上）: ${(0 - od.partMaxY).toFixed(1)} mil`);
    console.log(`  → 下边悬出量（现算法）: ${od.boardMinY - od.partMinY}`);
  }
  console.log('');
}

console.log('='.repeat(78));
console.log('判定：净空盒贴哪条边？');
for (const [label, d] of [['15pl29e 新', NEW], ['15pl29e 旧', OLD], ['13pc12u 通过', OK]]) {
  const pf = join(d, 'enclosure', 'proof.json');
  const ds = ['designs/esp32-usbc-esd.json', 'designs/esp32-usbc.json'];
  for (const f of ds) {
    try {
      const j = JSON.parse(readFileSync(f, 'utf8'));
      if (!j._antennaKeepout) continue;
      const H = j.boardHeightMil;
      const ak = j._antennaKeepout;
      const atTop = Math.abs(ak.y1 - 0) < 1;
      const atBottom = Math.abs(ak.y0 + H) < 1;
      console.log(`  ${f}: H=${H} keepout y[${ak.y0}, ${ak.y1}]`
        + ` → ${atTop ? '**贴上边 y=0**' : atBottom ? '贴下边' : '两条边都不贴'}`);
      console.log(`     _placement.U1 = ${JSON.stringify((j._placement || {}).U1)}`);
    } catch { /* */ }
  }
}
