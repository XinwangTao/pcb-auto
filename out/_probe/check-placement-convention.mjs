// 校验 _placement 的坐标口径：拿已有 mic 板产物，把设计里的 mil 坐标
// 与产物 PnP 的 mm 坐标对照。口径错了（比如 mil/mm 混用、y 符号反），
// 手工摆放会把整块板的器件摆到板外 —— 这种错必须在动设计文件前钉死。
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DESIGNS = ['mic-esp32s3-v6a-usb', 'mic-esp32s3-v5', 'mic-esp32s3-v4', 'd14b-stepper-closed-loop'];
const MM_PER_MIL = 0.0254;

const runs = readdirSync('out').filter((d) => !d.startsWith('_'));
const byName = new Map();
for (const d of runs) {
  const snap = join('out', d, '_design.snapshot.json');
  if (!existsSync(snap)) continue;
  let j;
  try { j = JSON.parse(readFileSync(snap, 'utf8')); } catch { continue; }
  for (const n of [j.name, j.friendly].filter(Boolean)) byName.set(n, d);
}

function readPnp(dir) {
  const p = join(dir, 'PnP.csv');
  if (!existsSync(p)) return [];
  const lines = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const iDes = head.indexOf('designator'), iX = head.indexOf('mid x'), iY = head.indexOf('mid y');
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    return { des: (c[iDes] || '').trim(), x: Number(c[iX]), y: Number(c[iY]) };
  });
}

for (const dn of DESIGNS) {
  const dp = join('designs', dn + '.json');
  if (!existsSync(dp)) continue;
  const D = JSON.parse(readFileSync(dp, 'utf8'));
  if (!D._placement) continue;
  const runName = [D.name, D.friendly].filter(Boolean).find((n) => byName.has(n));
  if (!runName) { console.log(`\n[${dn}] 找不到对应产物`); continue; }
  const dir = join('out', byName.get(runName));
  const pnp = readPnp(dir);
  console.log(`\n[${dn}] 产物 ${byName.get(runName)}  PnP ${pnp.length} 行`);
  console.log('  位号  _placement(mil)        PnP(mm)              换算后(mil)          一致?');
  let bad = 0;
  for (const des of Object.keys(D._placement)) {
    const t = D._placement[des];
    const r = pnp.find((p) => p.des === des);
    if (!r) { console.log(`  ${des.padEnd(5)} ${String(t.x).padStart(6)},${String(t.y).padStart(6)}   (PnP 无此位号)`); continue; }
    const mx = r.x / MM_PER_MIL, my = r.y / MM_PER_MIL;
    const okX = Math.abs(mx - t.x) <= 5, okY = Math.abs(my - t.y) <= 5;
    if (!okX || !okY) bad++;
    console.log(`  ${des.padEnd(5)} ${String(t.x).padStart(6)},${String(t.y).padStart(6)}   `
      + `${r.x.toFixed(2).padStart(7)},${r.y.toFixed(2).padStart(8)}   `
      + `${mx.toFixed(0).padStart(6)},${my.toFixed(0).padStart(7)}   ${okX && okY ? '✓' : '✗'}`);
  }
  console.log(`  ⇒ ${bad === 0 ? '口径一致：_placement 是 mil，y 与 PnP 同号（向下为负）' : `${bad} 个对不上 —— 口径需要重新确认`}`);
}
