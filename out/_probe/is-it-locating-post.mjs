// 24.62 x 24.62 mil 的 region 是 TYPE-C 定位柱吗？查 NPTH 钻孔文件。
//
// 已知：DRC 报的 Slot Region 障碍物 bbox = [518.86,-282.78,543.48,-258.15]
//       宽高均 24.62 mil（正方形），中心 (531.17, -270.47)
//       第二个在 (302.83, -270.47)
//       getState_Hole 的 holeTypes 只有 ROUND 14 / SLOT 4，没有 24.62 的圆形
//
// 假设：这是 TYPE-C 的定位柱（locating post），在 NPTH 钻孔里。
// 判据：Drill_NPTH_Through.DRL 里应有 24.62 mil 左右的孔，位置在 (531,-270)/(303,-270)。
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const MIL = 39.3700787;

const names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

const read = (n) => execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read(${JSON.stringify(n)}).decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 30 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const TARGETS = [[531.17, -270.47], [302.83, -270.47]];

for (const name of ['Drill_NPTH_Through.DRL', 'Drill_PTH_Through.DRL', 'Drill_PTH_Through_Via.DRL']) {
  if (!names.includes(name)) { console.log(`\n${name}: 不存在`); continue; }
  const body = read(name);
  console.log('\n' + '='.repeat(78));
  console.log(name);

  const tools = new Map();
  for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  console.log('  刀具（mm）：', [...tools.entries()].map(([k, v]) => `T${k}=${v} (${(v * MIL).toFixed(2)} mil)`).join(', '));

  // 逐行：T 选择 + 坐标（可能带 G85）
  const holes = [];
  let tool = null;
  for (const line of body.split('\n')) {
    const tl = line.match(/^T(\d+)\s*$/);
    if (tl) { tool = tl[1]; continue; }
    const g85 = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
    if (g85) {
      holes.push({
        kind: 'slot', tool, dia: tools.get(tool),
        x: (Number(g85[1]) + Number(g85[3])) / 2 * MIL,
        y: (Number(g85[2]) + Number(g85[4])) / 2 * MIL,
        len: Math.hypot(Number(g85[3]) - Number(g85[1]), Number(g85[4]) - Number(g85[2])) * MIL,
      });
      continue;
    }
    const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
    if (p) {
      holes.push({
        kind: 'round', tool, dia: tools.get(tool),
        x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, len: null,
      });
    }
  }

  console.log(`  孔/槽 ${holes.length} 条`);
  // 目标附近
  let hit = 0;
  for (const t of TARGETS) {
    const near = holes.filter((h) => Math.hypot(h.x - t[0], h.y - t[1]) <= 10);
    if (!near.length) continue;
    hit++;
    console.log(`  ★ 目标 (${t[0]}, ${t[1]}) 附近 ${near.length} 个孔：`);
    for (const h of near) {
      console.log(`     ${h.kind} T${h.tool} 直径 ${h.dia}mm = ${(h.dia * MIL).toFixed(2)} mil`
        + `  位置 (${h.x.toFixed(1)}, ${h.y.toFixed(1)})`
        + (h.len != null ? `  槽长 ${h.len.toFixed(1)} mil` : '')
        + `  距 ${Math.hypot(h.x - t[0], h.y - t[1]).toFixed(1)} mil`);
    }
  }
  if (!hit) console.log('  （目标位置附近没有孔）');

  // 列出全部直径分布
  const diaDist = new Map();
  for (const h of holes) {
    const k = `${(h.dia ?? 0) * MIL >= 0 ? (h.dia * MIL).toFixed(2) : '?'} mil`;
    diaDist.set(k, (diaDist.get(k) || 0) + 1);
  }
  console.log('  直径分布：', [...diaDist.entries()].map(([k, v]) => `${k}×${v}`).join(', '));
}

console.log('\n' + '='.repeat(78));
console.log('24.62 mil = ' + (24.62 / MIL).toFixed(4) + ' mm');
console.log('TYPE-C 定位柱常见规格：0.6 mm / 0.65 mm / 0.8 mm');
console.log('24.62 mil 与 0.6mm (23.62 mil) / 0.65mm (25.59 mil) 的比较：');
for (const d of [0.6, 0.625, 0.65]) {
  console.log(`  ${d} mm = ${(d * MIL).toFixed(2)} mil  Δ=${Math.abs(d * MIL - 24.62).toFixed(2)} mil`);
}
