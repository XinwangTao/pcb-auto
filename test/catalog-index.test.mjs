#!/usr/bin/env node
// catalog-index.test.mjs —— 薄索引回填层的单测。
//
// ── 为什么这层必须有单测 ────────────────────────────────────────────
// `scripts/catalog-index.js` 是「不自建素材库」的接缝：目录降级成 v2 薄索引后，
// 4 处消费者（requirements / idea2design / check-reach / coverage）仍然读旧形状，
// 全靠这层把 tags + EDA 缓存回填回去。回填错了不会报错 ——
// 只会让关键词匹配静默失效、编译结果悄悄变化。所以逐条钉住优先级。
//
// 重点钉的是**优先级**，不是"能读出来"：
//   name / trusted  → 目录优先（别名是标签；trusted 是人工结论）
//   package / class → EDA 优先（客观事实）
// 这三条判断都是踩过反例才定下来的，写反了会静默改行为。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const ci = require_('../scripts/catalog-index.js');

/** 造一个临时 workspace：designs 目录 + _edacache 目录。 */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'catidx-'));
  const designs = join(root, 'designs');
  const cache = join(root, 'out', '_edacache');
  mkdirSync(designs, { recursive: true });
  mkdirSync(cache, { recursive: true });
  // ★ 必须告诉 catalog-index 去沙箱里读缓存。
  //   它默认读仓库的 out/_edacache；不覆盖的话「EDA 优先」那几条断言
  //   会因为读不到沙箱缓存而**碰巧通过**（走的是 tag 回退分支）——
  //   那种绿灯测不出任何东西。
  process.env.PCB_AUTO_EDACACHE = cache;
  return { root, designs, cache };
}

/** 清理沙箱 + 撤销环境变量。 */
function cleanup(sb) {
  delete process.env.PCB_AUTO_EDACACHE;
  delete process.env.PCB_AUTO_CATALOG;
  rmSync(sb.root, { recursive: true, force: true });
}

function writeCatalog(sb, parts) {
  const f = join(sb.designs, '_catalog.json');
  writeFileSync(f, JSON.stringify({ version: 2, parts }, null, 2), 'utf8');
  return f;
}

function writeCache(sb, lcsc, obj) {
  writeFileSync(join(sb.cache, lcsc + '.json'), JSON.stringify(obj, null, 2), 'utf8');
}

// ── 1. tagValue / classFromTag 基本行为 ─────────────────────────────
test('tagValue 只认指定前缀，取第一个', () => {
  const tags = ['i2c', 'alias:RP2040', 'alias:OTHER', 'pkg:QFN-56'];
  assert.equal(ci.tagValue(tags, 'alias:'), 'RP2040');
  assert.equal(ci.tagValue(tags, 'pkg:'), 'QFN-56');
  assert.equal(ci.tagValue(tags, 'was:'), undefined);
  assert.equal(ci.tagValue(undefined, 'pkg:'), undefined);
  assert.equal(ci.tagValue('not-an-array', 'pkg:'), undefined);
});

test('classFromTag 把短名还原成完整名', () => {
  assert.equal(ci.classFromTag('basic'), 'Basic Part');
  assert.equal(ci.classFromTag('extended'), 'Extended Part');
  assert.equal(ci.classFromTag('Extended'), 'Extended Part');
  assert.equal(ci.classFromTag('别的值'), '别的值');
  assert.equal(ci.classFromTag(undefined), undefined);
});

// ── 2. name / trusted：目录优先 ─────────────────────────────────────
test('name 优先取 alias 标签，而不是 EDA 的型号名', () => {
  const sb = sandbox();
  try {
    // EDA 里叫 RP2040_C2040，目录别名是 RP2040 —— 必须用别名
    writeCache(sb, 'C2040', { lcsc: 'C2040', name: 'RP2040_C2040', mpn: 'RP2040', footprintName: 'LQFN-56(7x7)', partClass: 'Extended Part' });
    const p = ci.inflate({ lcsc: 'C2040', tags: ['alias:RP2040', 'pkg:QFN-56', 'was:extended', 'trusted:yes'] });
    assert.equal(p.name, 'RP2040');
    assert.equal(p._src.name, 'tag');
  } finally { cleanup(sb); }
});

test('name 没有 alias 标签时退回 EDA 的 name', () => {
  const sb = sandbox();
  try {
    writeCache(sb, 'C2040', { name: 'RP2040_C2040' });
    const p = ci.inflate({ lcsc: 'C2040', tags: [] });
    assert.equal(p.name, 'RP2040_C2040');
    assert.equal(p._src.name, 'eda');
  } finally { cleanup(sb); }
});

test('trusted 优先取目录标签（人工结论），不被 EDA 推断覆盖', () => {
  const sb = sandbox();
  try {
    // EDA 没厂商/datasheet ⇒ EDA 推断 trusted=false；
    // 但目录说 trusted:yes（人工验证过）—— 必须用目录的。
    writeCache(sb, 'C999', { name: 'X', manufacturer: '', datasheet: '' });
    const p = ci.inflate({ lcsc: 'C999', tags: ['trusted:yes'] });
    assert.equal(p.trusted, true, '★ 目录 trusted:yes 不能被 EDA 的 false 覆盖');
    assert.equal(p._src.trusted, 'tag');
  } finally { cleanup(sb); }
});

test('trusted 没有标签时才用 EDA 推断', () => {
  const sb = sandbox();
  try {
    writeCache(sb, 'C1', { name: 'A', manufacturer: 'YAGEO', datasheet: 'http://x' });
    writeCache(sb, 'C2', { name: 'B', manufacturer: '', datasheet: '' });
    assert.equal(ci.inflate({ lcsc: 'C1', tags: [] }).trusted, true);
    assert.equal(ci.inflate({ lcsc: 'C2', tags: [] }).trusted, false);
  } finally { cleanup(sb); }
});

