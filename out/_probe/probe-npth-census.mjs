// 查 slotKeepout 的 npthCount: 0 —— 这就是「pad-only NPTH census」缺陷。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';
const lg = JSON.parse(readFileSync(join(D, '_log.json'), 'utf8'));

const sk = (lg.entries || []).find((e) => e && e.s === 'slotKeepout');
console.log('=== slotKeepout 完整遥测 ===');
console.log(JSON.stringify(sk.v, null, 1).slice(0, 2600));

console.log('');
console.log('=== 对照：钻孔文件里真实有 2 个 0.6mm NPTH ===');
console.log('  (186.54, -2674.17) Ø0.600mm');
console.log('  (186.54, -2445.83) Ø0.600mm');
console.log('  但 npthCount =', sk.v.npthCount, '  npth 数组长度 =', (sk.v.npth || []).length);
console.log('');
console.log('=== 这意味着 ===');
console.log('  slotKeepout 机制靠 npth 数组决定要不要建禁区；');
console.log('  npthCount=0 ⇒ 它认为「板上没有 NPTH 孔」⇒ created=0 ⇒ 机制完全失效。');
console.log('  而 DRC 明明报了 2 条 Slot Region to Track 正好落在这两个孔上。');
