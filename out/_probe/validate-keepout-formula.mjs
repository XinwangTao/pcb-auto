// 交叉验证：能否从 `_placement` + 板框 + 模组几何**推导**出已有的 _antennaKeepout？
//
// 如果公式能复现那 8 个手工调过的值，公式就是可信的，可以拿去给缺的两个设计
// （esp32-usbc / esp32-usbc-esd）算；复现不了就不能自动生成 —— 那说明这些值
// 里有实测/经验成分，靠公式猜会建出错的禁区。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';

const MM_PER_MIL = 0.0254;
const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;

const FILES = [
  'd14b-stepper-closed-loop', 'mic-esp32s3-v2', 'mic-esp32s3-v3',
  'mic-esp32s3-v4', 'mic-esp32s3-v5', 'mic-esp32s3-v6a-usb',
  '_d14b-coltest', '_d14b-repair-selftest',
];

console.log('从摆放推导 _antennaKeepout 的可行性'); 
console.log('='.repeat(78));
console.log('公式假设：x = 模组x ± halfW,  y0 = 板的下边缘,  y1 = y0 + 带宽');
console.log('');

let matchH = 0, matchX = 0, matchY0 = 0, total = 0;
for (const f of FILES) {
  let d;
  try { d = JSON.parse(readFileSync(join('designs', f + '.json'), 'utf8')); } catch { continue; }
  const K = d._antennaKeepout;
  if (!K) continue;
  total++;

  const comps = d.components || [];
  let mod = null, geom = null;
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (MODULE_RE.test(hay) && moduleGeom(hay)) { mod = c.des; geom = moduleGeom(hay); break; }
  }
  const P = d._placement && mod ? d._placement[mod] : null;

  const W = d.boardWidthMil, H = d.boardHeightMil;
  const halfW = geom ? Math.round(geom.halfW / MM_PER_MIL) : null;

  // 实际值
  const actualW = Math.round(K.x1 - K.x0);
  const actualH = Math.round(K.y1 - K.y0);

  // 推导值
  const predX0 = P ? P.x - halfW : null;
  const predX1 = P ? P.x + halfW : null;
  // y0：板的下边缘（rot=180 时天线朝 -Y）；rot=0 时天线朝 +Y，y0/y1 要反过来
  const rot = P ? P.rot : null;
  let predY0 = null, predY1 = null;
  if (rot === 180) { predY0 = -H; predY1 = -H + actualH; }
  else if (rot === 0) { predY0 = -actualH; predY1 = 0; }

  const hOk = true;   // 带宽本身不推导（实测定），只验 x 与 y 起点
  const xOk = predX0 !== null && Math.abs(predX0 - K.x0) <= 2 && Math.abs(predX1 - K.x1) <= 2;
  const yOk = predY0 !== null && Math.abs(predY0 - K.y0) <= 2;

  if (xOk) matchX++;
  if (yOk) matchY0++;

  console.log(`${f}`);
  console.log(`  模组 ${mod} rot=${rot} @(${P ? P.x : '?'}, ${P ? P.y : '?'})  板 ${W}×${H}`);
  console.log(`  实际禁区 [${K.x0}, ${K.y0}, ${K.x1}, ${K.y1}]  =  ${actualW}×${actualH} mil`);
  console.log(`  推导     [${predX0 === null ? '?' : predX0}, ${predY0 === null ? '?' : predY0}, `
    + `${predX1 === null ? '?' : predX1}, ${predY1 === null ? '?' : predY1}]`);
  console.log(`  x 一致=${xOk ? 'Y' : 'N'}  y0 一致=${yOk ? 'Y' : 'N'}  允许件=${(K.allowDesignators || []).join(',')}`);
  console.log('');
}

console.log('='.repeat(78));
console.log(`x 能由公式复现: ${matchX} / ${total}`);
console.log(`y0 能由公式复现: ${matchY0} / ${total}`);
console.log('');
if (matchX === total && matchY0 === total) {
  console.log('结论：公式可复现全部已有配置 ⇒ 可以安全地给缺的两个设计推导。');
} else {
  console.log('结论：公式不能完全复现 ⇒ 这些值含实测/经验成分，**不要**自动生成。');
}
