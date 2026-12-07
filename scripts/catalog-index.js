'use strict';
/*
 * catalog-index.js —— 器件目录的「薄索引 + 事实回填」层。
 *
 * ── 这个文件为什么存在 ───────────────────────────────────────────────
 * 用户要求：**不要自建素材库**，改用嘉立创 EDA 的器件库。
 * 落地方式是把 designs/_catalog.json 降级成**薄索引**，只留配方系统自己需要
 * 的语义信息（料号、语义标签、位号、角色、引脚名、典型接法），
 * 而器件**事实**（封装、Basic/Extended、厂商、datasheet）由 EDA 缓存提供。
 *
 * 但目录的历史字段（name/class/trusted/package）被 4 处代码消费，
 * 直接删字段会把行为改掉（尤其 name 参与关键词匹配，改了会改变编译结果）。
 * 所以迁移时把这些值**折叠进 tags**（`alias:` / `pkg:` / `was:` / `trusted:`），
 * 由本文件在加载时回填成原来的形状 —— 消费者一行不用改，行为逐字节不变。
 *
 * ── 事实优先级：谁说了算 ────────────────────────────────────────────
 * 分两类，不能一刀切「EDA 永远更准」：
 *
 *   package / class  → **EDA 优先**。这两个是可核的客观事实。
 *       实测反例：C16581 目录写 Basic Part、EDA 是 Extended Part（少算上料费）；
 *       C2827625 目录写 SOD-523、EDA 是 SOT-353（封装错）。
 *       EDA 的 footprintName 偶尔更脏（C9900013585 带 `&#62;` HTML 实体），
 *       所以回填后由 `_catalog-verify.mjs` 报漂移，人再判断，不静默覆盖。
 *
 *   name / trusted   → **目录优先**。它们不是器件事实：
 *       name 是给人看的短别名（`RP2040` vs EDA 的 `RP2040_C2040`），
 *         且参与关键词正则匹配 —— 换成 EDA 名会改变编译行为。
 *       trusted 是「这颗料在我的配方里验证可用」的人工结论，
 *         严格强于 EDA 能算出来的「有厂商 + 有 datasheet」，
 *         拿后者覆盖前者会把已验证的料误判成未验证。
 *
 * ── 为什么用 .js 而不是 .mjs ────────────────────────────────────────
 * 消费者 requirements.js / idea2design.js / check-reach.js 都是 CommonJS
 * （仓库契约：scripts/*.js 不许出现 import/export），只能 require 本文件。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CATALOG = path.join(ROOT, 'designs', '_catalog.json');
const CACHE_DIR = path.join(ROOT, 'out', '_edacache');

// ── 路径可覆盖（不要写死）──────────────────────────────────────────────
// 为什么需要：写死之后这层**没法测**。第一版把 ROOT/CACHE_DIR 定在模块加载时，
// 单测造了临时沙箱缓存却永远读不到真实值，于是断言"EDA 优先"的 3 个用例
// 是因为读不到缓存而"碰巧通过"——那种绿灯比红灯更危险。
// 用环境变量覆盖，测试才能构造"目录写错了、EDA 说对了"这类真实情形。
function catalogPath(file) {
  return file || process.env.PCB_AUTO_CATALOG || CATALOG;
}
function cacheDir() {
  return process.env.PCB_AUTO_EDACACHE || CACHE_DIR;
}

/** 允许出现在目录里的键（v2 薄索引契约）。 */
const ALLOWED_KEYS = ['lcsc', 'tags', 'designator', 'role', 'pins', 'netHints'];

/** 折叠标签的前缀 → 原字段名。 */
const FOLD_PREFIX = {
  'alias:': 'name',
  'pkg:': 'package',
  'was:': 'class',
  'trusted:': 'trusted',
  'note:': 'note',
};

/** 取某个前缀的折叠标签值（第一个命中）。 */
function tagValue(tags, prefix) {
  if (!Array.isArray(tags)) return undefined;
  for (const t of tags) {
    if (typeof t === 'string' && t.startsWith(prefix)) return t.slice(prefix.length);
  }
  return undefined;
}

/** 把 class 短名还原成完整名（`was:extended` → `Extended Part`）。 */
function classFromTag(v) {
  if (!v) return undefined;
  const s = String(v).toLowerCase();
  if (s === 'basic' || s === 'basic part') return 'Basic Part';
  if (s === 'extended' || s === 'extended part') return 'Extended Part';
  return v;
}

