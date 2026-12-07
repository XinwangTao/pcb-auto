#!/usr/bin/env node
// _catalog-verify.mjs —— 器件目录闸门：核对「每个料号都真实可查、且库分类已知」。
//
// ── 这个闸门要挡什么错 ─────────────────────────────────────────────
// 1. **目录写错料号**：手抄的料号打错一位，EDA 查不到 → 板子做出来没有那个件。
// 2. **库分类缺失**：改造成「不自建素材库」后，Basic/Extended 从 EDA 实时取。
//    若某料号缓存缺失，就没人知道它要不要收上料费 —— 这类"不知道"不能静默通过。
// 3. **扩展库上料费失控**：一块板若用了 N 种扩展库料号，上料费 ≈ N × $3。
//    这个数字必须能看见，否则"可打样"会给出一个经济上荒唐的结论。
//
// ── 为什么费用只报告、不让 fabcheck 变红 ───────────────────────────
// 「能不能下单」是 fabcheck 的判据（几何/DRC/格式），「贵不贵」是另一回事。
// 把费用塞进 fabcheck 会让两个不同的问题互相污染 —— 而且会立刻让 15 个既有板型
// 全部变红（它们大多用扩展库 IC，这是正常的）。所以本闸门**只报告**，
// 但要求报告本身完整（每个料号都要有分类），不完整才红。
//
// ── 退出码（与仓库其它闸门一致）────────────────────────────────────
//   0 = 通过（全部料号可查 + 分类齐全）
//   1 = 发现问题（有料号查不到 / 分类为空）
//   2 = 环境问题（缓存目录不存在等）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT } from './eda-parts.mjs';

// 缓存目录：必须与 scripts/catalog-index.js 的 cacheDir() 用**同一个**解析规则。
//
// ⚠ 这里原来硬编码 `join(ROOT,'out','_edacache')`，不认 PCB_AUTO_EDACACHE。
//   后果：闸门和加载器能看**不同**的缓存 —— 自测里设了环境变量喂坏数据，
//   闸门却还在读真实缓存，于是「测了个寂寞」，还给出 PASS。
//   一个不认自己文档里写的覆盖变量的闸门，等于把测试接口焊死。
const CACHE_DIR = process.env.PCB_AUTO_EDACACHE || join(ROOT, 'out', '_edacache');
// 允许用环境变量指向另一份目录：测试要能喂一个「故意不合规」的目录进来
// 证明本闸门会红。闸门如果只能在真实数据上跑，就永远测不出它是否还活着。
const CATALOG = process.env.PCB_AUTO_CATALOG || join(ROOT, 'designs', '_catalog.json');
const REPORT_DIR = process.env.PCB_AUTO_REPORT_DIR || join(ROOT, 'out', '_reports');
const argv = process.argv.slice(2);
const verbose = argv.includes('--verbose');

if (!existsSync(CATALOG)) {
  console.error(`找不到 ${CATALOG}`);
  process.exit(2);
}

const cat = JSON.parse(readFileSync(CATALOG, 'utf8'));
const parts = cat.parts || [];
if (!parts.length) {
  console.error('目录里没有 parts');
  process.exit(2);
}

// ── 缓存目录整体不存在 ⇒ 环境问题（2），不是「发现失败」（1）────────
//
// 为什么这条必须单独判：
// `out/_edacache/` 里是 61 份 EDA 实测缓存，而 `out/` 被 .gitignore 排除。
// 所以在**全新 clone / CI** 上这个目录根本不存在 —— 61 条全部「缓存缺失」，
// 闸门会报 exit 1（发现失败）。但那是这台机器没跑过 EDA 查询，不是目录数据坏了。
// 两者处置完全相反：一个是「去修数据」，一个是「去跑一次 eda-parts --refresh」。
//
// 仓库契约写得很清楚：0 通过 / 1 发现了失败 / 2 环境问题（缺 git / python / pwsh）。
// 「缺缓存」属于第二类。判 1 会让 CI 永远红，而红灯指向一个不存在的 bug。
const cacheAllMissing = !existsSync(CACHE_DIR);
if (cacheAllMissing) {
  console.error(`找不到 EDA 缓存目录：${CACHE_DIR}`);
  console.error('  这是**环境问题**（exit 2），不是目录数据有错。');
  console.error('  out/ 不入库，全新 clone 上必然没有它。先跑一次：');
  console.error('    node scripts/eda-parts.mjs --refresh --all');
  console.error('  （需要 lceda-pro 可执行；跑完会生成 61 份缓存，之后再验本闸门。）');
  process.exit(2);
}