// ── 3. package / class：EDA 优先 ────────────────────────────────────
test('package 优先取 EDA 的 footprintName，而非目录快照', () => {
  const sb = sandbox();
  try {
    // 真实缺陷：目录写 SOD-523，EDA 是 SOT-353 —— 必须用 EDA 的
    writeCache(sb, 'C2827625', { name: 'TPNS', footprintName: 'SOT-353', partClass: 'Extended Part' });
    const p = ci.inflate({ lcsc: 'C2827625', tags: ['pkg:SOD-523', 'was:extended'] });
    assert.equal(p.package, 'SOT-353', '★ 封装以 EDA 为准（目录写错过 SOD-523）');
    assert.equal(p._src.package, 'eda');
  } finally { cleanup(sb); }
});

test('class 优先取 EDA 的 partClass，而非目录快照', () => {
  const sb = sandbox();
  try {
    // 真实缺陷：目录写 Basic Part（少算上料费），EDA 是 Extended Part
    writeCache(sb, 'C16581', { name: 'TP4056', footprintName: 'ESOP-8', partClass: 'Extended Part' });
    const p = ci.inflate({ lcsc: 'C16581', tags: ['pkg:ESOP-8', 'was:basic'] });
    assert.equal(p.class, 'Extended Part', '★ 库分类以 EDA 为准（目录写错过 Basic）');
    assert.equal(p._src.class, 'eda');
  } finally { cleanup(sb); }
});

// ── 4. 没有 EDA 缓存时退回快照（构建不许因为离线而崩）───────────────
test('没有 EDA 缓存时 package/class 退回折叠标签', () => {
  const sb = sandbox();
  try {
    const p = ci.inflate({ lcsc: 'CNOCACHE', tags: ['pkg:SMD7050-4P', 'was:extended', 'alias:OSC-60M'] });
    assert.equal(p.package, 'SMD7050-4P');
    assert.equal(p.class, 'Extended Part');
    assert.equal(p.name, 'OSC-60M');
    assert.equal(p._src.package, 'tag');
    assert.equal(p._src.class, 'tag');
    assert.equal(p._src.name, 'tag');
  } finally { cleanup(sb); }
});

// ── 5. 兼容 v1 直连字段（迁移前后都能用）───────────────────────────
test('v1 直连字段优先于任何推断（迁移前后都可用的保证）', () => {
  const sb = sandbox();
  try {
    writeCache(sb, 'C1', { name: 'EDA_NAME', footprintName: 'EDA_FP', partClass: 'Basic Part' });
    const p = ci.inflate({
      lcsc: 'C1', name: 'ALIAS', package: 'LEGACY_FP', class: 'Extended Part', trusted: true,
      designator: 'U', role: 'x', pins: {}, tags: [],
    });
    assert.equal(p.name, 'ALIAS');
    assert.equal(p._src.name, 'legacy');
    assert.equal(p.trusted, true);
    assert.equal(p._src.trusted, 'legacy');
    // package/class 仍然 EDA 优先（它们本来就是客观事实，直连字段只是旧副本）
    assert.equal(p.package, 'EDA_FP');
    assert.equal(p.class, 'Basic Part');
  } finally { cleanup(sb); }
});

// ── 6. 全空不崩（回填层的降级契约）──────────────────────────────────
test('什么都没有时给出安全默认值，不抛', () => {
  const sb = sandbox();
  try {
    const p = ci.inflate({ lcsc: 'CEMPTY' });
    assert.equal(p.name, '');
    assert.equal(p.package, '');
    assert.equal(p.class, '');
    assert.equal(p.trusted, false);
    assert.deepEqual(p.tags, []);
  } finally { cleanup(sb); }
});

// ── 7. loadCatalog 端到端：读文件 + 回填 61 条 ──────────────────────
test('loadCatalog 读真实目录并回填全部条目', () => {
  const { loadCatalog, CATALOG } = ci;
  assert.ok(CATALOG.endsWith('_catalog.json'));
  const cat = loadCatalog();
  assert.ok(Array.isArray(cat.parts) && cat.parts.length > 0);
  // 每条都必须有 lcsc 和 name（name 回填失败会让关键词匹配静默失效）
  for (const p of cat.parts) {
    assert.ok(p.lcsc, '缺 lcsc');
    assert.ok(p.name && p.name.length > 0, `${p.lcsc} 的 name 回填为空 —— 关键词匹配会静默失效`);
  }
});

// ── 8. sourceStats 如实统计来源 ─────────────────────────────────────
test('sourceStats 把每个字段的来源数清楚', () => {
  const sb = sandbox();
  try {
    writeCache(sb, 'C1', { name: 'E', footprintName: 'FP', partClass: 'Basic Part', manufacturer: 'M', datasheet: 'd' });
    const parts = [
      ci.inflate({ lcsc: 'C1', tags: ['alias:A', 'trusted:yes', 'pkg:X', 'was:extended'] }),
      ci.inflate({ lcsc: 'C2', tags: [] }),
    ];
    const st = ci.sourceStats(parts);
    assert.equal(st.byField.name.tag, 1);   // C1 有 alias
    assert.equal(st.byField.name.none, 1);  // C2 什么都没有
    assert.equal(st.byField.package.eda, 1); // C1 有缓存
    assert.equal(st.byField.trusted.tag, 1);
  } finally { cleanup(sb); }
});

console.log('catalog-index 单测：完成');
