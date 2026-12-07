/**
 * check-glyphs.mjs —— 字体覆盖闸门：会上屏的每个非 ASCII 字符都必须在**裁剪子集字体**里。
 *
 * 背景（这个仓库踩过）：`video/public/fonts/sub-*.ttf` 是 `subset-fonts.py` 从微软雅黑 /
 * Consola 裁出来的子集（sub-regular 950 字形）。投影到屏幕上的中文若不在子集里，
 * **渲染不会报错**：浏览器会静默回退到系统字体（字形变了、排版变了），严重时就是方框。
 * 而 `subset-fonts.py` 的扫描模式只覆盖 `video/src/**`、`public/v10`、`public/v11`、
 * `voice_v11/timing.json` —— **没有**覆盖 `video/reel/src/**` 与
 * `video/public/showcase/*.json`、`video/public/replay/*.json`。
 * 所以文案数据在 `props.json` 里更新后，字体子集不会跟着更新，而且没人会发现。
 *
 * 做法（零依赖）：
 *   1. Node 里直接解析 TTF 的 `cmap` 表（format 4 / 12 / 6 / 0）。
 *      为什么不用 `fontTools` 子进程：这道闸门要能在**只有 node** 的环境跑（CI/别人的克隆），
 *      而且它要检查的正是「字体里到底有没有这个码位」，自己读 cmap 是唯一没有中间层的证法；
 *      python 子进程会把「没装 fontTools」「python 不在 PATH」和「缺字」混成一个红。
 *   2. 读 `--props <props.json>`（缺省 `video/public/showcase/props.json`），递归取所有
 *      字符串值，只保留含非 ASCII 的，拼成字符集（记录每个字出现的字段路径）；
 *      `--text <s>` 可补充（可重复）。`--font <p>` 可重复，默认 `sub-regular.ttf`；
 *      多个字体时按**并集**判（同一串文字按 CSS 家族可能落到 regular 或 bold）。
 *   3. 每个字符都必须在并集里。缺字时打印「字符 + 码位 + 字段路径」最多 20 条，退出 1。
 *
 * 用法：
 *   node video/reel/check-glyphs.mjs
 *   node video/reel/check-glyphs.mjs --self-test
 *   node video/reel/check-glyphs.mjs --font video/public/fonts/sub-bold.ttf --text "凸台"
 * 退出码：0 覆盖完整 / 1 有缺字 / 2 字体或 props 缺失（环境/输入问题，不是「发现了缺字」）
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');

const DEFAULT_FONTS = [path.join(VIDEO, 'public', 'fonts', 'sub-regular.ttf')];
const DEFAULT_PROPS = [path.join(VIDEO, 'public', 'showcase', 'props.json')];
const MAX_SHOW = 20;

const argv = process.argv.slice(2);
const multiArg = (flag) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && argv[i + 1] != null) out.push(argv[i + 1]);
  }
  return out;
};
const FONT_ARGS = multiArg('--font');
const PROPS_ARGS = multiArg('--props');
const TEXT_ARGS = multiArg('--text');
const SELF_TEST = argv.includes('--self-test');
const JSON_OUT = argv.includes('--json');

const rel = (p) => path.relative(REPO, p).replace(/\\/g, '/') || p;
const log = (...a) => console.log('[glyphs]', ...a);
const isControl = (ch) => {
  const c = ch.codePointAt(0);
  return c < 0x20 || (c >= 0x7f && c <= 0x9f);
};
const isShownChar = (ch) => ch.codePointAt(0) > 0x7f && !isControl(ch);

class InputError extends Error {
  constructor(message) {
    super(message);
    this.exitCode = 2;
  }
}

// ── 零依赖 TTF cmap 解析 ──────────────────────────────────────────────────
const u16 = (b, o) => b.readUInt16BE(o);
const u32 = (b, o) => b.readUInt32BE(o);

/** 读 TTF 的 cmap，返回 Set<码位>（只收非 0 字形）。 */
const readCmap = (buf, label = 'font') => {
  if (buf.length < 12) throw new InputError(`${label} 太小，不是 TTF`);
  const magic = buf.toString('latin1', 0, 4);
  if (magic === 'ttcf') throw new InputError(`${label} 是 TTC 字体集合（不是单体 TTF），本闸门不支持`);
  if (!(u16(buf, 0) === 0x0001 || u32(buf, 0) === 0x4f54544f)) {
    throw new InputError(`${label} 不是 TrueType/OpenType（magic ${magic.replace(/[^\x20-\x7e]/g, '?')}）`);
  }
  const numTables = u16(buf, 4);
  let cmapOff = -1;
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    if (rec + 16 > buf.length) break;
    if (buf.toString('latin1', rec, rec + 4) === 'cmap') {
      cmapOff = u32(buf, rec + 8);
      break;
    }
  }
  if (cmapOff <= 0 || cmapOff + 4 > buf.length) throw new InputError(`${label} 里没有可读的 cmap 表`);
  const nSub = u16(buf, cmapOff + 2);
  const subs = [];
  for (let i = 0; i < nSub; i += 1) {
    const o = cmapOff + 4 + i * 8;
    if (o + 8 > buf.length) break;
    subs.push({ platform: u16(buf, o), encoding: u16(buf, o + 2), offset: cmapOff + u32(buf, o + 4) });
  }
  const fmtOf = (s) => (s.offset + 2 <= buf.length ? u16(buf, s.offset) : -1);
  const pref = [
    (s) => s.platform === 3 && s.encoding === 10 && fmtOf(s) === 12,
    (s) => s.platform === 0 && fmtOf(s) === 12,
    (s) => s.platform === 3 && s.encoding === 1 && fmtOf(s) === 4,
    (s) => s.platform === 0 && fmtOf(s) === 4,
    (s) => fmtOf(s) === 12,
    (s) => fmtOf(s) === 4,
    (s) => fmtOf(s) === 6,
    (s) => fmtOf(s) === 0,
  ];
  let pick = null;
  for (const test of pref) {
    pick = subs.find(test);
    if (pick) break;
  }
  if (!pick) throw new InputError(`${label} 的 cmap 里没有 format 4/12/6/0 子表`);
  const off = pick.offset;
  const fmt = fmtOf(pick);
  const codes = new Set();
  if (fmt === 4) {
    const segX2 = u16(buf, off + 6);
    const seg = segX2 / 2;
    const endArr = off + 14;
    const startArr = endArr + segX2 + 2; // reservedPad
    const deltaArr = startArr + segX2;
    const rangeArr = deltaArr + segX2;
    for (let i = 0; i < seg; i += 1) {
      const end = u16(buf, endArr + i * 2);
      const start = u16(buf, startArr + i * 2);
      const delta = u16(buf, deltaArr + i * 2);
      const ro = u16(buf, rangeArr + i * 2);
      if (start > end) continue;
      for (let cp = start; cp <= end; cp += 1) {
        if (cp === 0xffff) continue;
        let gid;
        if (ro === 0) {
          gid = (cp + delta) & 0xffff;
        } else {
          const addr = rangeArr + i * 2 + ro + (cp - start) * 2;
          gid = addr + 2 <= buf.length ? u16(buf, addr) : 0;
          if (gid) gid = (gid + delta) & 0xffff;
        }
        if (gid) codes.add(cp);
      }
    }
  } else if (fmt === 12) {
    const nGroups = u32(buf, off + 12);
    for (let i = 0; i < nGroups; i += 1) {
      const o = off + 16 + i * 12;
      if (o + 12 > buf.length) break;
      const start = u32(buf, o);
      const end = u32(buf, o + 4);
      const startGid = u32(buf, o + 8);
      if (startGid === 0) continue;
      const cap = Math.min(end, start + 0x20000); // 防御畸形字体：单组最多 128k 码位
      for (let cp = start; cp <= cap; cp += 1) codes.add(cp);
    }
  } else if (fmt === 6) {
    const first = u16(buf, off + 6);
    const count = u16(buf, off + 8);
    for (let i = 0; i < count; i += 1) {
      const gid = u16(buf, off + 10 + i * 2);
      if (gid) codes.add(first + i);
    }
  } else if (fmt === 0) {
    for (let i = 0; i < 256; i += 1) {
      if (buf[off + 6 + i]) codes.add(i);
    }
  } else {
    throw new InputError(`${label} 的 cmap 子表是 format ${fmt}，本闸门还没实现`);
  }
  return { codes, format: fmt };
};

