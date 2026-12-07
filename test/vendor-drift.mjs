#!/usr/bin/env node
/**
 * vendor-drift.mjs · vendored `kicad-happy` 的纯净性/完整性闸门
 *
 * 为什么需要它
 * ------------
 * `vendor/kicad-happy/` 是**外部代码**，随仓库发布，而 `review` 会直接 spawn 里面的
 * Python 脚本。它出问题时不会报错，只会给出一个看起来正常的评审结论 ——
 * 例如有人「顺手」改了上游的规则阈值、或者 `skills/` 少了一个 skill 导致 import 静默回落、
 * 又或者一次手工探针在树里留下 `__pycache__/*.pyc`（**真实踩过**：本机 `_ref/` 副本里
 * 混进了 351 个 `__pycache__` 目录）。
 *
 * 判据（每条都必须能失败，`--selftest` 逐条注入坏样本证明这一点）
 * ------------------------------------------------------------------
 * 1. `UPSTREAM.json` 存在且字段合法，tag/commit 与**钉住的版本**一致
 * 2. `LICENSE` 逐字节等于上游 MIT 原文（sha256 钉死）
 * 3. 11 个 skill 都有 `SKILL.md`；其中自带脚本的 9 个都有 `scripts/`
 * 4. 树里没有 `__pycache__` / `*.pyc` / `.agents` / 上游插件目录残留
 * 5. `MANIFEST.sha256` 与磁盘逐文件 sha256 对账，`treeSha256 = sha256(清单文本)`
 *    对账，`fileCount` / `bytes` 对账 —— 篡改任意一个字节都会红
 *
 * 退出码：0 通过 / 1 发现违规 / 2 环境问题（读不动文件系统 / Node 自身异常）
 *
 * 用法：
 *   node test/vendor-drift.mjs              # 检查真实 vendored 树
 *   node test/vendor-drift.mjs --selftest   # 证明上面的判据真的会红
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VENDOR = path.join(ROOT, 'vendor', 'kicad-happy');

/** 钉死的上游版本。改这一行 = 一次有意的 vendor 升级，必须同时重算 treeSha256。 */
const PIN = {
  repo: 'https://github.com/aklofas/kicad-happy',
  tag: 'v3.0.2',
  commit: '6b9767e19979cdef91631573753b1547efdbeab9',
  license: 'MIT',
  licenseSha256: 'f542344efc2d21d18c81507e8168ab256c32ece6e7acb1bc8bde71950c9b6bb5',
};

/** 11 个 skill 都要有 SKILL.md。 */
const SKILLS = ['bom', 'datasheets', 'digikey', 'element14', 'emc', 'jlcpcb', 'kicad', 'lcsc', 'mouser', 'pcbway', 'spice'];
/** 上游 v3.0.2 里自带 scripts/ 的 9 个（jlcpcb / pcbway 只有 SKILL.md）。 */
const SKILLS_WITH_SCRIPTS = ['bom', 'datasheets', 'digikey', 'element14', 'emc', 'kicad', 'lcsc', 'mouser', 'spice'];
/** 允许出现在 vendor/kicad-happy/ 顶层的条目（多一个都算违规）。 */
const TOP_LEVEL = new Set(['skills', 'LICENSE', 'UPSTREAM.json', 'MANIFEST.sha256']);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const isHex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s)) && /T\d\d:\d\d:\d\d/.test(s);

/**
 * 检查一个 vendored 目录（真实目录或自检用的坏样本）。
 * @param {string} dir
 * @returns {{problems: string[], stats: {fileCount: number, bytes: number, treeSha256: string|null}}}
 */
