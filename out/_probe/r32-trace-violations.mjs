// 查清这 6 条违规的物理语义：
//   · Track（o1）在哪个 net、什么端点、多宽
//   · 它为什么要穿过 USB1 的 GND pad
//   · 这个 pad 是「过孔式的 GND 焊盘」还是「信号焊盘」
//
// 从产物里已有的遥测查，不需要 EDA：
//   _log.json 的 clearDiag / clearanceSkipNoPush / trackDogleg
import { readFileSync } from 'node:fs';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-070557';
const lg = JSON.parse(readFileSync(`${D}/_log.json`, 'utf8'));
const ents = lg.entries || [];

const TARGET = 'b8ec768da4ec08b1e36';
const TRACK_IDS = ['76de0e84f7d76907', 'ffd12c1113f41fe3', 'b4dc6dfcb75e629a', 'e6546e719459e8fd'];

console.log('=== 与目标 pad 相关的所有遥测 ===');
let n = 0;
for (const e of ents) {
  if (!e || !e.v || typeof e.v !== 'object') continue;
  const s = JSON.stringify(e.v);
  if (s.includes(TARGET) || TRACK_IDS.some((t) => s.includes(t))) {
    n++;
    if (n <= 20) {
      console.log(`  [${e.s}] ${s.slice(0, 300)}`);
    }
  }
}
console.log(`  共 ${n} 条`);

console.log('');
console.log('=== 所有 clearanceSkipNoPush（布线器放弃的地方）===');
const skips = ents.filter((e) => e && e.s === 'clearanceSkipNoPush');
console.log(`  数量: ${skips.length}`);
for (const e of skips.slice(0, 8)) {
  console.log(`  ${JSON.stringify(e.v).slice(0, 320)}`);
}

console.log('');
console.log('=== 所有 trackDogleg（布线器成功绕行的地方）===');
const dogs = ents.filter((e) => e && e.s === 'trackDogleg');
console.log(`  数量: ${dogs.length}`);
for (const e of dogs.slice(0, 8)) {
  console.log(`  ${JSON.stringify(e.v).slice(0, 320)}`);
}

console.log('');
console.log('=== 所有 clearNet（哪个 net 在打架）===');
const nets = ents.filter((e) => e && e.s === 'clearNet');
const byNet = new Map();
for (const e of nets) {
  const k = String((e.v && e.v.net) || 'null');
  byNet.set(k, (byNet.get(k) || 0) + 1);
}
for (const [k, v] of [...byNet.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  net=${k}: ${v} 次`);
}
