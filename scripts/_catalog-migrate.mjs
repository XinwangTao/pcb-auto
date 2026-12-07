#!/usr/bin/env node
// _catalog-migrate.mjs —— 把 designs/_catalog.json 迁到 v2「薄索引」。
//
// ── v2 只允许这 6 个键 ──────────────────────────────────────────────
//   lcsc / tags / designator / role / pins / netHints
// 器件**事实**不再写进目录，改为运行时从嘉立创 EDA 缓存解析
// （见 scripts/catalog-index.js 的优先级说明）。
//
// ── 旧字段折叠成标签，不丢数据 ──────────────────────────────────────
//   name     → alias:<name>        给人看的短别名
//   package  → pkg:<footprint>     封装快照（运行时以 EDA 为准）
//   class    → was:basic|extended  库分类快照（运行时以 EDA 为准）
//   trusted  → trusted:yes|no      人工验证结论快照（EDA 无法推断）
//   note     → note:<text>         自由备注
//
// 折叠而不是删除的理由：`catalog-index.js` 在加载时把这些回填成旧形状，
// 所以 4 处消费者（requirements / idea2design / check-reach / coverage）
// 一行都不用改，编译行为逐字节不变；同时目录里不再有「器件事实」这个
// 会腐的副本——运行时以 EDA 为准，`_catalog-verify.mjs` 负责报漂移。
//
// 用法：
//   node scripts/_catalog-migrate.mjs           # 检查（不写盘）
//   node scripts/_catalog-migrate.mjs --write   # 写盘（先备份 .bak）
// 退出码：0 已是 v2 / 1 需要迁移（dry）或迁移完成 / 2 环境问题
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CATALOG = join(ROOT, 'designs', '_catalog.json');
const WRITE = process.argv.includes('--write');

const ALLOWED = ['lcsc', 'tags', 'designator', 'role', 'pins', 'netHints'];
const FOLD = {
  name: (v) => 'alias:' + v,
  package: (v) => 'pkg:' + v,
  // ⚠ 这里原来写成：
  //     class: (v) => 'was:' + String(v).toLowerCase().includes('basic') ? 'was:basic' : 'was:extended'
  //   因为 `+` 的优先级**高于** `?:`，整条被解析成
  //     ('was:' + s.includes('basic')) ? 'was:basic' : 'was:extended'
  //   而 'was:true' / 'was:false' 都是非空字符串（真值）⇒ **恒返回 'was:basic'**。
  //   后果：48 颗 Extended 全被标成 Basic，$144 的料费估算变成 $0 ——
  //   正是这轮要修的那个错，被自己重新引入了一遍。
  //   当前两个调用点都特判了 class 所以不可达（所以测试没抓到），
  //   但这属于「埋着的雷」：谁复用它谁中招。加括号修掉。
  class: (v) => 'was:' + (String(v).toLowerCase().includes('basic') ? 'basic' : 'extended'),
  trusted: (v) => 'trusted:' + (v ? 'yes' : 'no'),
  note: (v) => 'note:' + v,
};

// 自证：折叠函数必须真的区分 Basic / Extended。
// 这条在模块加载时跑一次，成本为零，但能保证那个优先级 bug 不复活。
{
  const cases = [
    ['Basic Part', 'was:basic'], ['basic', 'was:basic'], ['Basic', 'was:basic'],
    ['Extended Part', 'was:extended'], ['extended', 'was:extended'], ['IC', 'was:extended'],
  ];
  for (const [input, want] of cases) {
    const got = FOLD.class(input);
    if (got !== want) {
      console.error(`✗ 折叠函数 class('${input}') = '${got}'，应为 '${want}'`);
      console.error('  这就是那个 `+` 与 `?:` 优先级 bug 复发 —— 见本文件 FOLD.class 上方的注释。');
      process.exit(1);
    }
  }
}

if (!existsSync(CATALOG)) { console.error('找不到 ' + CATALOG); process.exit(2); }
const raw = JSON.parse(readFileSync(CATALOG, 'utf8'));
const parts = raw.parts || [];

const problems = [];
let already = 0;
const migrated = [];