function checkVendor(dir) {
  const problems = [];
  const add = (msg) => problems.push(msg);

  if (!fs.existsSync(dir)) {
    add(`vendored 目录不存在：${path.relative(ROOT, dir)}`);
    return { problems, stats: { fileCount: 0, bytes: 0, treeSha256: null } };
  }

  // ── 1. UPSTREAM.json ──
  const upPath = path.join(dir, 'UPSTREAM.json');
  let up = null;
  if (!fs.existsSync(upPath)) add('缺 UPSTREAM.json（vendor 必须能自证来源与版本）');
  else {
    try {
      up = JSON.parse(fs.readFileSync(upPath, 'utf8'));
    } catch (e) {
      add(`UPSTREAM.json 不是合法 JSON：${e.message}`);
    }
  }
  if (up) {
    if (up.repo !== PIN.repo) add(`repo=${JSON.stringify(up.repo)}，期望 ${PIN.repo}`);
    if (up.tag !== PIN.tag) add(`tag=${JSON.stringify(up.tag)}，期望 ${PIN.tag}（升级 vendor 必须显式改 PIN）`);
    if (up.commit !== PIN.commit) add(`commit=${JSON.stringify(up.commit)}，期望 ${PIN.commit}`);
    if (up.license !== PIN.license) add(`license=${JSON.stringify(up.license)}，期望 ${PIN.license}`);
    if (typeof up.copyright !== 'string' || !up.copyright.includes('Copyright')) add('copyright 缺失或不像版权行');
    if (!isIso(up.vendoredAt)) add(`vendoredAt=${JSON.stringify(up.vendoredAt)} 不是 ISO 8601 时刻`);
    if (typeof up.tarballUrl !== 'string' || !up.tarballUrl.includes(PIN.tag)) add('tarballUrl 缺失或没带 tag');
    for (const k of ['includedPaths', 'excludedPaths']) {
      if (!Array.isArray(up[k]) || up[k].length === 0 || !up[k].every((x) => typeof x === 'string' && x)) {
        add(`${k} 必须是非空字符串数组`);
      }
    }
    if (typeof up.note !== 'string' || up.note.length < 20) add('note 缺失或太短（要写清为什么这样 vendor）');
    if (!isHex64(up.treeSha256)) add(`treeSha256=${JSON.stringify(up.treeSha256)} 不是 sha256 hex`);
    if (up.manifestFile !== 'MANIFEST.sha256') add(`manifestFile=${JSON.stringify(up.manifestFile)}，期望 MANIFEST.sha256`);
  }

  // ── 2. LICENSE 逐字节 ──
  const licPath = path.join(dir, 'LICENSE');
  if (!fs.existsSync(licPath)) add('缺 LICENSE（MIT 要求随分发保留版权与许可声明）');
  else {
    const got = sha256(fs.readFileSync(licPath));
    if (got !== PIN.licenseSha256) add(`LICENSE sha256=${got} ≠ 钉住的 ${PIN.licenseSha256}（不许改上游许可原文）`);
  }

  // ── 3. 顶层条目白名单 ──
  for (const name of fs.readdirSync(dir)) {
    if (!TOP_LEVEL.has(name)) add(`vendor/kicad-happy/ 顶层出现未列入白名单的条目：${name}`);
  }

  // ── 4. skills/ 结构 ──
  const skillsDir = path.join(dir, 'skills');
  if (!fs.existsSync(skillsDir)) add('缺 skills/（vendored 布局必须是 skills/<name>/scripts/）');
  else {
    for (const skill of SKILLS) {
      if (!fs.existsSync(path.join(skillsDir, skill, 'SKILL.md'))) add(`缺 skills/${skill}/SKILL.md`);
    }
    for (const skill of SKILLS_WITH_SCRIPTS) {
      if (!fs.existsSync(path.join(skillsDir, skill, 'scripts'))) add(`缺 skills/${skill}/scripts/（上游该 skill 自带脚本）`);
    }
    const actual = fs.readdirSync(skillsDir).filter((n) => fs.statSync(path.join(skillsDir, n)).isDirectory()).sort();
    const unknown = actual.filter((n) => !SKILLS.includes(n));
    if (unknown.length) add(`skills/ 下出现未登记的 skill：${unknown.join(', ')}`);
  }

  // ── 5. 树里不许有的东西（遍历整棵 vendor 树，不只 skills/）──
  const files = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const abs = path.join(d, ent.name);
      const rel = path.relative(dir, abs).split(path.sep).join('/');
      if (ent.isDirectory()) {
        if (ent.name === '__pycache__') add(`不许有 __pycache__：${rel}`);
        if (ent.name === '.agents') add('不许有上游 .agents/（符号链接，Windows 解包会炸）');
        if (['.claude-plugin', '.codex-plugin', '.cursor', '.opencode', 'action', 'tools'].includes(ent.name)) {
          add(`不许有上游非 skills 目录：${rel}`);
        }
        walk(abs);
      } else if (ent.isFile()) {
        if (/\.py[co]$/.test(ent.name)) add(`不许有字节码文件：${rel}`);
        files.push(rel);
      } else {
        add(`疑似符号链接（vendor 树只允许普通文件/目录）：${rel}`);
      }
    }
  };
  walk(dir);

  // ── 6. MANIFEST.sha256 对账 ──
  const skillFiles = files.filter((rel) => rel.startsWith('skills/')).sort();
  // 按**路径**排序生成清单（不是按整行排序：整行以 hash 开头，会把顺序打乱）。
  const expectedLines = skillFiles.map((rel) => `${sha256(fs.readFileSync(path.join(dir, rel)))}  ${rel}`);
  const expectedManifest = expectedLines.join('\n') + (expectedLines.length ? '\n' : '');
  const expectedTree = expectedLines.length ? sha256(Buffer.from(expectedManifest, 'utf8')) : null;
  const manifestPath = path.join(dir, 'MANIFEST.sha256');
  if (!fs.existsSync(manifestPath)) add('缺 MANIFEST.sha256（treeSha256 的载体）');
  else {
    const got = fs.readFileSync(manifestPath, 'utf8');
    if (got !== expectedManifest) {
      // 只说「不一样」没有可操作性：点到第一条差异。
      const a = got.split('\n');
      const b = expectedManifest.split('\n');
      let i = 0;
      while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
      add(`MANIFEST.sha256 与磁盘不一致（第 ${i + 1} 行）：磁盘「${(b[i] || '(缺)').slice(0, 80)}」清单「${(a[i] || '(缺)').slice(0, 80)}」`);
    }
    if (up && isHex64(up.treeSha256) && up.treeSha256 !== expectedTree) {
      add(`UPSTREAM.json 的 treeSha256=${up.treeSha256} ≠ 重算值 ${expectedTree}`);
    }
  }
  if (skillFiles.length === 0) add('skills/ 下一个文件都没有');

  const skillBytes = skillFiles.reduce((n, rel) => n + fs.statSync(path.join(dir, rel)).size, 0);
  if (up && up.bytes !== skillBytes) add('bytes 与磁盘 skills/ 总字节数不一致');

  return { problems, stats: { fileCount: skillFiles.length, bytes: skillBytes, treeSha256: expectedTree } };
}

