#!/usr/bin/env node
// catalog-verify-selftest.mjs —— 证明目录闸门**会红**。
//
// ── 为什么需要这个 ──────────────────────────────────────────────────
// `_catalog-verify.mjs` 的判据是「v2 只许 6 键」「每个料号有缓存且 partClass 非空」。
// 这类判据最危险的失败模式是**输入不对时静默通过**：
//   目录被写成 v1 形状 → 闸门只读 parts 仍能跑 → 一路绿灯，没人发现规矩已经破了。
// 所以用一份**故意不合规**的目录喂进去，断言它 exit 1。
//
// 通过 `PCB_AUTO_CATALOG` / `PCB_AUTO_REPORT_DIR` 指向临时文件，
// 不碰真实目录（闸门必须可测，否则它只是装饰）。
//
// 退出码：0 自证通过 / 1 闸门行为与预期不符 / 2 环境问题
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const GATE = join(ROOT, 'scripts', '_catalog-verify.mjs');

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ok   ${name}`);
  else { console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); fails++; }
};

/** 造一个临时目录跑闸门。 */
function runGate(parts, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'catver-'));
  const catPath = join(dir, '_catalog.json');
  const reportDir = join(dir, 'reports');
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(catPath, JSON.stringify(opts.raw ?? { version: opts.version ?? 2, parts }, null, 2), 'utf8');
  const r = spawnSync(process.execPath, [GATE], {
    encoding: 'utf8', timeout: 120000,
    env: { ...process.env, PCB_AUTO_CATALOG: catPath, PCB_AUTO_REPORT_DIR: reportDir },
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), dir };
}

// 真实的料号（缓存里一定有），拿它做「合规」基准。
// ⚠ 别随手挑料号：第一版写了 C6177，它不在 61 条目录里也就没有缓存，
//    于是「合规样本」自己 exit 1 —— 自测因此报了 2 项失败。
//    正确做法是从目录里动态取**确实有缓存**的前几个，别硬编码猜测。
function cachedRealIds(n = 3) {
  const cat = JSON.parse(readFileSync(join(ROOT, 'designs', '_catalog.json'), 'utf8'));
  const cacheDir = join(ROOT, 'out', '_edacache');
  const out = [];
  for (const p of cat.parts || []) {
    if (existsSync(join(cacheDir, p.lcsc + '.json'))) out.push(p.lcsc);
    if (out.length >= n) break;
  }
  return out;
}
const REAL = cachedRealIds(3);
if (REAL.length < 3) {
  console.error(`环境不足：只找到 ${REAL.length} 个有缓存的料号，无法自测`);
  process.exit(2);
}

// ── 1. 合规目录 → exit 0 ────────────────────────────────────────────
{
  const parts = REAL.map((lcsc) => ({ lcsc, tags: ['alias:X'], designator: 'U', role: 'r', pins: {}, netHints: '' }));
  const r = runGate(parts);
  check('合规 v2 目录 → exit 0', r.code === 0, `exit=${r.code} ${r.out.trim().split('\n').pop()}`);
  check('合规时打印 PASS', /CATALOG-VERIFY=PASS/.test(r.out));
  check('合规时报告 schema 通过', /仅 6 个允许键/.test(r.out));
  rmSync(r.dir, { recursive: true, force: true });
}

// ── 2. ★ v1 形状（多了 name/package/class/trusted）→ 必须 exit 1 ────
// 这是本轮要挡的主要回归：目录一旦被写回「手抄事实」，闸门必须立刻红。
{
  const parts = REAL.map((lcsc) => ({
    lcsc, name: 'SOME_NAME', class: 'Basic Part', trusted: true, package: '0402',
    tags: [], designator: 'U', role: 'r', pins: {}, netHints: '',
  }));
  const r = runGate(parts);
  check('★ v1 形状 → exit 1', r.code === 1, `exit=${r.code}`);
  check('★ v1 形状 → 指出多了字段', /多了字段/.test(r.out));
  check('★ v1 形状 → 列出具体键名', /name|package|class|trusted/.test(r.out));
  rmSync(r.dir, { recursive: true, force: true });
}

// ── 3. version 不是 2 → 必须 exit 1 ────────────────────────────────
{
  const parts = REAL.map((lcsc) => ({ lcsc, tags: [], designator: 'U', role: 'r', pins: {}, netHints: '' }));
  const r = runGate(parts, { version: 1 });
  check('version=1 → exit 1', r.code === 1, `exit=${r.code}`);
  check('version 不对 → 指出 version', /version=1/.test(r.out));
  rmSync(r.dir, { recursive: true, force: true });
}

// ── 4. 料号没有缓存 → 必须 exit 1 ──────────────────────────────────
{
  const parts = [{ lcsc: 'C_NOT_A_REAL_LCSC_999', tags: [], designator: 'U', role: 'r', pins: {}, netHints: '' }];
  const r = runGate(parts);
  check('缓存缺失 → exit 1', r.code === 1, `exit=${r.code}`);
  check('缓存缺失 → 给出刷新指令', /eda-parts\.mjs --refresh/.test(r.out));
  rmSync(r.dir, { recursive: true, force: true });
}

// ── 5. 目录不存在 → exit 2（环境问题，不是"通过"）──────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'catver-'));
  const r = spawnSync(process.execPath, [GATE], {
    encoding: 'utf8', timeout: 60000,
    env: { ...process.env, PCB_AUTO_CATALOG: join(dir, 'nope.json'), PCB_AUTO_REPORT_DIR: join(dir, 'r') },
  });
  check('目录不存在 → exit 2', r.status === 2, `exit=${r.status}`);
  rmSync(dir, { recursive: true, force: true });
}

// ── 6. 空 parts → exit 2（0/0 不是 100%）───────────────────────────
{
  const r = runGate([]);
  check('空 parts → exit 2', r.code === 2, `exit=${r.code} —— 0 个料号不能当成"全部通过"`);
  rmSync(r.dir, { recursive: true, force: true });
}

// ── 7. 真实目录仍必须绿（防我把测试数据写脏了真实文件）──────────────
{
  const r = spawnSync(process.execPath, [GATE], { encoding: 'utf8', timeout: 180000 });
  check('真实目录 → exit 0', r.status === 0, `exit=${r.status}`);
  check('真实目录 → 61 个料号', /目录料号\s*:\s*61/.test(r.stdout || ''));
  check('真实目录 → Basic 13 / Extended 48',
    /基础库 Basic\s*:\s*13/.test(r.stdout || '') && /扩展库 Extended\s*:\s*48/.test(r.stdout || ''));
}

// ── 8. ★ 缺「必需键」必须红（只查多余键是不够的）──────────────────
// 审计抓到的真洞：闸门原来只拒绝「多余键」，不要求「必需键存在」。
// 于是一条被删成 `{"lcsc":"C86346"}` 的目录照样 PASS，给出「目录合规」的
// 假保证；真实后果是 idea2design 编译时抛
// `TypeError: Cannot read properties of undefined (reading 'VDD')`。
// 只拒绝多余、不要求必需的 schema 检查，等于没检查。
{
  const bare = [{ lcsc: cachedRealIds(1)[0] }];      // 只剩 lcsc
  const r = runGate(bare);
  check('★ 只剩 lcsc（缺 tags/designator/role）→ exit 1', r.code === 1, `exit=${r.code}`);
  check('★ 缺必需键 → 指出缺了哪些', /缺必需字段/.test(r.out), (r.out || '').split('\n').find((l) => /缺必需字段/.test(l)) || '');
  rmSync(r.dir, { recursive: true, force: true });

  // 反向对照：补回必需键就应绿（证明判据不是「永远红」）
  const id = cachedRealIds(1)[0];
  const okPart = [{ lcsc: id, tags: [], designator: 'U', role: 'r', pins: {} }];
  const r2 = runGate(okPart);
  check('补回必需键 → exit 0（判据不是永远红）', r2.code === 0, `exit=${r2.code}`);
  rmSync(r2.dir, { recursive: true, force: true });
}

// ── 8b. ★ 缓存目录整体不存在 → exit 2（环境问题，不是「发现失败」）────
//
// 这是真实交付场景：`out/_edacache/` 被 .gitignore 排除，全新 clone / CI 上
// 它根本不存在。若判 exit 1，CI 会永远红，而且红灯指向一个不存在的 bug
// （「目录数据坏了」），真正该做的是「去跑一次 eda-parts --refresh」。
// 仓库契约：0 通过 / 1 发现失败 / 2 环境问题。缺缓存属于 2。
{
  const dir = mkdtempSync(join(tmpdir(), 'catver-nocache-'));
  const catPath = join(dir, '_catalog.json');
  writeFileSync(catPath, JSON.stringify({ version: 2, parts: [{ lcsc: REAL[0], tags: [], designator: 'U', role: 'r', pins: {} }] }), 'utf8');
  const r = spawnSync(process.execPath, [GATE], {
    encoding: 'utf8', timeout: 60000,
    env: {
      ...process.env,
      PCB_AUTO_CATALOG: catPath,
      PCB_AUTO_REPORT_DIR: join(dir, 'reports'),
      // 指向一个**不存在**的目录，模拟全新 clone
      PCB_AUTO_EDACACHE: join(dir, 'no-such-cache-dir'),
    },
  });
  const out = (r.stdout || '') + (r.stderr || '');
  check('★ 缓存目录不存在 → exit 2（环境问题）', r.status === 2, `exit=${r.status}`);
  check('★ 缓存缺失 → 给出刷新指令', /eda-parts\.mjs --refresh/.test(out));
  rmSync(dir, { recursive: true, force: true });
}

// ── 8c. 闸门必须认 PCB_AUTO_EDACACHE（否则自测在测空气）────────────
// 原实现硬编码 join(ROOT,'out','_edacache')，于是上面 8b 这种测试
// 会「设了环境变量但闸门读真实缓存」→ 自测假通过。
{
  const dir = mkdtempSync(join(tmpdir(), 'catver-env-'));
  const cache = join(dir, 'cache');
  mkdirSync(cache, { recursive: true });
  const catPath = join(dir, '_catalog.json');
  writeFileSync(catPath, JSON.stringify({ version: 2, parts: [{ lcsc: REAL[0], tags: [], designator: 'U', role: 'r', pins: {} }] }), 'utf8');
  // 空缓存目录（存在但无条目）⇒ 应判 1（真的缺数据），
  // 若闸门不认环境变量就会读到真实缓存并 PASS —— 那就是假绿。
  const r = spawnSync(process.execPath, [GATE], {
    encoding: 'utf8', timeout: 60000,
    env: {
      ...process.env,
      PCB_AUTO_CATALOG: catPath,
      PCB_AUTO_REPORT_DIR: join(dir, 'reports'),
      PCB_AUTO_EDACACHE: cache,
    },
  });
  check('★ 闸门认 PCB_AUTO_EDACACHE（空缓存 → exit 1，不是读真实缓存后 PASS）',
    r.status === 1, `exit=${r.status}`);
  rmSync(dir, { recursive: true, force: true });
}

console.log('');
if (fails) {
  console.error(`✗ 自证失败 ${fails} 项 —— 这个闸门分辨不出好坏`);
  process.exit(1);
}
console.log('目录闸门自测：全部符合预期（合规通过，8 类不合规全部被抓）');
process.exit(0);
