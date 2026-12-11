// 查两个步进驱动板：净空盒 y[-1400,-1385] 是否贴板边？设计声明板高多少？
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const CASES = [
  { art: 'out/AI_闭环步进驱动板_50pafnc-20261205-160458', name: 'AI_闭环步进驱动板_50pafnc' },
  { art: 'out/AI_闭环步进驱动板_55p9fk4-20261205-162709', name: 'AI_闭环步进驱动板_55p9fk4' },
  { art: 'out/ESP32S3_Wireless_Mic_V3-20261126-171654', name: 'ESP32S3_Wireless_Mic_V3' },
];

// 设计名 → 文件
const nameToFile = new Map();
for (const f of readdirSync('designs').filter((x) => x.endsWith('.json'))) {
  try {
    const j = JSON.parse(readFileSync(join('designs', f), 'utf8'));
    if (j.name) nameToFile.set(j.name, f);
  } catch { /* */ }
}

for (const c of CASES) {
  console.log('='.repeat(78));
  console.log(c.name);
  const f = nameToFile.get(c.name);
  if (!f) { console.log('  ★ designs/ 里没有对应设计文件'); continue; }
  const d = JSON.parse(readFileSync(join('designs', f), 'utf8'));
  console.log(`  设计文件: designs/${f}`);
  console.log(`  声明板: ${d.boardWidthMil} × ${d.boardHeightMil}`);

  let art = null;
  try { art = JSON.parse(readFileSync(join(c.art, '_run.json'), 'utf8')); } catch { /* */ }
  if (art) {
    console.log(`  产物板: ${art.boardWidthMil} × ${art.boardHeightMil}`);
    const rx = (art.boardWidthMil / d.boardWidthMil).toFixed(4);
    const ry = (art.boardHeightMil / d.boardHeightMil).toFixed(4);
    console.log(`  比例: rx=${rx} ry=${ry}`);
  }

  const ak = d._antennaKeepout;
  if (!ak) { console.log('  ★ 设计没有 _antennaKeepout'); continue; }
  console.log(`  _antennaKeepout: x[${ak.x0},${ak.x1}] y[${ak.y0},${ak.y1}]`);
  const H = d.boardHeightMil;
  const distBottom = Math.abs(ak.y0 + H);
  const distTop = Math.abs(ak.y1);
  console.log(`  距板底 ${distBottom} mil / 距板上边 ${distTop} mil`);
  console.log(`  ⇒ ${distBottom < 20 ? '贴底边 ✓' : distTop < 20 ? '贴上边 ✓' : '**两条边都不贴 ✗**'}`);

  // 声明坐标下，器件是否悬出？
  const pl = (d._placement || {}).U4 || (d._placement || {}).U1;
  if (pl) {
    console.log(`  _placement U4/U1: ${JSON.stringify(pl)}`);
  }
  console.log('');

  // 用声明的板高重算：若 H=声明值，净空盒贴边吗？哪些器件在净空盒下
  if (distBottom > 20 && distTop > 20) {
    console.log('  结论：**净空盒不在任何板边上** —— 这个声明本身可能就是错的，');
    console.log('        或者它原本贴边、后来板尺寸被改过而盒子没跟着改。');
    // 找 git 历史
    try {
      const log = execFileSync('git', ['log', '--oneline', '-3', '--', `designs/${f}`],
        { encoding: 'utf8', timeout: 60000 }).trim();
      console.log(`  git 历史:\n    ${log.split('\n').join('\n    ')}`);
    } catch { /* */ }
  }
}