// ─────────────────────────────────────────────────────────────────────────────
// --selftest：给同一套判据喂坏样本，证明它会红
// ─────────────────────────────────────────────────────────────────────────────
function selftest() {
  let pass = 0;
  let fail = 0;
  const ok = (cond, name, extra) => {
    if (cond) { pass++; console.log(`  [ok] ${name}`); }
    else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
  };
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'khdrift-'));
  const copies = [];
  const makeCopy = () => {
    const d = path.join(base, `c${copies.length}`);
    fs.cpSync(VENDOR, d, { recursive: true });
    copies.push(d);
    return d;
  };

  try {
    // 干净副本必须通过 —— 否则下面的「坏样本变红」证明不了任何事（可能是判据本来就红）。
    {
      const d = makeCopy();
      const r = checkVendor(d);
      ok(r.problems.length === 0, '自检基线：未改动的副本通过（分母 = 1 个副本）', r.problems.slice(0, 2).join('；'));
    }
    // 1) 改一个字节 → MANIFEST/treeSha256 必须红
    {
      const d = makeCopy();
      const target = path.join(d, 'skills', 'kicad', 'scripts', 'analyze_gerbers.py');
      const buf = fs.readFileSync(target);
      buf[buf.length - 1] = buf[buf.length - 1] === 0x0a ? 0x20 : 0x0a; // 只动最后一个字节
      fs.writeFileSync(target, buf);
      const r = checkVendor(d);
      ok(r.problems.some((p) => p.includes('MANIFEST.sha256') || p.includes('treeSha256')), '篡改一个字节 ⇒ 清单/treeSha256 报红');
    }
    // 2) 删掉一个 skill 的 SKILL.md → 报红
    {
      const d = makeCopy();
      fs.rmSync(path.join(d, 'skills', 'spice', 'SKILL.md'));
      const r = checkVendor(d);
      ok(r.problems.some((p) => p.includes('spice/SKILL.md')), '缺 SKILL.md ⇒ 报红');
    }
    // 3) 多一个 __pycache__/*.pyc → 报红
    {
      const d = makeCopy();
      const pycDir = path.join(d, 'skills', 'kicad', 'scripts', '__pycache__');
      fs.mkdirSync(pycDir, { recursive: true });
      fs.writeFileSync(path.join(pycDir, 'x.cpython-311.pyc'), Buffer.from([0]));
      const r = checkVendor(d);
      ok(r.problems.some((p) => p.includes('__pycache__') || p.includes('字节码')), '出现 __pycache__/*.pyc ⇒ 报红');
    }
    // 4) 改 tag → 报红（防止「静默升级」）
    {
      const d = makeCopy();
      const p = path.join(d, 'UPSTREAM.json');
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      j.tag = 'v3.0.3';
      fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
      const r = checkVendor(d);
      ok(r.problems.some((x) => x.includes('tag=')), '改 tag ⇒ 报红（升级必须显式改 PIN）');
    }
    // 5) 清单文件加一行 → 报红
    {
      const d = makeCopy();
      fs.appendFileSync(path.join(d, 'MANIFEST.sha256'), `${'0'.repeat(64)}  skills/ghost.py\n`);
      const r = checkVendor(d);
      ok(r.problems.some((x) => x.includes('MANIFEST.sha256')), '清单文件被改 ⇒ 报红');
    }
    // 6) 多一个顶层目录 → 报红（防止把上游 action/ tools/ 带进来）
    {
      const d = makeCopy();
      fs.mkdirSync(path.join(d, 'action'), { recursive: true });
      fs.writeFileSync(path.join(d, 'action', 'index.js'), '');
      const r = checkVendor(d);
      ok(r.problems.some((x) => x.includes('未列入白名单') || x.includes('action')), '顶层多出 action/ ⇒ 报红');
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }

  console.log(`\n  VENDOR-DRIFT-SELFTEST: ${fail === 0 ? 'PASS' : 'FAIL'}（${pass} 通过 / ${fail} 失败；分母 = 6 个坏样本 + 1 个基线）`);
  return fail === 0 ? 0 : 1;
}