// ── 0. v2 薄索引契约：只许这 6 个键 ────────────────────────────────
// 「不自建素材库」的硬约束就是这条：器件事实（封装/厂商/Basic-Extended/
// datasheet/3D 模型）不许写进目录，否则它又是一份会腐的手抄副本。
// 历史字段允许折叠进 tags（alias:/pkg:/was:/trusted:/note:），由
// scripts/catalog-index.js 在加载时回填 —— 那是快照，不是权威副本。
const ALLOWED_KEYS = ['lcsc', 'tags', 'designator', 'role', 'pins', 'netHints'];
// 必需键 vs 形状检查（这两个要分开，否则会给合法数据报红）
//
// ⚠ 原来只查「多余键」，不查「缺失键」——
//   于是把一条改成 `{"lcsc":"C86346"}`（其余全丢）闸门照样 PASS，
//   给出「目录合规」的假保证；而 idea2design 编译时直接
//   `TypeError: Cannot read properties of undefined (reading 'VDD')`。
//   一个只拒绝多余、不要求必需的 schema 检查，等于没检查。
//
// 但**不能**把 pins 列进必需：实测 9/61 条没有 pins，都是电阻/电容这类
// 无源件 —— 它们本来就没有引脚名。把合法状态报成红，闸门就会教人忽略它。
// 所以：lcsc/tags/designator/role 必须有（这 4 个缺任何一个都必然炸配方）；
// pins/netHints 允许缺席。
//
// ⚠ 而且**不要**给它们定形状。实测 netHints 是**自由文本字符串**
//   （'I2C 从机，SDA/SCL 需上拉 4.7k'），不是对象。
//   我第一版按 {"应为对象"} 判，把 61 条全报红 —— 那是拿想象的结构去约束真实数据。
//   改 schema 之前先看数据长什么样。
const REQUIRED_KEYS = ['lcsc', 'tags', 'designator', 'role'];
const schemaBad = [];
for (const p of parts) {
  const extra = Object.keys(p).filter((k) => !ALLOWED_KEYS.includes(k));
  const lack = REQUIRED_KEYS.filter((k) => !(k in p) || p[k] === undefined || p[k] === null);
  const tagShapeBad = 'tags' in p && !Array.isArray(p.tags);
  const desShapeBad = 'designator' in p && typeof p.designator !== 'string';
  if (extra.length || lack.length || tagShapeBad || desShapeBad) {
    schemaBad.push({ lcsc: p.lcsc, extra, lack, tagShapeBad, desShapeBad });
  }
}
const schemaOk = schemaBad.length === 0 && Number(cat.version) === 2;

const rows = [];
const missing = [];
const noClass = [];

for (const p of parts) {
  const f = join(CACHE_DIR, p.lcsc + '.json');
  if (!existsSync(f)) {
    missing.push(p.lcsc);
    rows.push({ lcsc: p.lcsc, ok: false, why: '缓存缺失' });
    continue;
  }
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); }
  catch { missing.push(p.lcsc); rows.push({ lcsc: p.lcsc, ok: false, why: '缓存损坏' }); continue; }

  const klass = (j.partClass || '').trim();
  if (!klass) noClass.push(p.lcsc);
  rows.push({
    lcsc: p.lcsc, ok: !!klass, klass,
    name: j.name || '', fp: j.footprintName || '',
    mfr: j.manufacturer || '', desc: j.description || '',
    tags: p.tags || [],
  });
}

// ── 统计 ────────────────────────────────────────────────────────────
const basic = rows.filter((r) => r.klass === 'Basic Part');
const extended = rows.filter((r) => r.klass === 'Extended Part');
const other = rows.filter((r) => r.ok && r.klass !== 'Basic Part' && r.klass !== 'Extended Part');

// 上料费估算：嘉立创对每个独特扩展库料号收一次上料费，约 $3。
// 这不是报价，是量级参考 —— 所以写成 "≈" 并给出单价来源说明。
const EXT_FEE_USD = 3;
const estFee = extended.length * EXT_FEE_USD;

