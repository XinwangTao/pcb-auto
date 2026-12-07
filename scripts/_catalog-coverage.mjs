#!/usr/bin/env node
// 覆盖率报告：目录里有几条器件、其中几条被配方"感知"到。
//
// 为什么要这个数：目录条数（59）是一个**会骗人的指标**。
// 器件在目录里 ≠ 想法能编译 —— `requirements.js` 的 unsupportedUnserved()
// 判的是 `picked`（配方实际选中的料），目录里躺着但没有任何配方会选它的器件，
// 用户点名时会得到「点名了但装不上」的拒绝。
// 所以真正要看的数是「被配方感知的条数 / 目录总条数」。
//
// 判据（"被感知"的定义，三选一）：
//   1. KEYWORDS 表里作为 lcsc 出现   → 想法里提到它会被 picked 到
//   2. idea2design.js 里出现该料号字面量 → 有配方代码路径会装/判断它
//   3. 目录 parts[].pins 存在且被某个配方引用（上面两条已覆盖，这条不单独算）
//
// 用法：node scripts/_catalog-coverage.mjs [--verbose]
// 退出码：0 总是（这是报告，不是闸门）
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VERBOSE = process.argv.includes('--verbose');

// 走 catalog-index 回填：v2 薄索引把 name/package 折进 tags，
// 不回填只有 lcsc 可用，覆盖率统计会全错。
// catalog-index.js 是 CommonJS，ESM 这边用 createRequire 引它。
const require_ = createRequire(import.meta.url);
const cat = require_('./catalog-index.js').loadCatalog();
const parts = cat.parts || [];
const kwSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'requirements.js'), 'utf8');
const i2dSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'idea2design.js'), 'utf8');

// KEYWORDS 表里的 lcsc：只取 `const KEYWORDS = [` 到它的 `];` 之间
const kwStart = kwSrc.indexOf('const KEYWORDS');
const kwEnd = kwSrc.indexOf('\n];', kwStart);
const kwBlock = kwSrc.slice(kwStart, kwEnd);
const kwLcsc = new Set([...kwBlock.matchAll(/lcsc:\s*'([^']+)'/g)].map((m) => m[1]));

const rows = parts.map((p) => {
  const inKw = kwLcsc.has(p.lcsc);
  // 在 idea2design.js 里作为字面量出现（addPart('Cxxx') / wanted.has('Cxxx') / === 'Cxxx'）
  const inRecipe = new RegExp(`['"]${p.lcsc}['"]`).test(i2dSrc);
  return {
    lcsc: p.lcsc,
    name: p.name,
    designator: p.designator || '',
    role: p.role || '',
    inKw,
    inRecipe,
    perceied: inKw || inRecipe,
  };
});

const aware = rows.filter((r) => r.perceied);
const blind = rows.filter((r) => !r.perceied);

console.log('器件目录覆盖率');
console.log('='.repeat(70));
console.log(`目录总条数        : ${parts.length}`);
console.log(`被配方感知        : ${aware.length}`);
console.log(`  其中 KEYWORDS 命中 : ${rows.filter((r) => r.inKw).length}`);
console.log(`  其中配方代码引用   : ${rows.filter((r) => r.inRecipe).length}`);
console.log(`从未被感知        : ${blind.length}`);
console.log(`覆盖率            : ${aware.length}/${parts.length} = ${(100 * aware.length / parts.length).toFixed(1)}%`);
console.log('');
console.log('（分母=designs/_catalog.json 的 parts 数组；测于本次运行时刻）');

if (VERBOSE || blind.length) {
  console.log('');
  console.log('从未被任何配方感知的器件：');
  for (const r of blind.sort((a, b) => (a.designator || '').localeCompare(b.designator || ''))) {
    console.log(`  ${r.lcsc.padEnd(12)} ${String(r.designator).padEnd(4)} ${String(r.name).slice(0, 30).padEnd(32)} ${String(r.role).slice(0, 34)}`);
  }
}

if (VERBOSE) {
  console.log('');
  console.log('全部条目：');
  for (const r of rows) {
    const tag = r.perceied ? (r.inKw ? 'KW+RECIPE' : 'RECIPE   ') : 'BLIND    ';
    console.log(`  ${tag} ${r.lcsc.padEnd(12)} ${String(r.name).slice(0, 28)}`);
  }
}
