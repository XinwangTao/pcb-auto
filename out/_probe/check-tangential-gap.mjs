// 验证这个缺口是真实的：实际产物里 cutout 的切向位置 vs 连接器的切向位置。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = [
  'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126',
  'out/USBC_Power_ESD-20261208-021522',
];

for (const D of DIRS) {
  console.log('='.repeat(74));
  console.log(D.slice(-30));
  const pf = join(D, 'enclosure', 'proof.json');
  if (!existsSync(pf)) { console.log('  无 proof.json'); continue; }
  const p = JSON.parse(readFileSync(pf, 'utf8'));

  const bw = p.plan.boardMm.w, bh = p.plan.boardMm.h;
  const outerW = p.plan.outerMm.w, outerH = p.plan.outerMm.h;
  console.log(`  boardMm=${bw}×${bh}  outerMm=${outerW}×${outerH}`);

  console.log('  cutouts:');
  for (const c of p.cutouts || []) {
    console.log(`    ${c.des}  side=${c.side}  cx=${c.cx}  cy=${c.cy}  `
      + `sx=${c.sx} sy=${c.sy} sz=${c.sz}  wallSource=${c.wallSource}`);
  }

  // PnP 里连接器的位置
  const pnp = join(D, 'PnP.csv');
  if (existsSync(pnp)) {
    const lines = readFileSync(pnp, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    const hdr = lines[0].split(',');
    const iDes = hdr.indexOf('Designator');
    const iMidX = hdr.findIndex((h) => /Mid X/i.test(h));
    const iMidY = hdr.findIndex((h) => /Mid Y/i.test(h));
    const iRot = hdr.indexOf('Rotation');
    const iFp = hdr.indexOf('Footprint');
    console.log(`  PnP 列: des=${iDes} midX=${iMidX} midY=${iMidY} rot=${iRot}`);
    for (const line of lines.slice(1)) {
      const f = line.split(',');
      const des = f[iDes];
      if (!/^USB|^J1/i.test(des)) continue;
      const x = Number(f[iMidX]), y = Number(f[iMidY]), rot = Number(f[iRot]);
      // 模型坐标
      const mx = x - bw / 2, my = y + bh / 2;
      console.log(`    ${des}  pcb=(${x.toFixed(2)}, ${y.toFixed(2)})  model=(${mx.toFixed(2)}, ${my.toFixed(2)})  rot=${rot}  fp=${f[iFp]}`);

      // 找对应 cutout
      const c = (p.cutouts || []).find((z) => z.des === des);
      if (c) {
        // 法向轴 vs 切向轴
        const isXN = c.side.includes('X');
        const normalModel = isXN ? c.cx : c.cy;
        const tangModel = isXN ? c.cy : c.cx;
        const normalComp = isXN ? mx : my;
        const tangComp = isXN ? my : mx;
        console.log(`      cutout side=${c.side}`);
        console.log(`      法向: cutout=${normalModel}  连接器=${normalComp}  差=${Math.abs(normalModel - normalComp).toFixed(2)} mm`);
        console.log(`      切向: cutout=${tangModel}  连接器=${tangComp}  差=${Math.abs(tangModel - tangComp).toFixed(2)} mm  ← 闸门现在**不查**这个`);
      }
    }
  }
  console.log('');
}