for (const p of parts) {
  const extra = Object.keys(p).filter((k) => !ALLOWED.includes(k));
  if (!extra.length) { already++; continue; }

  const tags = Array.isArray(p.tags) ? [...p.tags] : [];
  const added = [];
  for (const k of extra) {
    const v = p[k];
    if (v === undefined || v === null || v === '') continue;
    const mk = FOLD[k];
    if (!mk) { problems.push(`${p.lcsc}: 不认识字段 ${k}（无法折叠，需人工决定）`); continue; }
    let tag;
    if (k === 'class') tag = String(v).toLowerCase().includes('basic') ? 'was:basic' : 'was:extended';
    else tag = mk(v);
    // 幂等：已有同前缀标签就不再重复加
    const prefix = tag.slice(0, tag.indexOf(':') + 1);
    if (tags.some((t) => typeof t === 'string' && t.startsWith(prefix))) continue;
    tags.push(tag);
    added.push(tag);
  }
  migrated.push({ lcsc: p.lcsc, extra, added });
}

if (problems.length) {
  console.error('✗ 无法自动迁移的条目：');
  for (const x of problems) console.error('    ' + x);
  process.exit(2);
}

if (!migrated.length) {
  console.log(`目录已是 v2 薄索引（${parts.length} 条，键仅限 ${ALLOWED.join('/')}）`);
  process.exit(0);
}

console.log(`需要迁移 ${migrated.length} 条（已有 ${already} 条是 v2）:`);
for (const m of migrated.slice(0, 8)) {
  console.log(`  ${m.lcsc.padEnd(12)} 折叠 ${m.extra.join(',')} → ${m.added.join(', ')}`);
}
if (migrated.length > 8) console.log(`  … 还有 ${migrated.length - 8} 条`);
const totalTags = migrated.reduce((a, m) => a + m.added.length, 0);
console.log(`共新增 ${totalTags} 个折叠标签`);

if (!WRITE) {
  console.log('\n[dry] 未写盘。加 --write 落盘。');
  process.exit(1);
}

// 构造 v2
const v2 = {
  version: 2,
  _note:
    'v2 薄索引：只存配方系统需要的语义信息（料号/语义标签/位号/角色/引脚名/典型接法）。'
    + '器件事实（封装、Basic/Extended、厂商、datasheet、3D 模型）**不在本文件里**，'
    + '运行时由 out/_edacache/<lcsc>.json（嘉立创 EDA 实测）提供，见 scripts/catalog-index.js。'
    + '历史事实字段折叠进 tags 作为快照：alias:<短名> / pkg:<封装> / was:basic|extended / trusted:yes|no / note:<备注>。'
    + '`node scripts/_catalog-verify.mjs` 会比对快照与 EDA 实测并报漂移。',
  _fields: {
    lcsc: '立创商城编号',
    tags: '语义标签（含折叠快照：alias:/pkg:/was:/trusted:/note:）',
    designator: '位号前缀（取自器件库真实值，连接器是 H 不是 J）',
    role: '功能角色，用于想法匹配',
    pins: '引脚名 → 引脚号（引脚名用于 noConnect / 连线检查）',
    netHints: '该器件典型接法提示',
  },
  parts: parts.map((p) => {
    const out = {};
    for (const k of ALLOWED) if (p[k] !== undefined) out[k] = p[k];
    if (!Array.isArray(out.tags)) out.tags = [];
    // 折叠
    for (const k of Object.keys(p)) {
      if (ALLOWED.includes(k)) continue;
      const v = p[k];
      if (v === undefined || v === null || v === '') continue;
      const tag = k === 'class'
        ? (String(v).toLowerCase().includes('basic') ? 'was:basic' : 'was:extended')
        : FOLD[k](v);
      const prefix = tag.slice(0, tag.indexOf(':') + 1);
      if (!out.tags.some((t) => typeof t === 'string' && t.startsWith(prefix))) out.tags.push(tag);
    }
    return out;
  }),
};

copyFileSync(CATALOG, CATALOG + '.bak');
writeFileSync(CATALOG, JSON.stringify(v2, null, 2) + '\n', 'utf8');
console.log(`\n已写盘：${v2.parts.length} 条（备份 designs/_catalog.json.bak）`);
process.exit(1);