const loadFont = (p) => {
  if (!fs.existsSync(p)) throw new InputError(`缺字体：${rel(p)}`);
  const buf = fs.readFileSync(p);
  const { codes, format } = readCmap(buf, rel(p));
  if (!codes.size) throw new InputError(`${rel(p)} 的 cmap 是空的`);
  return { path: p, codes, format };
};

// ── 收集「会上屏的字符串」 ────────────────────────────────────────────────
const walkStrings = (value, prefix, out) => {
  if (typeof value === 'string') {
    out.push({ path: prefix || '$', text: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => walkStrings(v, `${prefix}[${i}]`, out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walkStrings(v, prefix ? `${prefix}.${k}` : k, out);
  }
};

const collectStrings = (propsFiles) => {
  const strings = [];
  for (const p of propsFiles) {
    if (!fs.existsSync(p)) throw new InputError(`缺 props：${rel(p)}`);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      throw new InputError(`props 不是 JSON：${rel(p)}（${e.message}）`);
    }
    const before = strings.length;
    walkStrings(data, '', strings);
    for (let i = before; i < strings.length; i += 1) strings[i].from = rel(p);
  }
  TEXT_ARGS.forEach((s) => strings.push({ path: '--text', text: s, from: '--text' }));
  return strings;
};

/** 非 ASCII 字符 → 出现它的字段路径列表。 */
const charMap = (strings) => {
  const chars = new Map();
  for (const { path: p, text } of strings) {
    for (const ch of text) {
      if (!isShownChar(ch)) continue;
      if (!chars.has(ch)) chars.set(ch, []);
      const paths = chars.get(ch);
      if (!paths.includes(p) && paths.length < 8) paths.push(p);
    }
  }
  return chars;
};

const findMissing = (chars, fontCodes) => {
  const missing = [];
  for (const [ch, paths] of chars) {
    const cp = ch.codePointAt(0);
    if (!fontCodes.has(cp)) missing.push({ char: ch, cp, paths });
  }
  missing.sort((a, b) => a.cp - b.cp);
  return missing;
};

/** 判决契约：缺字集合为空 → 0；非空 → 1。self-test 直接钉这条「当且仅当」。 */
const verdict = (missing) => (missing.length ? 1 : 0);

const hex4 = (cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/** 主检查：返回 { missing, chars, strings, fonts }，缺字由调用方决定退出码。 */
const runCheck = (fontFiles, propsFiles) => {
  const fonts = fontFiles.map(loadFont);
  const strings = collectStrings(propsFiles);
  const chars = charMap(strings);
  const union = new Set();
  for (const f of fonts) for (const cp of f.codes) union.add(cp);
  const missing = findMissing(chars, union);
  return { fonts, strings, chars, missing };
};

// ── --self-test：证明闸门**能红、也能绿**（不是「代码能跑」）────────────────
if (SELF_TEST) {
  const cases = [];
  const addCase = (name, pass, detail) => cases.push({ name, pass, detail });
  const fonts = (FONT_ARGS.length ? FONT_ARGS : DEFAULT_FONTS).map((p) => path.resolve(p));
  const props = (PROPS_ARGS.length ? PROPS_ARGS : DEFAULT_PROPS).map((p) => path.resolve(p));
  let base;
  try {
    base = runCheck(fonts, props);
  } catch (e) {
    log(`[self-test] FAIL 读输入就失败了（exit ${e.exitCode || 1}）：${e.message}`);
    process.exit(e instanceof InputError ? 2 : 1);
  }
  // ① 正控：造一个**确定不在**字体里的字，闸门必须报缺
  const union = new Set();
  for (const f of base.fonts) for (const cp of f.codes) union.add(cp);
  let mutant = null;
  for (let cp = 0x9fff; cp >= 0x4e00; cp -= 1) {
    if (!union.has(cp)) { mutant = cp; break; }
  }
  if (mutant == null) {
    for (let cp = 0x2ffff; cp >= 0x20000; cp -= 1) {
      if (!union.has(cp)) { mutant = cp; break; }
    }
  }
  if (mutant == null) {
    addCase('正控：构造一个缺字', false, '字体覆盖了整个 CJK + 补充平面，构造不出反例');
  } else {
    const mutated = new Map(base.chars);
    mutated.set(String.fromCodePoint(mutant), ['<self-test mutant>']);
    const miss = findMissing(mutated, union);
    addCase('正控：注入缺字必须变红',
      miss.length === 1 && miss[0].cp === mutant,
      `注入 ${hex4(mutant)} → 缺字读数 ${miss.length} 条（${miss.map((m) => hex4(m.cp)).join(',')}）`);
  }
  // ② 反控：真实数据里任取一个**确实有字形**的字，单独检查必须绿（证明不会恒红）
  const covered = [...base.chars.keys()].filter((ch) => union.has(ch.codePointAt(0)))[0];
  if (covered) {
    const only = new Map([[covered, ['<covered-control>']]]);
    addCase('反控：字体有的字不能误报', findMissing(only, union).length === 0,
      `字符 ${covered}（${hex4(covered.codePointAt(0))}）判为有字形`);
  } else {
    addCase('反控：字体有的字不能误报', false, '真实字符集里没有任何一个字有字形 —— 字体不对');
  }
  // ③ 真实数据：判决必须「当且仅当缺字集合为空时 exit 0」。
  //    这不是「跳过真实数据只测假的」：真实数据一直被 actually 检查，只是读数可能是红
  //    （字体子集还没补上时红就是正确读数）。补好字体后这条仍然成立（变成 0 缺字 → 0）。
  const realExit = verdict(base.missing);
  const emptyExit = verdict(findMissing(new Map(), union));
  const injectedExit = mutant == null
    ? null
    : verdict(findMissing(new Map([[String.fromCodePoint(mutant), ['<self-test mutant>']]]), union));
  const expectedReal = base.missing.length ? 1 : 0;
  addCase('真实数据：缺字为空 ⇔ exit 0（当且仅当）',
    realExit === expectedReal && emptyExit === 0 && injectedExit === 1,
    `真实缺字 ${base.missing.length} → exit ${realExit}（期望 ${expectedReal}）` +
    `；空集 → exit ${emptyExit}；注入 ${mutant == null ? 'n/a' : hex4(mutant)} → exit ${injectedExit}` +
    (base.missing.length
      ? `；真实红读数：${base.missing.slice(0, 8).map((m) => `${m.char}(${hex4(m.cp)})←${m.paths[0]}`).join(' ')}`
      : `；${base.chars.size} 字全有字形`));
  // ④ 退出码契约：字体不存在必须是 2（环境/输入），不是 1（发现了缺字）
  try {
    loadFont(path.join(VIDEO, 'public', 'fonts', '__no_such_font__.ttf'));
    addCase('缺字体必须归 2', false, '居然没抛错');
  } catch (e) {
    addCase('缺字体必须归 2', e instanceof InputError && e.exitCode === 2, `exitCode=${e.exitCode}`);
  }
  let bad = 0;
  for (const c of cases) {
    if (!c.pass) bad += 1;
    log(`[self-test] ${c.pass ? 'PASS' : 'FAIL'} ${c.name} —— ${c.detail}`);
  }
  log(`[self-test] ${cases.length - bad}/${cases.length} 通过`);
  process.exit(bad ? 1 : 0);
}

// ── 主入口 ────────────────────────────────────────────────────────────────
let result;
try {
  result = runCheck(
    (FONT_ARGS.length ? FONT_ARGS : DEFAULT_FONTS).map((p) => path.resolve(p)),
    (PROPS_ARGS.length ? PROPS_ARGS : DEFAULT_PROPS).map((p) => path.resolve(p)),
  );
} catch (e) {
  console.error(`[glyphs] ${e.message}`);
  process.exit(e instanceof InputError ? 2 : 1);
}

const { fonts, strings, chars, missing } = result;
for (const f of fonts) log(`字体 ${rel(f.path)}：${f.codes.size} 个码位（cmap format ${f.format}）`);
for (const p of (PROPS_ARGS.length ? PROPS_ARGS : DEFAULT_PROPS)) log(`props ${rel(path.resolve(p))}`);
log(`字符串 ${strings.length} 条，含非 ASCII 的字符集 ${chars.size} 个（分母 = 上述 props + --text 的全部字符串值）`);

if (missing.length) {
  console.error(`[glyphs] FAIL 缺 ${missing.length} 个字形（渲染不会报错，只会静默回退/变方框）：`);
  for (const m of missing.slice(0, MAX_SHOW)) {
    console.error(`  ${hex4(m.cp)}  ${m.char}  ← ${m.paths.join(', ')}`);
  }
  if (missing.length > MAX_SHOW) console.error(`  … 还有 ${missing.length - MAX_SHOW} 个未列出`);
  console.error('[glyphs] 提示：若是 reel 文案（props.json / replay JSON）里的字，先重裁字体子集再跑渲染：');
  console.error('[glyphs]   python video/scripts/subset-fonts.py');
  console.error('[glyphs]   node video/scripts/gen-font-css.mjs');
  console.error('[glyphs] 约定：CJK 一律用 F.sans（YaHei 家族）渲染；F.mono（ConsolaLocal）永远不含 CJK。');
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, fonts: fonts.map((f) => rel(f.path)), chars: chars.size, missing }, null, 2));
  process.exit(verdict(missing));
}
log(`OK：${chars.size}/${chars.size} 个会上屏的非 ASCII 字都有字形`);
if (JSON_OUT) console.log(JSON.stringify({ ok: true, fonts: fonts.map((f) => rel(f.path)), chars: chars.size, missing: [] }, null, 2));
process.exit(verdict(missing));
