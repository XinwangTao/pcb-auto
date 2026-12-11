// 15pl29e：设计说 _placement U1 rot=0（应朝 +Y），闸门报 -Y。
// 差异必然来自**产物里的实际 PnP**，因为闸门只看 PnP，不看设计声明。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003';

const lines = readFileSync(join(D, 'PnP.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const hdr = lines[0].split(',');
const idx = (re) => hdr.findIndex((h) => re.test(h));
const iDes = idx(/^Designator$/i), iMidX = idx(/Mid X/i), iMidY = idx(/Mid Y/i);
const iRot = idx(/^Rotation$/i), iFp = idx(/^Footprint$/i), iDev = idx(/^Device$/i);

console.log('15pl29e 产物的 PnP 里带天线的模组：');
for (const line of lines.slice(1)) {
  const f = line.split(',');
  const fp = String(f[iFp] || ''), dev = String(f[iDev] || '');
  if (!/ESP32|WROOM|模组/i.test(fp + ' ' + dev)) continue;
  console.log(`  ${f[iDes]}  x=${f[iMidX]} y=${f[iMidY]} rot=${f[iRot]}`);
  console.log(`     device="${dev}"  footprint="${fp}"`);
  console.log(`     设计声明 _placement: rot=0 → 按 ANT_BASE_DEG=90 ⇒ ang=90 ⇒ +Y`);
  const rot = Number(f[iRot]);
  const ang = ((rot + 90) % 360 + 360) % 360;
  const dir = ang === 0 ? '+X' : ang === 90 ? '+Y' : ang === 180 ? '-X' : '-Y';
  console.log(`     实际 PnP rot=${rot} ⇒ ang=${ang} ⇒ 天线朝 ${dir}  ← 闸门用这个`);
}

console.log('\n=== 对照：已通过的 13pc12u-011126 ===');
const D2 = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126';
const l2 = readFileSync(join(D2, 'PnP.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const h2 = l2[0].split(',');
const x2 = (re) => h2.findIndex((h) => re.test(h));
const jDes = x2(/^Designator$/i), jMidX = x2(/Mid X/i), jMidY = x2(/Mid Y/i);
const jRot = x2(/^Rotation$/i), jFp = x2(/^Footprint$/i), jDev = x2(/^Device$/i);
for (const line of l2.slice(1)) {
  const f = line.split(',');
  const fp = String(f[jFp] || ''), dev = String(f[jDev] || '');
  if (!/ESP32|WROOM|模组/i.test(fp + ' ' + dev)) continue;
  const rot = Number(f[jRot]);
  const ang = ((rot + 90) % 360 + 360) % 360;
  const dir = ang === 0 ? '+X' : ang === 90 ? '+Y' : ang === 180 ? '-X' : '-Y';
  console.log(`  ${f[jDes]}  x=${f[jMidX]} y=${f[jMidY]} rot=${rot} ⇒ 朝 ${dir}`);
}