console.log('器件目录闸门');
console.log('='.repeat(62));
console.log(`  目录料号        : ${parts.length}`);
console.log(`  可查（有缓存）  : ${rows.filter((r) => r.ok).length}`);
console.log(`  基础库 Basic    : ${basic.length}`);
console.log(`  扩展库 Extended : ${extended.length}`);
if (other.length) console.log(`  其它分类        : ${other.length}  ${other.map((r) => r.klass).join(',')}`);
console.log(`  扩展料上料费估算: ≈ $${estFee}（${extended.length} 种 × $${EXT_FEE_USD}，仅量级参考非报价）`);

if (verbose) {
  console.log('\n  ── 基础库（免上料费）──');
  for (const r of basic) console.log(`    ${r.lcsc.padEnd(12)} ${r.name.slice(0, 28).padEnd(28)} ${r.fp}`);
  console.log('\n  ── 扩展库（每个收上料费）──');
  for (const r of extended) console.log(`    ${r.lcsc.padEnd(12)} ${r.name.slice(0, 28).padEnd(28)} ${r.fp}`);
}

// ── 漂移比对：手抄字段必须与 EDA 实测一致 ──────────────────────────
// 「不自建素材库」的落地方式：**EDA 是唯一权威**。
// v2 目录里已经不留 name/package/class 这些字段了，但有折叠**快照**：
//   pkg:<封装>   was:basic|extended
// 快照会腐（这就是自建素材库的固有毛病），所以这里拿快照与 EDA 实测比对。
//
// ⚠ 这个比对必须读**标签**，不能读回填后的字段：
//   catalog-index.js 回填时对 package/class 是「EDA 优先」，
//   所以回填后的值天然等于 EDA —— 拿它来比是**同义反复**，
//   闸门看着绿，实际什么都没检。本文件因此直接解标签。
const tagOf = (p, prefix) => {
  for (const t of p.tags || []) if (typeof t === 'string' && t.startsWith(prefix)) return t.slice(prefix.length);
  return undefined;
};

const drift = [];
for (const p of parts) {
  const f = join(CACHE_DIR, p.lcsc + '.json');
  if (!existsSync(f)) continue;                    // 缺失上面已记
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }

  // ① 封装快照 vs EDA
  // 不比 `alias:` —— 那是给人看的短别名（`RP2040`），EDA 是完整型号
  // （`RP2040_C2040`）。两者都真，用途不同。
  //
  // ② 有漂移**不判红**，只告警。实测 EDA 的 footprintName 并不总是更准：
  //    `C9900013585` 目录写 `SMD,WHC1265;12x12x6.5`（干净），
  //    EDA 返回 `L&#62;33UH,8.5A;SMD,...`（含 HTML 实体、是拼接串）。
  //    盲目「以 EDA 为准」会把好数据换成脏数据。所以只摆差异，人再判断。
  //    据此已修掉的真缺陷：C16581/C131337 的 class（上料费算错）、
  //    C2827625 的 package（SOD-523 → SOT-353，封装错）。
  const pkgTag = tagOf(p, 'pkg:');
  const edaFp = (j.footprintName || '').trim();
  if (pkgTag !== undefined && edaFp && pkgTag.trim() !== edaFp) {
    drift.push({ lcsc: p.lcsc, field: 'pkg:', catalog: pkgTag, eda: edaFp });
  }
  const wasTag = tagOf(p, 'was:');
  const edaCls = (j.partClass || '').trim();
  if (wasTag !== undefined && edaCls) {
    const want = String(wasTag).toLowerCase().includes('basic') ? 'Basic Part' : 'Extended Part';
    if (want !== edaCls) drift.push({ lcsc: p.lcsc, field: 'was:', catalog: want, eda: edaCls });
  }
}

if (drift.length) {
  console.log(`\n  ⚠ 目录手抄字段与 EDA 实测不一致：${drift.length} 处`);
  for (const d of drift.slice(0, 15)) {
    console.log(`    ${d.lcsc.padEnd(12)} ${d.field.padEnd(9)} 目录=${d.catalog.slice(0, 30)}  EDA=${d.eda.slice(0, 30)}`);
  }
  if (drift.length > 15) console.log(`    … 还有 ${drift.length - 15} 处`);
}


