// G85 槽段 0 条 —— 换个方向：把钻孔文件里跟 T02/T03 有关的行全部打出来，
// 看槽到底用什么语法表示（G85 / M15G85 / 别的）。
import { execFileSync } from 'node:child_process';

const ZIP = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

const body = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 60000, maxBuffer: 20 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const lines = body.split('\n');
console.log('总行数:', lines.length);
console.log('=== 前 30 行 ===');
for (const l of lines.slice(0, 30)) console.log('  ' + l);

console.log('\n=== 含 G85 的行 ===');
const g85 = lines.filter((l) => /G85/.test(l));
console.log('  数量:', g85.length);
for (const l of g85.slice(0, 10)) console.log('    ' + l);

console.log('\n=== 含 T02 或 T03 的行（前后各 3 行） ===');
lines.forEach((l, i) => {
  if (/T0[23]\s*$/.test(l) || /T0[23][^0-9]/.test(l)) {
    console.log(`  [${i}] 上下文：`);
    for (let k = Math.max(0, i - 2); k < Math.min(lines.length, i + 6); k++) {
      console.log(`     ${k === i ? '>' : ' '} ${lines[k]}`);
    }
  }
});

console.log('\n=== 含 SLOT / M15 / M16 / G00 的行 ===');
for (const pat of ['SLOT', 'M15', 'M16', 'G00']) {
  const hit = lines.filter((l) => l.includes(pat));
  console.log(`  ${pat}: ${hit.length} 行  ${hit.slice(0, 3).join(' | ')}`);
}

// 统计所有不同的指令行形状
console.log('\n=== 不同的坐标行形状（取前 12 种） ===');
const shapes = new Map();
for (const l of lines) {
  if (!/X/.test(l)) continue;
  const shape = l.replace(/-?\d+/g, 'N');
  shapes.set(shape, (shapes.get(shape) || 0) + 1);
}
for (const [k, v] of [...shapes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`  ${String(v).padStart(4)}x  ${k}`);
}
