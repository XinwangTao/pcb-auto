// 逐个查「封装未知」的器件是否落在推导出的禁区带里。
//
// 上一版预测说「疑似侵入 0 个」，但有 4–5 个器件封装不在尺寸表里 ——
// 那些恰恰是最可能贴板边的（H1 安装孔、USB1 连接器、SW1 按键）。
// 「未知」不等于「没侵入」，必须单独判。
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';
import { readPnp } from '../../scripts/pnp-io.mjs';

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);

const CASES = [
  ['esp32-usbc', 'designs/esp32-usbc.json', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
  ['esp32-usbc-esd', 'designs/esp32-usbc-esd.json', null],
];

function findRun(designName) {
  if (!existsSync('out')) return null;
  let best = null;
  for (const d of readdirSync('out')) {
    if (d.startsWith('_') || d === 'latest') continue;
    const p = join('out', d);
    try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
    const snap = join(p, '_design.snapshot.json');
    if (!existsSync(snap) || !existsSync(join(p, 'PnP.csv'))) continue;
    let name;
    try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
    if (name !== designName) continue;
    const mt = statSync(p).mtimeMs;
    if (!best || mt > best.mt) best = { dir: p, mt };
  }
  return best ? best.dir : null;
}

for (const [tag, path, explicitRun] of CASES) {
  console.log('='.repeat(78));
  console.log(tag);
  const d = JSON.parse(readFileSync(path, 'utf8'));
  const comps = d.components || [];
  let modDes = null, geom = null;
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des].filter(Boolean).join(' ');
    if (/ESP32|ESP8266|WROOM|WROVER/i.test(hay) && moduleGeom(hay)) { modDes = c.des; geom = moduleGeom(hay); break; }
  }
  const P = d._placement[modDes];
  const W = d.boardWidthMil, H = d.boardHeightMil;
  const back = toMil(geom.back), halfW = toMil(geom.halfW);
  const K = P.rot === 180
    ? { x0: P.x - halfW, x1: P.x + halfW, y0: -H, y1: P.y - back }
    : { x0: P.x - halfW, x1: P.x + halfW, y0: P.y + back, y1: 0 };
  console.log(`  禁区 [${K.x0}, ${K.y0}, ${K.x1}, ${K.y1}]（x ${K.x0}..${K.x1}, y ${K.y0}..${K.y1}）`);
  console.log('');

  const run = explicitRun || findRun(d.name);
  if (!run || !existsSync(join(run, 'PnP.csv'))) {
    console.log('  没有带 PnP 的产物 —— 用 _placement 坐标粗判');
  } else {
    const r = readPnp(run);
    if (r.ok) {
      console.log(`  产物 ${run}，PnP ${r.rows.length} 行。逐器件判（含封装未知的）：`);
      for (const row of r.rows) {
        if (row.des === modDes) continue;
        const x = toMil(row.x), y = toMil(row.y);
        const inBand = x > K.x0 - 40 && x < K.x1 + 40 && y > K.y0 - 40 && y < K.y1 + 40;
        if (!inBand) continue;
        // 中心在带子附近 → 需要细看
        const strictlyIn = x > K.x0 && x < K.x1 && y > K.y0 && y < K.y1;
        console.log(`    ${String(row.des).padEnd(5)} @(${String(x).padStart(6)}, ${String(y).padStart(6)})`
          + `  fp=${row.footprint || '?'}`
          + `  ${strictlyIn ? '★中心在带内' : '在带子附近（±40mil）'}`);
      }
    }
  }
  console.log('');
}
