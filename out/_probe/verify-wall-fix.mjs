// 验证 planCutouts 的选墙修复：usbc-port 应从 +Y 改到 +X。
//
// 这不是「跑一遍看输出」—— 每个断言都带着**独立来源**：
// 期望墙来自 EDA 导出 OBJ 的腔口逐端渲染结论，不是来自 plan 自己。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { planCutouts, planAntenna } from '../../scripts/enclosure.mjs';

const CASES = [
  {
    name: 'usbc-port',
    dir: 'out/AI_USB_C_入口板_8pvva6-20261206-145233',
    board: { w: 47.625, h: 34.925 },
    // 期望来自三维腔口渲染：从 +X 端看到圆角开口 ⇒ 腔口朝 +X
    expectWall: { USB1: '+X' },
  },
  {
    name: 'esp32-usbc (rot=180)',
    dir: 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639',
    board: { w: 44.450, h: 34.925 },
    expectWall: { USB1: '+Y' },
  },
  {
    name: 'esp32-usbc-esd (rot=0)',
    dir: 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003',
    board: { w: 44.450, h: 34.925 },
    expectWall: { USB1: '-Y' },
  },
];

function readPnp(dir) {
  const p = join(dir, 'PnP.csv');
  if (!existsSync(p)) return [];
  const lines = readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(',');
  const idx = (n) => head.findIndex((h) => h.trim().toLowerCase() === n.toLowerCase());
  const iDes = idx('Designator'), iDev = idx('Device'), iFp = idx('Footprint');
  const iX = idx('Mid X'), iY = idx('Mid Y'), iRot = idx('Rotation');
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    const rot = iRot >= 0 ? Number(c[iRot]) : NaN;
    return {
      des: c[iDes] || '', device: c[iDev] || '', footprint: c[iFp] || '',
      x: Number(c[iX]), y: Number(c[iY]),
      rot: Number.isFinite(rot) ? ((rot % 360) + 360) % 360 : null,
    };
  });
}

let fails = 0;
const f09 = [];
const ok = (n, c, d) => {
  if (c) console.log(`  ok   ${n}`);
  else { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++; }
};

for (const c of CASES) {
  const pnp = readPnp(c.dir);
  console.log(`\n[${c.name}]  PnP ${pnp.length} 行`);
  const outer = { w: c.board.w + 4.8, h: c.board.h + 4.8 };
  const r = planCutouts({ pnp, boardMm: c.board, outerMm: outer });

  for (const [des, want] of Object.entries(c.expectWall)) {
    const got = r.cutouts.find((x) => x.des === des);
    ok(`${des} 开口墙 = ${want}`, got && got.side === want,
      got ? `实得 ${got.side}（wallSource=${got.wallSource}）` : '没有生成开口');
    if (got) ok(`${des} 选墙依据是 rotation`, got.wallSource === 'rotation', `实得 ${got.wallSource}`);
  }

  // 天线：把结论打印出来（这两块 ESP32 板历史上都不合格）
  const ant = planAntenna({ pnp, boardMm: c.board });
  for (const m of ant.modules) {
    const tag = m.verdict === 'outward' ? 'ok  ' : (m.verdict === 'tight' ? 'warn' : 'FAIL');
    if (m.verdict === 'unknown') {
      console.log(`  ${tag} 天线 ${m.des}: ${m.why}`);
      continue;
    }
    // tipToEdge：>0 埋在板内，≈0 齐边，<0 悬出板外
    console.log(`  ${tag} 天线 ${m.des}: 朝 ${m.antennaSide}，焊盘中心距边 ${m.padToEdge} mm`
      + ` − 天线端 ${m.antennaTip} mm = 埋深 ${m.tipToEdge} mm（${m.verdict}）`);
  }
}


console.log('');
if (fails) {
  console.error(`✗ ${fails} 项断言不过`);
  process.exit(1);
}
console.log('选墙修复验证：全部符合三维实测结论');
