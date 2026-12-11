// 关键检验：上一轮我说「同一块板，一次 0 违规、一次 351 叶子，板子没变」。
// 但如果每次构建都重新布线，那么**板子确实变了** ——
// 0/0 可能是「这次真的没违规」，而不是「没测量」。
//
// 判据：比较同一设计的「0/0 run」与「leaves>0 run」的实际铜层内容。
//   · 若 Gerber 铜层图元数/文件大小差异显著 → 板子不同，两次读数都可合法
//   · 若几乎相同 → 板子相同，读数不同就只能是测量问题
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const TARGETS = [
  ['AI_闭环步进驱动板_55p9fk4', 'AI_闭环步进驱动板_55p9fk4-20261205-162709'],
  ['AI_闭环步进驱动板_55p9fk4', 'AI_闭环步进驱动板_55p9fk4-20261205-164642'],
  ['AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_13pc12u-20261206-135639'],
  ['AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
];

function stats(dir) {
  const p = join('out', dir);
  const out = { dir };
  // _run.json 关键量
  try {
    const j = JSON.parse(readFileSync(join(p, '_run.json'), 'utf8'));
    const g = j.gates || {};
    out.leaves = g.drcLeafCount;
    out.total = g.drcTotalCount;
    out.passed = g.drcPassed;
    out.poured = g.pouredCount;
    out.elapsed = j.elapsedMs ? Math.round(j.elapsedMs / 1000) : null;
    out.components = j.components;
    out.connections = j.connections;
  } catch { /* ignore */ }
  // Gerber.zip 大小 + hash
  const gz = join(p, 'Gerber.zip');
  if (existsSync(gz)) {
    const buf = readFileSync(gz);
    out.gerberBytes = buf.length;
    out.gerberSha = createHash('sha256').update(buf).digest('hex').slice(0, 12);
  }
  // PnP 行数与内容 hash（布局是否变了）
  for (const name of ['PnP.csv', 'BOM.xlsx', 'Netlist.json']) {
    const f = join(p, name);
    if (existsSync(f)) {
      const buf = readFileSync(f);
      out[name] = buf.length;
    }
  }
  // 顶层 GTL 图元数（若有解压后的 gerber）
  return out;
}

const rows = TARGETS.map(([name, dir]) => {
  const s = stats(dir);
  s.name = name;
  return s;
});

const pad = (s, n) => String(s === null || s === undefined ? '-' : s).padEnd(n);
console.log('同一设计不同 run 的实际产物对比');
console.log('='.repeat(100));
console.log(pad('run', 46) + pad('叶子/总', 11) + pad('passed', 8) + pad('Gerber', 10)
  + pad('sha12', 14) + pad('PnP', 9) + pad('耗时', 7));
for (const r of rows) {
  const ts = r.dir.match(/(\d{8}-\d{6})$/);
  console.log(pad((ts ? ts[1] : r.dir).slice(0, 44), 46)
    + pad(`${r.leaves}/${r.total}`, 11)
    + pad(r.passed, 8)
    + pad(r.gerberBytes, 10)
    + pad(r.gerberSha, 14)
    + pad(r['PnP.csv'], 9)
    + pad(r.elapsed, 7));
}

console.log('');
console.log('判读：');
for (const [name] of TARGETS.filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i)) {
  const pair = rows.filter((r) => r.name === name);
  if (pair.length < 2) continue;
  const [a, b] = pair;
  const sameGerber = a.gerberSha && a.gerberSha === b.gerberSha;
  const sizeDiff = a.gerberBytes && b.gerberBytes
    ? Math.abs(a.gerberBytes - b.gerberBytes) / Math.max(a.gerberBytes, b.gerberBytes) : null;
  console.log(`  ${name}`);
  console.log(`    Gerber sha 相同: ${sameGerber}；大小差 ${sizeDiff === null ? 'n/a' : (sizeDiff * 100).toFixed(1) + '%'}`);
  console.log(`    叶子 ${a.leaves} vs ${b.leaves}`);
  if (sameGerber) {
    console.log('    ⇒ **同一份 Gerber 却给出不同 DRC 读数** —— 测量侧的问题');
  } else {
    console.log('    ⇒ Gerber 不同 —— 每次构建重新布线，**板子确实变了**；');
    console.log('      两个读数可以都是合法的，「0/0 = 没测量」的因果推断不成立');
  }
}
