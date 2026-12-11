// 020725 的 NPTH 钻孔里还有没有那 2 个 0.6mm 定位柱？
// 坐标是否与 090912 相同（同一块板，坐标系应该一致）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';

const DIRS = ['USBC_Power_ESD-20261126-090912', 'USBC_Power_ESD-20261208-020725'];

for (const d of DIRS) {
  console.log('='.repeat(70));
  console.log(d);
  try {
    const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
try:
    print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
except KeyError:
    print('(无 Drill_NPTH_Through.DRL)')
`, join('out', d, 'Gerber.zip')], { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 })
      .replace(/\r\n/g, '\n');

    const tools = new Map();
    for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
    console.log('  工具:', [...tools.entries()].map(([k, v]) => `T${k}=${v}mm`).join(', ') || '(无)');

    const holes = [];
    let tool = null;
    for (const line of body.split('\n')) {
      const tl = line.match(/^T(\d+)\s*$/);
      if (tl) { tool = tl[1]; continue; }
      if (/G85/.test(line)) continue;
      const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
      if (!p) continue;
      const dia = tools.get(tool);
      if (!dia) continue;
      holes.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dia * MIL });
    }
    console.log(`  孔 ${holes.length} 个：`);
    for (const h of holes) {
      const isPost = Math.abs(h.dia - 23.62) < 2;
      console.log(`    (${h.x.toFixed(2)}, ${h.y.toFixed(2)}) Ø${h.dia.toFixed(2)} mil`
        + ` = ${(h.dia / MIL).toFixed(3)} mm${isPost ? '  ★ 0.6mm 定位柱' : ''}`);
    }
  } catch (e) {
    console.log('  读取失败:', String(e.message).split('\n')[0]);
  }
  console.log('');
}

// boardMm 对比
console.log('='.repeat(70));
console.log('两个产物的板尺寸与设计快照 name：');
for (const d of DIRS) {
  try {
    const j = JSON.parse(readFileSync(join('out', d, '_run.json'), 'utf8'));
    console.log(`  ${d.slice(-15)}: ${j.boardWidthMil}×${j.boardHeightMil} mil  name=${j.designName}`);
  } catch {
    try {
      const s = JSON.parse(readFileSync(join('out', d, '_design.snapshot.json'), 'utf8'));
      console.log(`  ${d.slice(-15)}: 无 _run.json  快照 name=${s.name} boardW=${s.boardWidthMil}`);
    } catch { console.log(`  ${d.slice(-15)}: 读不到`); }
  }
}
