// 确认：expand-1.25x 改变了板尺寸，但设计里的绝对坐标（_placement / _antennaKeepout）没跟着变。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const CASES = [
  { design: 'designs/esp32-usbc-esd.json', art: 'out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530', label: '15pl29e 重建' },
  { design: 'designs/esp32-usbc.json', art: 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126', label: '13pc12u 通过版' },
];

for (const c of CASES) {
  console.log('='.repeat(76));
  console.log(c.label);
  const d = JSON.parse(readFileSync(c.design, 'utf8'));
  console.log(`  设计声明: ${d.boardWidthMil} × ${d.boardHeightMil}`);
  const ak = d._antennaKeepout;
  if (ak) console.log(`  _antennaKeepout: x[${ak.x0},${ak.x1}] y[${ak.y0},${ak.y1}]`);
  const pl = d._placement || {};
  for (const [k, v] of Object.entries(pl)) {
    if (typeof v === 'object' && v.x !== undefined) {
      console.log(`  _placement.${k}: (${v.x}, ${v.y}) rot=${v.rot ?? '-'}`);
    }
  }

  if (!existsSync(join(c.art, '_run.json'))) { console.log('  无 _run.json'); continue; }
  const r = JSON.parse(readFileSync(join(c.art, '_run.json'), 'utf8'));
  console.log(`  产物实际: ${r.boardWidthMil} × ${r.boardHeightMil}`);
  const sameW = r.boardWidthMil === d.boardWidthMil;
  const sameH = r.boardHeightMil === d.boardHeightMil;
  console.log(`  宽度${sameW ? '一致 ✓' : `不一致 ✗ 差 ${r.boardWidthMil - d.boardWidthMil}`}`
    + `  高度${sameH ? '一致 ✓' : `不一致 ✗ 差 ${r.boardHeightMil - d.boardHeightMil}`}`);

  if (!sameW || !sameH) {
    // 推算：如果 expand 了 1.25x，绝对坐标需要怎么变换？
    const rx = r.boardWidthMil / d.boardWidthMil;
    const ry = r.boardHeightMil / d.boardHeightMil;
    console.log(`  比例 rx=${rx.toFixed(4)} ry=${ry.toFixed(4)}`);
    if (ak) {
      console.log('  _antennaKeepout 在产物坐标系里应变成（模型系：x 相对板中心，y 相对板中心）:');
      // 设计坐标是 PCB 绝对坐标（x: 0..W，y: -H..0）
      // 模型系: modelX = pcbX - W/2, modelY = pcbY + H/2
      const centre = (w, h) => ({ cx: w / 2, cy: -h / 2 });
      const dC = centre(d.boardWidthMil, d.boardHeightMil);
      const rC = centre(r.boardWidthMil, r.boardHeightMil);
      console.log(`    设计板中心 PCB=(${dC.cx}, ${dC.cy})  产物板中心 PCB=(${rC.cx}, ${rC.cy})`);
      console.log(`    新框（保持相对板中心的偏移 × 比例）:`);
      const nx0 = rC.cx + (ak.x0 - dC.cx) * rx;
      const nx1 = rC.cx + (ak.x1 - dC.cx) * rx;
      const ny0 = rC.cy + (ak.y0 - dC.cy) * ry;
      const ny1 = rC.cy + (ak.y1 - dC.cy) * ry;
      console.log(`      x[${nx0.toFixed(1)}, ${nx1.toFixed(1)}] y[${ny0.toFixed(1)}, ${ny1.toFixed(1)}]`);
    }
  }
  // 错误列表
  const errs = [];
  try {
    const rj = JSON.parse(readFileSync(join(c.art, '_run.json'), 'utf8'));
    if (rj.gates && rj.gates.errorList) errs.push(...rj.gates.errorList);
  } catch { /* ignore */ }
  if (errs.length) {
    console.log('  产物错误:');
    for (const e of errs) console.log(`    ✗ ${e}`);
  } else {
    console.log('  产物错误: 无');
  }
  console.log('');
}
