// 直接复现 goodCut 好样本，打印闸门的完整输出，看它报哪一项红。
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// 从自测里把 makeOutDir 的逻辑抄一份最小实现是不靠谱的；
// 改为：把真实产物的 proof.json 当成基底，只改 cutouts，然后跑闸门。
const REAL = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126/enclosure/proof.json';
console.log('真实产物闸门输出（对照基线）：');
const out0 = execFileSync(process.execPath, ['scripts/_enclosure-verify.mjs',
  'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126'],
  { encoding: 'utf8', timeout: 300000 }).replace(/\x1b\[[0-9;]*m/g, '');
for (const l of out0.split('\n')) if (/选墙依据|正确的墙上|覆盖板厚|切穿/.test(l)) console.log('  ' + l.trim());
console.log('');

// 看闸门里「选墙依据」和「正确的墙上」的实现，确认它依赖什么
const src = readFileSync('scripts/_enclosure-verify.mjs', 'utf8').split('\n');
console.log('闸门里 USB1 / 选墙 / 墙上 相关实现：');
src.forEach((l, i) => {
  if (/wallSource|正确的墙上|选墙|cutouts/.test(l)) {
    console.log('  L' + String(i + 1).padStart(3) + ': ' + l.trim().slice(0, 115));
  }
});
