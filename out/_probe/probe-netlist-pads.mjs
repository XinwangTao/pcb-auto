// 从产物里实测「模组焊盘区的边界」，为计算 _antennaKeepout 提供真数据。
//
// 为什么要实测而不是猜：现有 8 个设计的 _antennaKeepout 是手工调过的
// （A/B 实测：240 mil 版 DRC 叶子 62，10 mil 版 33），值都配了实证说明。
// 自动生成时如果靠猜焊盘边界，要么建出压住焊盘的禁区（NO_WIRES 封死出线 ⇒
// 更多 DRC），要么建出罩不到天线的空区（等于没做）。两种都不会报错。
//
// 数据源优先级：Netlist.json（若含 pad 坐标）> PnP.csv（只有中心）> 放弃并报 2。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = [
  ['esp32-usbc（C3-WROOM-02）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
  ['mic-esp32s3-v5（S3-WROOM-1，已手工配好禁区）', null],
];

// 找一份 mic-esp32s3-v5 的产物
import { readdirSync, statSync } from 'node:fs';
const outDirs = readdirSync('out').filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
  catch { return false; }
});
for (const d of outDirs) {
  try {
    const snap = JSON.parse(readFileSync(join('out', d, '_design.snapshot.json'), 'utf8'));
    if (snap && snap.name === 'ESP32S3_Wireless_Mic_V5' && existsSync(join('out', d, 'Netlist.json'))) {
      DIRS[1][1] = 'out/' + d;
      break;
    }
  } catch { /* 跳过 */ }
}

function shape(o, depth = 0, maxDepth = 3) {
  if (o === null || typeof o !== 'object') return typeof o;
  if (Array.isArray(o)) {
    return `array(${o.length})` + (o.length && depth < maxDepth ? ` of ${shape(o[0], depth + 1, maxDepth)}` : '');
  }
  const keys = Object.keys(o).slice(0, 14);
  return `{${keys.join(',')}${Object.keys(o).length > 14 ? ',…' : ''}}`;
}

for (const [tag, dir] of DIRS) {
  console.log('='.repeat(76));
  if (!dir) { console.log(`${tag}\n  找不到可用产物（跳过）`); continue; }
  console.log(`${tag}\n  ${dir}`);

  const nl = join(dir, 'Netlist.json');
  if (!existsSync(nl)) { console.log('  没有 Netlist.json'); continue; }
  let j;
  try { j = JSON.parse(readFileSync(nl, 'utf8')); } catch (e) {
    console.log('  Netlist.json 解析失败: ' + String((e && e.message) || e).slice(0, 80));
    continue;
  }
  console.log('  形状: ' + shape(j));
  if (j && typeof j === 'object' && !Array.isArray(j)) {
    for (const k of Object.keys(j).slice(0, 12)) {
      console.log(`    ${k}: ${shape(j[k], 1)}`);
    }
  }
  // 找任何含 x/y 坐标的数组，看能否定位到焊盘
  const txt = JSON.stringify(j);
  for (const pat of [/"padX"|"px"|"midX"|"xMm"|"posX"|"pad"/g]) {
    const m = txt.match(pat);
    if (m) console.log(`  含 ${pat} 的命中: ${m.length}`);
  }
  console.log('  片段: ' + txt.slice(0, 300));
}
