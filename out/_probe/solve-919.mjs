// 查清 919x919 mil 障碍物：从设计 JSON 反推它属于哪个器件。
//
// 已知：
//   clearanceSkipNoPush: obstacleType="SMD Pad", padKind="POLYGON",
//     objId="7a303e0aaf588313e35", obsSrc="contour",
//     obsBox=[-263,-263,656,656], obsWH=[919,919], viol=[617,-231]
//   clearDiag: at=[617,-231]
//
// 板 1625x3700，器件 y 全是负数。
// obsBox 的 y 上限 +656 是正数 => 这不是板坐标，可能是相对某处的局部坐标。
import { readFileSync } from 'node:fs';

const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));
const pl = design._placement || {};

const OBS = { x0: -263, y0: -263, x1: 656, y1: 656 };
const CENTER = [(OBS.x0 + OBS.x1) / 2, (OBS.y0 + OBS.y1) / 2];
const VIOL = [617, -231];
const MIL = 39.3700787;

console.log('=== 已知 ===');
console.log(`  obsBox  ${JSON.stringify([OBS.x0, OBS.y0, OBS.x1, OBS.y1])}`);
console.log(`  中心     ${JSON.stringify(CENTER)}   尺寸 ${OBS.x1 - OBS.x0} x ${OBS.y1 - OBS.y0}`);
console.log(`  违规点   ${JSON.stringify(VIOL)}`);

console.log('');
console.log('=== 假设1：obsBox 是板坐标（直接比对）===');
const inBoardX = OBS.x0 >= -10 && OBS.x1 <= 1625 + 10;
const inBoardY = OBS.y0 >= -3700 - 10 && OBS.y1 <= 10;
console.log(`  X 在板内 ${inBoardX}   Y 在板内 ${inBoardY}`
  + `  => ${inBoardX && inBoardY ? '可能' : '**不可能**（y 上限 +656，板 y 在 [-3700,0]）'}`);

console.log('');
console.log('=== 假设2：obsBox 是「器件中心 + 相对坐标」 ===');
for (const [des, p] of Object.entries(pl)) {
  const absX = p.x + CENTER[0];
  const absY = p.y + CENTER[1];
  const dViol = Math.hypot(absX - VIOL[0], absY - VIOL[1]);
  const dB = [p.x + OBS.x0, p.y + OBS.y0, p.x + OBS.x1, p.y + OBS.y1];
  const covers = VIOL[0] >= dB[0] && VIOL[0] <= dB[2]
    && VIOL[1] >= dB[1] && VIOL[1] <= dB[3];
  if (dViol < 500 || covers) {
    console.log(`  ${des.padEnd(5)} (${p.x}, ${p.y}) -> 偏移后中心 (${Math.round(absX)}, ${Math.round(absY)})`
      + `  距违规 ${Math.round(dViol)}  覆盖=${covers}`);
  }
}

console.log('');
console.log('=== 假设3：违规点 - obsBox 是否落在板内 ===');
const cand = [
  Math.min(VIOL[0] - OBS.x0, VIOL[0] - OBS.x1),
  Math.min(VIOL[1] - OBS.y0, VIOL[1] - OBS.y1),
  Math.max(VIOL[0] - OBS.x0, VIOL[0] - OBS.x1),
  Math.max(VIOL[1] - OBS.y0, VIOL[1] - OBS.y1),
];
console.log(`  规范化 [${cand.map(Math.round)}]`);
if (cand[0] >= -10 && cand[2] <= 1625 + 10 && cand[1] >= -3700 - 10 && cand[3] <= 10) {
  console.log('  * 落在板内 —— 可能成立');
  for (const [des, p] of Object.entries(pl)) {
    if (p.x >= cand[0] - 30 && p.x <= cand[2] + 30
      && p.y >= cand[1] - 30 && p.y <= cand[3] + 30) {
      console.log(`    器件 ${des} (${p.x}, ${p.y}) 在该范围内`);
    }
  }
} else {
  console.log('  不在板内 => 不成立');
}

console.log('');
console.log('=== 假设4：919 接近什么已知尺寸 ===');
for (const [name, mm] of [
  ['ESP32-C3-WROOM-02 长 20mm', 20.0 * MIL],
  ['ESP32-C3-WROOM-02 宽 18.02mm', 18.02 * MIL],
  ['ESP32-S3-WROOM-1 长 25.56mm', 25.56 * MIL],
  ['板宽 1625 的一半', 1625 / 2],
  ['板高 3700 / 4', 3700 / 4],
  ['919 的一半', 919 / 2],
]) {
  const mil = Math.round(mm);
  const mark = Math.abs(mil - 919) < 25 ? '  * 接近' : '';
  console.log(`  ${name.padEnd(28)} ${String(mil).padStart(5)} mil${mark}`);
}

console.log('');
console.log('=== 假设5：obsBox 与违规点相对位置 ===');
console.log(`  违规点相对 obsBox 左边界: ${VIOL[0] - OBS.x0} mil`);
console.log(`  违规点相对 obsBox 右边界: ${VIOL[0] - OBS.x1} mil`);
console.log(`  违规点相对 obsBox 下边界: ${VIOL[1] - OBS.y0} mil`);
console.log(`  违规点相对 obsBox 上边界: ${VIOL[1] - OBS.y1} mil`);
console.log(`  => 违规点在盒子 ${VIOL[0] > OBS.x0 && VIOL[0] < OBS.x1 && VIOL[1] > OBS.y0 && VIOL[1] < OBS.y1 ? '**内部**' : '外部'}`);
