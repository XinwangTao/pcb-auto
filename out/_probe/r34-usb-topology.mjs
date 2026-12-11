// 查清 USB1 的引脚网表与 5V 的来源。
//
// 已知（探针 r32-pad.json）：
//   USB1 引脚阵列 x=136.6，y 从 -2389.7（GND OVAL, layer 12）到 -2686
//   b8ec...e36 = GND POLYGON  box [111.001,-2445.827,162.181,-2422.204]
//   b8ec...e37 = 5V  POLYGON  (136.6,-2465.5)
//   b8ec...e34 = CC2 RECT, e33 = 空网 RECT, e32/e31 = USB_DP/DN
//
// 关键疑问：5V 在 (136.6,-2465.5)，GND 在 (136.6,-2434)，两者只差 31.5 mil。
//   若 5V 与 GND 是相邻引脚，那 5V 走线从引脚引出的瞬间就必须经过 GND 焊盘边缘。
//   这不是布线器的错，是**引脚间距**决定的。
//
// 判据：
//   · design 里 USB1 的 connections，看 5V 接哪个 pin
//   · GND pad 的尺寸 51.18 x 23.62 mil 是否比引脚间距还大
import { readFileSync } from 'node:fs';

const D = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));

console.log('=== USB1 相关的 connections ===');
const conns = D.connections || [];
console.log(`  全部 connections: ${conns.length} 条`);
const usb = conns.filter((c) => {
  const s = JSON.stringify(c);
  return /USB1/i.test(s);
});
console.log(`  USB1 相关: ${usb.length} 条`);
for (const c of usb) console.log(`    ${JSON.stringify(c)}`);

console.log('');
console.log('=== 5V 网络上的所有连接 ===');
const v5 = conns.filter((c) => c[2] === '5V' || c[2] === 'VBUS' || c[2] === 'VBAT');
console.log(`  5V/VBUS 相关: ${v5.length} 条`);
for (const c of v5) console.log(`    ${JSON.stringify(c)}`);

console.log('');
console.log('=== GND 网络上的引脚数（看 GND 有多"大"）===');
const gnd = conns.filter((c) => c[2] === 'GND');
console.log(`  GND connections: ${gnd.length} 条`);
const gndByComp = new Map();
for (const c of gnd) {
  gndByComp.set(c[0], (gndByComp.get(c[0]) || 0) + 1);
}
console.log(`  涉及 ${gndByComp.size} 个器件`);
for (const [k, v] of [...gndByComp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`    ${k}: ${v} 个引脚接 GND`);
}

console.log('');
console.log('=== 所有网络名（看命名）===');
const nets = new Set(conns.map((c) => c[2]));
console.log(`  ${nets.size} 个网络: ${[...nets].sort().join(', ')}`);

console.log('');
console.log('=== USB1 的 pad 间距分析（用探针数据）===');
// 探针已知的 USB1 引脚 y 坐标
const pads = [
  { id: 'e58', x: 166.8, y: -2389.7, net: 'GND', type: 'OVAL', layer: 12 },
  { id: 'e36', x: 136.6, y: -2434, net: 'GND', type: 'POLYGON', layer: 1, box: [111.001, -2445.827, 162.181, -2422.204] },
  { id: 'e37', x: 136.6, y: -2465.5, net: '5V', type: 'POLYGON', layer: 1 },
  { id: 'e34', x: 136.6, y: -2491.1, net: 'CC2', type: 'RECT', layer: 1 },
  { id: 'e33', x: 136.6, y: -2510.8, net: '', type: 'RECT', layer: 1 },
  { id: 'e32', x: 136.6, y: -2530.5, net: 'USB_DP', type: 'RECT', layer: 1 },
  { id: 'e31', x: 136.6, y: -2550.2, net: 'USB_DN', type: 'RECT', layer: 1 },
  { id: 'e30', x: 136.6, y: -2569.8, net: 'USB_DP', type: 'RECT', layer: 1 },
  { id: 'e29', x: 136.6, y: -2589.5, net: 'USB_DN', type: 'RECT', layer: 1 },
  { id: 'e28', x: 136.6, y: -2609.2, net: 'CC1', type: 'RECT', layer: 1 },
  { id: 'e27', x: 136.6, y: -2628.9, net: '', type: 'RECT', layer: 1 },
  { id: 'e38', x: 136.6, y: -2654.5, net: '5V', type: 'POLYGON', layer: 1 },
  { id: 'e35', x: 136.6, y: -2686, net: 'GND', type: 'POLYGON', layer: 1 },
];
console.log('  pad 中心 y 与间距:');
for (let i = 0; i < pads.length - 1; i++) {
  const d = Math.abs(pads[i].y - pads[i + 1].y);
  console.log(`    ${pads[i].id}(${pads[i].net || 'NC'}) → ${pads[i + 1].id}(${pads[i + 1].net || 'NC'})`
    + `  间距 ${d.toFixed(1)} mil`);
}

console.log('');
console.log('=== 关键几何 ===');
const gndPad = pads.find((p) => p.id === 'e36');
const h = gndPad.box[3] - gndPad.box[1];
const w = gndPad.box[2] - gndPad.box[0];
console.log(`  GND 焊盘 ${w.toFixed(2)} x ${h.toFixed(2)} mil，中心 y=${gndPad.y}`);
console.log(`  它的 y 范围: ${gndPad.box[1].toFixed(3)} ~ ${gndPad.box[3].toFixed(3)}`);
console.log(`  5V 焊盘中心 y=${pads.find((p) => p.id === 'e37').y}`);
console.log('');
const gap = Math.abs(pads.find((p) => p.id === 'e37').y - gndPad.y);
console.log(`  GND 与 5V 中心距: ${gap.toFixed(1)} mil`);
console.log(`  GND 焊盘高度一半: ${(h / 2).toFixed(2)} mil`);
if (h / 2 > gap - 5) {
  console.log('');
  console.log('  ★ GND 焊盘的半高 >= 中心距 - 5mil ⇒ **焊盘在 y 方向上几乎贴到 5V 焊盘**。');
  console.log('    5V 走线从焊盘引出时，任何向 -y（下方）的走法都会穿过 GND 焊盘边缘。');
  console.log('    这不是布线器能绕开的 —— 必须从 5V 焊盘的**另一侧**（+y 方向）引出。');
}
