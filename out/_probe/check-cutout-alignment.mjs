// 全面核对「开口 vs 连接器」的对齐：切向位置、切向跨度、z 覆盖。
// 目的：找出闸门看不见的东西，并用真实数据确认现在到底对不对。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 连接器外形尺寸（mm）——来自之前实测：USB-C solid 7.90 × 8.94 × 4.09
const CONN = {
  usbc: { w: 8.94, d: 7.90, h: 4.09, note: 'USB-C 16P 实体外包络（实测）' },
};

const DIRS = [
  'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126',
  'out/USBC_Power_ESD-20261208-021522',
];

function readPnp(p) {
  const lines = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const hdr = lines[0].split(',');
  const iDes = hdr.indexOf('Designator');
  const iMidX = hdr.findIndex((h) => /Mid X/i.test(h));
  const iMidY = hdr.findIndex((h) => /Mid Y/i.test(h));
  const iRot = hdr.indexOf('Rotation');
  const iFp = hdr.indexOf('Footprint');
  return lines.slice(1).map((l) => {
    const f = l.split(',');
    return {
      des: f[iDes], x: Number(f[iMidX]), y: Number(f[iMidY]),
      rot: Number(f[iRot]), fp: f[iFp],
    };
  });
}

for (const D of DIRS) {
  console.log('='.repeat(78));
  console.log(D.slice(-32));
  const pf = join(D, 'enclosure', 'proof.json');
  if (!existsSync(pf)) { console.log('  无 proof.json'); continue; }
  const p = JSON.parse(readFileSync(pf, 'utf8'));
  const bw = p.plan.boardMm.w, bh = p.plan.boardMm.h;
  const rows = readPnp(join(D, 'PnP.csv'));

  for (const c of p.cutouts || []) {
    const row = rows.find((r) => r.des === c.des);
    if (!row) { console.log(`  ${c.des}: PnP 里找不到`); continue; }
    const mx = row.x - bw / 2;
    const my = row.y + bh / 2;
    const isXN = c.side.includes('X');
    const tang = isXN ? c.cy : c.cx;           // 开口切向中心
    const tangConn = isXN ? my : mx;           // 连接器切向中心
    const cutW = isXN ? c.sy : c.sx;           // 开口切向跨度
    const connW = CONN.usbc.w;                 // 连接器切向宽度

    console.log(`  ${c.des}  side=${c.side}  ${row.fp}`);
    console.log(`    切向中心:  开口=${tang.toFixed(3)}  连接器=${tangConn.toFixed(3)}`
      + `  偏差=${Math.abs(tang - tangConn).toFixed(3)} mm`);
    console.log(`    切向跨度:  开口=${cutW}  连接器=${connW}`
      + `  余量=${(cutW - connW).toFixed(2)} mm（每边 ${((cutW - connW) / 2).toFixed(2)}）`);
    // 开口的切向区间 vs 连接器的切向区间 —— 连接器必须完全落在开口内
    const cutLo = tang - cutW / 2, cutHi = tang + cutW / 2;
    const conLo = tangConn - connW / 2, conHi = tangConn + connW / 2;
    const contained = conLo >= cutLo - 0.01 && conHi <= cutHi + 0.01;
    console.log(`    开口区间=[${cutLo.toFixed(2)}, ${cutHi.toFixed(2)}]  `
      + `连接器区间=[${conLo.toFixed(2)}, ${conHi.toFixed(2)}]  `
      + `${contained ? '✓ 连接器完全在开口内' : '✗ 连接器超出开口'}`);

    // z 覆盖：开口 z 区间 vs 连接器 z 区间（连接器高 4.09mm，中心在板面上方？）
    const cutZLo = c.cz - c.sz / 2, cutZHi = c.cz + c.sz / 2;
    console.log(`    开口 z=[${cutZLo.toFixed(2)}, ${cutZHi.toFixed(2)}]  跨度=${c.sz}`);
    // 连接器 z 中心：闸门里 pcbBottom/pcbTop 来自 plan，这里用板厚推算
    console.log(`    连接器 z 高度=${CONN.usbc.h} mm（需被开口 z 区间覆盖）`);
  }
  console.log('');
}