// ── 报告落盘（可被文档引用）────────────────────────────────────────
const report = {
  generatedAt: new Date().toISOString(),
  drift,
  total: parts.length,
  resolvable: rows.filter((r) => r.ok).length,
  basic: basic.length,
  extended: extended.length,
  other: other.length,
  estFabFeeUsd: estFee,
  missing,
  noClass,
  driftTotal: drift.length,
  schemaOk,
  schemaBad,
  rows,
};
mkdirSync(REPORT_DIR, { recursive: true });
writeFileSync(join(REPORT_DIR, 'part-class.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

const md = [
  '# 器件库分类报告',
  '',
  `> 生成于 ${report.generatedAt}。料号事实由嘉立创 EDA 实时查询后缓存，**不是手抄**。`,
  '',
  '## 汇总',
  '',
  '| 项 | 数量 | 分母 |',
  '|---|---|---|',
  `| 目录料号 | ${report.total} | — |`,
  `| 可查 | ${report.resolvable} | ${report.total} |`,
  `| 基础库 Basic（免上料费） | ${report.basic} | ${report.total} |`,
  `| 扩展库 Extended（每个收上料费） | ${report.extended} | ${report.total} |`,
  '',
  `**扩展料上料费估算：≈ $${estFee}**（${extended.length} 种 × $${EXT_FEE_USD}）。`,
  '这是量级参考，不是报价 —— 实际费用以下单页面为准。',
  '',
  '## 为什么这个数字重要',
  '',
  '一块板若用了多种扩展库料号，上料费会按种类叠加。',
  '以 ESP32-C3 板为例：主控、LDO、Type-C、ESD 阵列、排针都是扩展库 —— ',
  '上料费很可能**超过板子本身的 PCB 价格**。',
  '',
  '在改造自建目录之前，这个维度完全不可见：旧目录只记了 `trusted`（有厂商+datasheet），',
  '从未记录 Basic/Extended。',
  '',
  '## 扩展库料号明细',
  '',
  '| 料号 | 名称 | 封装 |',
  '|---|---|---|',
  ...extended.map((r) => `| \`${r.lcsc}\` | ${r.name} | ${r.fp} |`),
  '',
  '## 基础库料号明细',
  '',
  '| 料号 | 名称 | 封装 |',
  '|---|---|---|',
  ...basic.map((r) => `| \`${r.lcsc}\` | ${r.name} | ${r.fp} |`),
  '',
].join('\n');
writeFileSync(join(REPORT_DIR, 'part-class.md'), md, 'utf8');

// ── 判定 ────────────────────────────────────────────────────────────
console.log('='.repeat(62));
if (missing.length) {
  console.error(`\n✗ ${missing.length} 个料号查不到（先跑 node scripts/eda-parts.mjs --refresh --all）:`);
  for (const m of missing) console.error('    ' + m);
}
if (noClass.length) {
  console.error(`\n✗ ${noClass.length} 个料号库分类为空（EDA 数据不完整）:`);
  for (const m of noClass) console.error('    ' + m);
}
console.log('');
console.log('  v2 薄索引契约:');
if (schemaOk) {
  console.log(`    ✓ 仅 6 个允许键，必需键齐全，version=2（${parts.length} 条）`);
} else {
  if (Number(cat.version) !== 2) console.log(`    ✗ version=${cat.version}，应为 2`);
  for (const b of schemaBad.slice(0, 10)) {
    if (b.extra && b.extra.length) {
      console.log(`    ✗ ${b.lcsc} 多了字段: ${b.extra.join(',')}（器件事实应折叠进 tags 或交给 EDA）`);
    }
    if (b.lack && b.lack.length) {
      console.log(`    ✗ ${b.lcsc} 缺必需字段: ${b.lack.join(',')}（缺了配方会读到 undefined）`);
    }
    if (b.shapeBad && b.shapeBad.length) {
      console.log(`    ✗ ${b.lcsc} 字段形状不对: ${b.shapeBad.join(',')}`);
    }
    if (b.desShapeBad) {
      console.log(`    ✗ ${b.lcsc} 的 designator 不是字符串`);
    }
    if (b.tagShapeBad) {
      console.log(`    ✗ ${b.lcsc} 的 tags 不是数组（应为字符串数组）`);
    }
  }
  if (schemaBad.length > 10) console.log(`    … 还有 ${schemaBad.length - 10} 条`);
}
console.log(`\n报告: out/_reports/part-class.json + part-class.md`);

if (missing.length || noClass.length || !schemaOk) {
  console.error('\nCATALOG-VERIFY=FAIL');
  process.exit(1);
}
console.log('CATALOG-VERIFY=PASS');
process.exit(0);