/** 读 EDA 缓存（可能不存在 —— 构建路径不依赖在线）。 */
function readCache(lcsc) {
  const f = path.join(cacheDir(), lcsc + '.json');
  if (!fs.existsSync(f)) return null;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}

/**
 * 把一条薄索引回填成「旧形状」，并标注每个值的来源。
 * @returns {{lcsc, name, package, class, trusted, designator, role, pins, netHints, tags, _src}}
 */
function inflate(p) {
  const tags = Array.isArray(p.tags) ? p.tags : [];
  const cache = readCache(p.lcsc);
  const src = {};

  // 兼容 v1 形状：迁移前目录里就是直接字段。先认直连字段，
  // 再认折叠标签 —— 这样本文件在迁移**前后**都能用，
  // 不必讲究"先改代码还是先迁数据"的顺序（那种顺序依赖最容易出错）。
  const legacy = (k) => (p[k] === undefined || p[k] === null || p[k] === '' ? undefined : p[k]);

  // name：目录别名优先（它是给人看的标签，且参与正则匹配，不能换成 EDA 型号名）
  let name = legacy('name') ?? tagValue(tags, 'alias:');
  if (name !== undefined) src.name = legacy('name') !== undefined ? 'legacy' : 'tag';
  else if (cache && cache.name) { name = cache.name; src.name = 'eda'; }
  else if (cache && cache.mpn) { name = cache.mpn; src.name = 'eda'; }

  // package：EDA 优先（客观事实），退回折叠标签 / v1 直连字段
  let pkg;
  if (cache && cache.footprintName) { pkg = cache.footprintName; src.package = 'eda'; }
  else {
    pkg = legacy('package') ?? tagValue(tags, 'pkg:');
    if (pkg !== undefined) src.package = legacy('package') !== undefined ? 'legacy' : 'tag';
  }

  // class：EDA 优先，退回折叠标签 / v1 直连字段
  let cls;
  if (cache && cache.partClass) { cls = cache.partClass; src.class = 'eda'; }
  else {
    cls = legacy('class') ?? classFromTag(tagValue(tags, 'was:'));
    if (cls !== undefined) src.class = legacy('class') !== undefined ? 'legacy' : 'tag';
  }

  // trusted：目录结论优先（人工验证过，强于 EDA 的厂商+datasheet 推断）
  let trusted;
  const lgTrusted = typeof p.trusted === 'boolean' ? p.trusted : undefined;
  const tTag = tagValue(tags, 'trusted:');
  if (lgTrusted !== undefined) { trusted = lgTrusted; src.trusted = 'legacy'; }
  else if (tTag !== undefined) { trusted = tTag === 'yes'; src.trusted = 'tag'; }
  else if (cache) {
    trusted = Boolean(String(cache.manufacturer || '').trim() && String(cache.datasheet || '').trim());
    src.trusted = 'eda';
  }

  return {
    lcsc: p.lcsc,
    name: name === undefined ? '' : name,
    package: pkg === undefined ? '' : pkg,
    class: cls === undefined ? '' : cls,
    trusted: trusted === undefined ? false : trusted,
    designator: p.designator,
    role: p.role,
    pins: p.pins,
    netHints: p.netHints,
    tags,
    note: legacy('note') ?? tagValue(tags, 'note:'),
    _src: src,
  };
}

/**
 * 读目录并回填事实。返回 `{ _note, _fields, parts }`，parts 已含旧字段。
 * @param {string} [file] 允许指定别的目录文件（测试用）
 */
function loadCatalog(file) {
  const p = catalogPath(file);
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const parts = (raw.parts || []).map(inflate);
  return { ...raw, parts };
}

/** 统计回填来源，供闸门报告「多少字段来自 EDA、多少还在吃标签快照」。 */
function sourceStats(parts) {
  const out = { eda: 0, tag: 0, none: 0, byField: {} };
  for (const part of parts) {
    const s = part._src || {};
    for (const f of ['name', 'package', 'class', 'trusted']) {
      const how = s[f] || 'none';
      out[how]++;
      if (!out.byField[f]) out.byField[f] = { eda: 0, tag: 0, none: 0 };
      out.byField[f][how]++;
    }
  }
  return out;
}

module.exports = { ALLOWED_KEYS, FOLD_PREFIX, ROOT, CATALOG, CACHE_DIR, tagValue, classFromTag, inflate, loadCatalog, sourceStats };
