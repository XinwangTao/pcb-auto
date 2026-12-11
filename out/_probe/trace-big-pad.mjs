// 追查：那个 919×919 mil 的 "SMD Pad" 障碍物到底是什么？
//
// 线索（来自 044256 的遥测）：
//   clearanceSkipNoPush: obstacleType="SMD Pad", padKind="POLYGON",
//                        obsBox=[-263,-263,656,656], obsWH=[919,919]
//   clearDiag:  t1=Track t2=SMD Pad at=[617,-231] o2=7a303e0aaf588313e35
//
// 919 mil ≈ 23.3 mm —— 单个 SMD 焊盘不可能这么大。
// 它更像是一个 **多边形覆铜/焊盘**（比如 ESP32 模组的散热焊盘或 GND 大铜皮）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-044256';
const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));

console.log('=== 设计里的器件与位置 ===');
const pl = design._placement || {};
for (const [k, v] of Object.entries(pl)) {
  console.log(`  ${k.padEnd(5)} (${String(v.x).padStart(5)}, ${String(v.y).padStart(6)}) rot=${v.rot}`);
}

console.log('');
console.log('=== 那个障碍物 bbox [-263,-263,656,656] 覆盖了哪些器件 ===');
const X0 = -263, Y0 = -263, X1 = 656, Y1 = 656;
for (const [k, v] of Object.entries(pl)) {
  const inX = v.x >= X0 && v.x <= X1;
  const inY = v.y >= Y0 && v.y <= Y1;
  if (inX && inY) console.log(`  ${k} (${v.x}, ${v.y}) —— 在 bbox 内`);
}
console.log('  （注意 bbox 的 y 范围 [-263, 656] 是正数，而板上器件 y 全是负数 ——');
console.log('   这说明该 bbox 可能是**相对于某个器件**的局部坐标，不是板坐标）');

console.log('');
console.log('=== 从遥测看该 objId 出现的所有地方 ===');
const lg = JSON.parse(readFileSync(join(D, '_log.json'), 'utf8'));
const TARGET = '7a303e0aaf588313e35';
for (const e of (lg.entries || [])) {
  if (!e || !e.s) continue;
  const s = JSON.stringify(e.v);
  if (s && s.includes(TARGET)) {
    console.log(`  ${e.s}: ${s.slice(0, 300)}`);
  }
}

console.log('');
console.log('=== padSlotCensus 里的 POLYGON 焊盘（如果有）===');
const psc = (lg.entries || []).find((x) => x && x.s === 'padSlotCensus');
if (psc) console.log('  ' + JSON.stringify(psc.v).slice(0, 500));

// 找所有含 "POLYGON" 的遥测
console.log('');
console.log('=== 遥测里提到 POLYGON 的条目 ===');
for (const e of (lg.entries || [])) {
  if (!e || !e.s) continue;
  const s = JSON.stringify(e.v);
  if (s && s.includes('POLYGON')) {
    console.log(`  ${e.s}: ${s.slice(0, 240)}`);
  }
}
