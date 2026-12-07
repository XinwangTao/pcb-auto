#!/usr/bin/env node
/**
 * 反例覆盖率闸门 —— 每个判据都必须有「会红」的反例自测。
 *
 * ── 为什么需要（目标第 1 条的原话）──────────────────────────────────
 *
 * 目标第 1 条写的是：「功能性几何正确且由闸门守住……**每条判据都必须有
 * 「会红」的反例自测**」。
 *
 * 本轮实测（2026-12-08T01:30+08:00，分母 = `_enclosure-verify.mjs` 的 35 条 chk 断言）：
 * 补之前有 **14 条断言没有任何反例**，其中就包括 `base 宽/高/厚 = 规划值`
 * 这四条**结构性尺寸**判据。
 *
 * 后果很具体：如果哪天 `_enclosure-verify.mjs` 把 `p.size[0]` 读成 `p.size[1]`、
 * 或把容差写成 `<= 1e9`，套件照样全绿 —— 而外壳尺寸错了，**打出来装不上**。
 *
 * 一条只在好样本上跑过的断言不是判据，是装饰。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *   ① 从闸门源码抽出全部 `chk('...' / \`...\`)` 断言名
 *   ② 从自测源码抽出全部 `★` 反例**及其声称覆盖的断言名**
 *      （覆盖方式：`check('★ label ...', ...)` 的 label，或反例里的 `wantInOut` 正则文本）
 *   ③ 逐条断言检查是否被某个反例声称覆盖
 *   ④ 覆盖率 100 % 才 PASS；列出未覆盖的断言名
 *
 * ── 它自己必须会红 ─────────────────────────────────────────────────
 * `out/_probe/prove-negative-coverage.py` 注入 3 处：
 *   ① 从自测里删掉一条反例 → 该断言变成未覆盖 → exit 1
 *   ② 断言名改名（让反例声称的文本对不上）→ exit 1
 *   ③ 自测里 ★ 反例数为 0 → exit 2（没有样本不等于通过）
 *
 * 用法: node test/negative-coverage.mjs
 * 退出码: 0 每条断言都有反例 / 1 有断言没有反例 / 2 读不到输入或没有样本
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
// PCB_AUTO_ROOT 只给反向证明用：指向仓库的临时副本，
// 否则注入会改真实的闸门/自测文件。
const ROOT = process.env.PCB_AUTO_ROOT
  ? resolve(process.env.PCB_AUTO_ROOT)
  : resolve(join(HERE, '..'));

// ── 被核对的「闸门 → 自测」对 ─────────────────────────────────────
// 新增一条就多一对。每对都必须 100% 覆盖。
const PAIRS = [
  {
    gate: 'scripts/_enclosure-verify.mjs',
    selftest: 'test/enclosure-verify-selftest.mjs',
    what: '外壳几何自证',
  },
];

if (!existsSync(ROOT)) {
  console.error('环境问题：找不到仓库根');
  process.exit(2);
}

/** 抽断言名：`chk('名字'` 或 ``chk(`名字` ``。含插值的取稳定片段。 */
function extractAssertions(src) {
  const out = [];
  for (const m of src.matchAll(/chk\(\s*['"`]([^'"`]+)['"`]/g)) out.push(m[1]);
  return out;
}

/**
 * 抽 ★ 反例声称覆盖的断言名。四类来源：
 *
 * 1. `check('★ ...')` / ``check(`★ ...`)`` 里的字面文本
 * 2. 反例表格的标签：`['<label>', ...]` 数组首元素
 *    —— `badLids` / `badBases` 就是这个形状，`check` 那一行只有 `` `${label}` ``，
 *       不含具体名字，所以必须从表格里取
 * 3. 正则字面量 `/xxx/.test(...)`（`wantInOut` 那一类）
 * 4. 注释里以 `★` 开头的中文标题（如「★ 同轴判据必须真的会红」）
 */
function extractNegativeClaims(src) {
  const claims = [];
  // ① check('★ ...')
  for (const m of src.matchAll(/check\(\s*['"`]★\s*([^'"`]+)['"`]/g)) claims.push(m[1]);
  // ② 反例表格标签：行首（可有空白）['...'（不是 check/assert 行）
  for (const m of src.matchAll(/^\s*\[\s*'([^']{2,80})'\s*,/gm)) claims.push(m[1]);
  // ③ 正则字面量
  for (const m of src.matchAll(/\/((?:\\.|[^/\\\n]){2,80})\/(?:[gimsuy]*)\.test\(/g)) {
    claims.push(m[1].replace(/\\(.)/g, '$1'));
  }
  // ④ 注释里的 ★ 标题
  for (const m of src.matchAll(/\/\/[^\n]*?★\s*([^\n]{2,80})/g)) claims.push(m[1]);
  return claims;
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

console.log('反例覆盖率闸门：每个判据都必须有「会红」的反例自测');
console.log('='.repeat(84));
console.log(`  扫描时刻 ${new Date().toISOString()}（Asia/Shanghai）`);
console.log('');

let totalAssertions = 0;
let totalCovered = 0;
const uncoveredAll = [];
let totalNegatives = 0;
const noSample = [];

for (const p of PAIRS) {
  const gateAbs = join(ROOT, p.gate);
  const stAbs = join(ROOT, p.selftest);
  if (!existsSync(gateAbs) || !existsSync(stAbs)) {
    console.log(`  ${C.red}✗ 读不到输入${C.reset}：${p.gate} 或 ${p.selftest}`);
    noSample.push(`${p.gate} / ${p.selftest}`);
    continue;
  }
  const gateSrc = readFileSync(gateAbs, 'utf8');
  const stSrc = readFileSync(stAbs, 'utf8');

  const assertions = extractAssertions(gateSrc);
  const claims = extractNegativeClaims(stSrc);
  const negatives = (stSrc.match(/★/g) || []).length;

  const uniqAssertions = [...new Set(assertions)];

  // 逐条断言判定是否被覆盖。
  //
  // 动态断言名（`${name} 无退化面`）要**展开成循环实参**再比，
  // 否则只能靠去掉插值后的字面部分（`无退化面`）去撞运气 ——
  // 那样既会误判命中，也会掩盖「某个循环值其实没覆盖」。
  // 循环实参从闸门源码里抽：`for (const name of ['base','lid'])`。
  // 循环变量：{ 变量名 → 取值列表 }
  const loopVars = new Map();
  for (const m of gateSrc.matchAll(/for\s*\(\s*const\s+(\w+)\s+of\s+\[([^\]]+)\]\s*\)/g)) {
    const vals = [];
    for (const v of m[2].matchAll(/'([^']+)'/g)) vals.push(v[1]);
    if (vals.length) loopVars.set(m[1], vals);
  }

  /**
   * 把断言名展开成可匹配的 probe 列表。
   *
   * 两类插值必须分开处理 —— 原实现一视同仁，把**任何** `${xxx}` 都替换成
   * loopValues（base/lid），于是 `${c.des} 选墙依据…` 被展开成
   * 「base 选墙依据…」，而 claim 写的是「USB1 选墙依据…」⇒ 误报未覆盖。
   *
   * 1. **循环变量**（名字在 `for (const X of [...])` 里）
   *    ⇒ 展开成每个取值；调用方要求**全部**被覆盖
   *      （循环里每个值都得被喂坏值，只覆盖一半不算）。
   * 2. **逐项变量**（`c.des` / `m.des` / `f` 等，来自被遍历的样本）
   *    ⇒ 静态无法枚举，去掉插值、用剩余字面量作 probe。
   */
  const expandDynamic = (a) => {
    const slots = [...a.matchAll(/\$\{([^}]*)\}/g)];
    if (!slots.length) return [a];

    const varNames = slots.map((m) => String(m[1]).trim());
    if (varNames.every((v) => loopVars.has(v))) {
      let out = [a];
      for (const v of new Set(varNames)) {
        const next = [];
        for (const cur of out) {
          for (const val of loopVars.get(v)) next.push(cur.split('${' + v + '}').join(val));
        }
        out = next;
      }
      return [...new Set(out)];
    }

    // 逐项变量：把插值换成通配符，交给正则匹配。
    // 直接拼字面量会得到「产物 存在」，而真实 claim 是「产物 enclosure.step 存在」——
    // 子串匹配对不上。用 /产物 .* 存在/ 才表达出正确语义。
    const pat = a
      .split(/\$\{[^}]*\}/)
      .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[\\s\\S]{0,40}');
    return pat.trim() ? ['RE:' + pat.trim()] : [];
  };

  const claimsList = claims.filter(Boolean);
  //
  // 匹配必须**紧**。原来有第二个分支 `n.includes(cc)` 只要求 cc 长度 ≥3，
  // 于是把断言名改个名（`base 底面在 z=0` → `base 底面贴合原点`）之后，
  // 某个极短的 claim 片段仍能命中 —— 反向证明的 ② 注入因此**没被抓到**。
  // 一个「改名也能通过」的覆盖率闸门等于没在查覆盖。
  //
  // 现在只认两种：
  //   ① claim ⊇ 断言名（claim 写得更长，通常带描述）
  //   ② 断言名 ⊇ claim 且 claim ≥ 断言名的 60%（容忍省略后半，不允许碎片蒙混）
  const isCovered = (probe) => {
    // probe 以 'RE:' 开头 = 逐项变量的正则形态（`产物 ${f} 存在` → /产物 .* 存在/）
    if (probe.startsWith('RE:')) {
      let re;
      try { re = new RegExp(probe.slice(3)); } catch { return false; }
      return claimsList.some((c) => {
        const cc = String(c).replace(/\s+/g, ' ').trim();
        return cc.length >= 5 && re.test(cc);
      });
    }
    const n = probe.replace(/\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\s+/g, ' ').trim();
      if (cc.length < 5) return false;
      if (cc.includes(n)) return true;
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };

  const covered = [];
  const uncovered = [];
  for (const a of uniqAssertions) {
    const variants = expandDynamic(a);
    // 所有变体都被覆盖才算这条断言被覆盖（循环里每个值都要有反例）
    const allHit = variants.length > 0 && variants.every((v) => isCovered(v));
    (allHit ? covered : uncovered).push(a);
  }

  totalAssertions += uniqAssertions.length;
  totalCovered += covered.length;
  totalNegatives += negatives;
  for (const u of uncovered) uncoveredAll.push({ gate: p.gate, name: u });

  console.log(`  ${p.what}（${p.gate}）`);
  console.log(`    断言 ${uniqAssertions.length} 条（去重后）/ ★ 反例 ${negatives} 处`);
  console.log(`    有反例覆盖 ${covered.length} / ${uniqAssertions.length}`);
  if (uncovered.length) {
    console.log(`    ${C.red}没有反例的断言（${uncovered.length} 条）：${C.reset}`);
    for (const u of uncovered) console.log(`      ✗ ${u}`);
  }
  console.log('');
}

if (noSample.length) {
  console.error(`✗ ${noSample.length} 对输入读不到 —— 没测成，不是通过`);
  process.exit(2);
}
if (!totalNegatives) {
  console.error('✗ 自测里一个 ★ 反例都没有 —— 没有样本不等于通过');
  process.exit(2);
}
if (!totalAssertions) {
  console.error('✗ 一条断言都没抽到 —— 抽取规则可能失效，不能算通过');
  process.exit(2);
}

// ── 判据 ───────────────────────────────────────────────────────────
check('① 抽到了断言（否则覆盖率无从谈起）', totalAssertions > 0, `${totalAssertions} 条`);
check('② 抽到了 ★ 反例（否则分母为 0 会假装 100%）', totalNegatives > 0, `${totalNegatives} 处`);
check('③ 每条断言都有反例覆盖',
  uncoveredAll.length === 0,
  uncoveredAll.length === 0
    ? `${totalCovered} / ${totalAssertions} 全部覆盖`
    : `${uncoveredAll.length} 条没有反例：${uncoveredAll.slice(0, 4).map((x) => x.name).join('; ')}`);

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    一条只在好样本上跑过的断言不是判据，是装饰。');
console.log('    目标第 1 条的原话就是「每条判据都必须有「会红」的反例自测」。');
console.log('    本轮补之前实测：35 条断言里 14 条没有反例，');
console.log('    其中包括 `base 宽/高/厚 = 规划值` 这四条**结构性尺寸**判据 ——');
console.log('    它们失效时，外壳尺寸错了，打出来装不上，而套件照样全绿。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`NEGATIVE-COVERAGE=PASS  ${totalCovered} / ${totalAssertions} 条断言都有反例`
  + `（共 ${totalNegatives} 处 ★ 反例）`);
process.exit(0);