// ─────────────────────────────────────────────────────────────────────────────
// 主流程
// ─────────────────────────────────────────────────────────────────────────────
if (process.argv.includes('--selftest')) {
  try {
    process.exit(selftest());
  } catch (e) {
    console.error(`  VENDOR-DRIFT-SELFTEST=ERROR：${e && e.stack ? e.stack : e}`);
    process.exit(2);
  }
}

let result;
try {
  result = checkVendor(VENDOR);
} catch (e) {
  console.error(`  VENDOR-DRIFT=ERROR  读不动 vendored 树：${e && e.message ? e.message : e}`);
  process.exit(2);
}

const relVendor = path.relative(ROOT, VENDOR).split(path.sep).join('/');
if (result.problems.length === 0) {
  console.log(`  VENDOR-DRIFT=PASS  ${relVendor} —— ${PIN.tag}@${PIN.commit.slice(0, 12)}，`
    + `${result.stats.fileCount} 个文件 / ${result.stats.bytes} 字节，treeSha256=${result.stats.treeSha256}`);
  process.exit(0);
}
console.log(`  VENDOR-DRIFT=FAIL  ${relVendor} —— ${result.problems.length} 条违规（分母 = 1 棵 vendored 树）：`);
for (const p of result.problems) console.log(`    · ${p}`);
process.exit(1);
