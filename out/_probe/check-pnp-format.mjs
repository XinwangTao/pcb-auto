// 核对 PnP.csv 的编码与分隔符：新旧产物是否同格式。
// 这不是学术问题：enclosure.mjs / _enclosure-verify.mjs / antenna-placement.mjs
// 都按「UTF-8 + 逗号」解析 PnP.csv。格式一换，它们会静默读不到，
// 表现为「没有贴边接插件」「模组未知」—— 看起来像正常结论。
import { readFileSync } from 'node:fs';

const FILES = [
  ['旧 135639', 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639/PnP.csv'],
  ['新 194455', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-194455/PnP.csv'],
  ['旧 15pl29e', 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003/PnP.csv'],
  ['usbc-port', 'out/AI_USB_C_入口板_8pvva6-20261206-145233/PnP.csv'],
  ['步进 185000', 'out/AI_闭环步进驱动板_58pha76-20261207-185000/PnP.csv'],
];

for (const [tag, p] of FILES) {
  let buf;
  try { buf = readFileSync(p); } catch (e) { console.log(`  ${tag.padEnd(12)} 读不到`); continue; }
  const b0 = buf[0], b1 = buf[1], b2 = buf[2];
  let enc = '?';
  if (b0 === 0xEF && b1 === 0xBB && b2 === 0xBF) enc = 'UTF-8 BOM';
  else if ((b0 === 0xFF && b1 === 0xFE) || (b0 === 0x3C && b1 === 0x00) || (b0 === 0x44 && b1 === 0x00)) enc = 'UTF-16LE';
  else enc = 'UTF-8(无BOM)';
  // 前 60 字节的可见形状
  let head = '';
  for (const x of buf.slice(0, 80)) {
    if (x === 0) head += '·';
    else if (x >= 32 && x < 127) head += String.fromCharCode(x);
    else head += '?';
  }
  const tab = head.includes('\t');
  const comma = head.includes(',');
  const quote = head.includes('"');
  console.log(`  ${tag.padEnd(12)} ${String(buf.length).padStart(7)} B  ${enc.padEnd(12)} `
    + `tab=${tab ? 'Y' : 'n'} comma=${comma ? 'Y' : 'n'} quote=${quote ? 'Y' : 'n'}`);
  console.log(`      ${head}`);
}
