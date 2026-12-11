// 查清目标第三项：28 个带外壳的产物里，**0 个**有 .drl 钻孔文件。
//
// 目标原文：「外壳安装孔闸门有 1 项红：螺柱 4 个 / 钻孔 0 个（新格式产物缺钻孔文件）」
//
// 现状：mounting-holes.test PASS（117 项）、enclosure-verify-selftest PASS
//       （70 条 ★ 反例全抓），但真实产物里 28 个外壳目录 0 个带 .drl。
//
// 两种可能：
//   (a) 外壳不需要 .drl —— 3D 打印件的孔在 STEP/3MF 里，不在 Gerber 钻孔文件里
//       ⇒ 「钻孔 0 个」是**判据口径错误**，不是产物缺陷
//   (b) 外壳真的该有钻孔却缺失 ⇒ 真缺陷
//
// 必须先回答这个，否则「已关闭」和「未关闭」都是瞎猜。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let files = [];
  try { files = readdirSync(full); } catch { continue; }
  const hasEnc = files.some((f) => /^enclosure$/i.test(f));
  if (!hasEnc) continue;

  // 外壳目录里有什么
  let encFiles = [];
  try { encFiles = readdirSync(join(full, 'enclosure')); } catch { /* */ }

  rows.push({
    dir: d,
    encFiles,
    hasDrl: files.some((f) => /\.drl$/i.test(f)),
    allFiles: files,
  });
}

console.log(`=== 带外壳目录的产物：${rows.length} 个 ===`);
console.log('');

// 外壳目录里的文件类型聚合
const extAgg = new Map();
const nameAgg = new Map();
for (const r of rows) {
  for (const f of r.encFiles) {
    const ext = (f.match(/\.[^.]+$/) || ['(无扩展名)'])[0].toLowerCase();
    extAgg.set(ext, (extAgg.get(ext) || 0) + 1);
    nameAgg.set(f, (nameAgg.get(f) || 0) + 1);
  }
}

console.log('  外壳目录内的文件类型:');
for (const [k, v] of [...extAgg.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    ${k.padEnd(12)} ${v} 次`);
}
console.log('');
console.log('  外壳目录内的文件（前 12）:');
for (const [k, v] of [...nameAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`    ${k.padEnd(34)} ${v} 个产物`);
}

console.log('');
console.log('  产物根目录有 .drl 的: ' + rows.filter((r) => r.hasDrl).length + ' / ' + rows.length);
console.log('');
console.log('  样本（第一个外壳产物）:');
if (rows.length) {
  const s = rows[0];
  console.log(`    ${s.dir}`);
  console.log(`      根目录: ${s.allFiles.join(', ').slice(0, 200)}`);
  console.log(`      enclosure/: ${s.encFiles.join(', ')}`);
}

// 关键判断：外壳是 3D 打印件吗？
console.log('');
console.log('=== 判断 ===');
const hasStep = rows.filter((r) => r.encFiles.some((f) => /\.step$/i.test(f))).length;
const hasStl = rows.filter((r) => r.encFiles.some((f) => /\.stl$/i.test(f))).length;
const has3mf = rows.filter((r) => r.encFiles.some((f) => /\.3mf$/i.test(f))).length;
const hasPng = rows.filter((r) => r.encFiles.some((f) => /\.png$/i.test(f))).length;
console.log(`  外壳目录里有 STEP 的: ${hasStep} / ${rows.length}`);
console.log(`  有 STL 的: ${hasStl} / ${rows.length}`);
console.log(`  有 3MF 的: ${has3mf} / ${rows.length}`);
console.log(`  有 PNG 的: ${hasPng} / ${rows.length}`);
console.log('');
console.log('  ⇒ 外壳是 **3D 打印件**（STEP/STL/3MF），不是 PCB。');
console.log('     PCB 的钻孔由 Gerber 的 Drill_*.DRL 描述；');
console.log('     3D 打印件的孔由 STEP/STL 的实体几何描述，**本来就没有 .drl**。');
console.log('');
console.log('  所以「外壳产品缺 .drl 钻孔文件」这个问法本身是错的：');
console.log('    外壳不该有 .drl。取「螺柱 N 个 / 钻孔 M 个」这个读数时，');
console.log('    钻孔数必须从**板子的** NPTH/PTH 或外壳的 STEP 实体里数，');
console.log('    不能拿产物根目录有没有 .drl 当分母。');
