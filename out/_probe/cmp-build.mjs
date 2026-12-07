// 对比新旧产物：板框、DRC、以及天线最终埋深。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OLD = 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639';
const NEW = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-194455';
const MM = 0.0254;

function pnpOf(dir) {
  const p = join(dir, 'PnP.csv');
  if (!existsSync(p)) return null;
  const lines = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (n) => head.indexOf(n);
  const iD = idx('designator'), iX = idx('mid x'), iY = idx('mid y'), iR = idx('rotation');
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    return { des: (c[iD] || '').trim(), x: Number(c[iX]), y: Number(c[iY]), rot: Number(c[iR]) };
  });
}

function antennaOf(dir) {
  const rj = join(dir, '_run.json');
  if (!existsSync(rj)) return null;
  const j = JSON.parse(readFileSync(rj, 'utf8'));
  const rows = pnpOf(dir);
  if (!rows) return null;
  const u1 = rows.find((r) => r.des === 'U1');
  if (!u1) return null;
  const W = j.boardWidthMil * MM, H = j.boardHeightMil * MM;
  const antTip = 13.10, back = 6.90;
  const ang = ((u1.rot + 90) % 360 + 360) % 360;
  const side = [{ s: '+X', a: 0 }, { s: '+Y', a: 90 }, { s: '-X', a: 180 }, { s: '-Y', a: 270 }]
    .reduce((b, c) => { const d = Math.abs(((c.a - ang + 540) % 360) - 180); return d < b.d ? { s: c.s, d } : b; },
      { s: '+Y', d: 999 }).s;
  const dPad = { '+X': W - u1.x, '-X': u1.x, '+Y': -u1.y, '-Y': H + u1.y }[side];
  return { W, H, u1, side, dPad, buried: dPad - antTip, j };
}

for (const [tag, dir] of [['旧', OLD], ['新', NEW]]) {
  const a = antennaOf(dir);
  if (!a) { console.log(`  ${tag}: 缺 _run.json 或 PnP`); continue; }
  const g = a.j.gates || {};
  console.log(`  ${tag}  ${a.j.boardWidthMil}×${a.j.boardHeightMil} mil = ${a.W.toFixed(2)}×${a.H.toFixed(2)} mm`);
  console.log(`      ok=${a.j.ok}  策略=${a.j.strategy || '(无)'}  DRC通过=${a.j.drcPassed}  违规组=${a.j.drcViolations}`);
  console.log(`      U1 @(${a.u1.x.toFixed(3)}, ${a.u1.y.toFixed(3)}) rot=${a.u1.rot} → 天线朝 ${a.side}`);
  console.log(`      焊盘中心距该边 ${a.dPad.toFixed(2)}mm − 天线端 13.10 = 埋深 ${a.buried.toFixed(2)}mm`);
}
