#!/usr/bin/env node
// eda-parts.mjs —— 「不自建素材库」的核心：器件事实一律从嘉立创 EDA 实时取。
//
// ── 为什么要这个文件 ───────────────────────────────────────────────
// 用户的要求原话：「那个素材库看能不能照常的使用那个网站上面的。不要自建素材库。」
//
// 改造前的 designs/_catalog.json 是**手抄的元数据库**：每个料号手写 name / class /
// package / trusted / role。问题不是它不准，而是它**会腐**：
//   - 目录里 61 个料号，只有 13 个是基础库（Basic Part），48 个是扩展库。
//     扩展库每个料号要收上料费（约 $3/种）。这个信息**手抄目录里根本没有**，
//     所以过去 15/15「可打样」完全没覆盖"贴得贵不贵"这一维。
//   - 厂商、datasheet、3D 模型、完整参数（容值/耐压/温漂/接口类型）同样没抄。
//
// 改造后：目录只保留**语义**（料号 + 标签 + 位号 + 引脚名映射），
// 其余事实由本模块查 EDA 得到，并缓存到 out/_edacache/。
//
// ── 为什么必须缓存，而不是每次都查 ─────────────────────────────────
// 构建一块板中位 333 秒，其中不能叠加 61 次跨进程 CLI 调用（每次约 1-3 秒）。
// 更关键：**构建路径不允许依赖 EDA 是否在线**，否则一次会话掉线就让所有产物失败。
// 所以默认离线读缓存；`--refresh` 才打 CLI。
//
// ── 查询方式的实测结论（别改回模糊搜索）────────────────────────────
// `lib_Device.search('10k 0402', …)` 返回的是芯片/排阻/电位器 —— 没一个是 10k 电阻。
// `search('C1523')` 也命不中 C1523 本身。模糊搜索在本机 EDA 上**不可用**。
// 可用的是：
//   - `searchByProperties({ supplierId: 'C1523' })`  → 精准命中 1 条
//   - `getByLcscIds(['C1523'])`                     → 逐个查 100% 命中
// ⚠️ `getByLcscIds([a, b, c])` **批量传多个 id 时返回对象里没有 lcsc 字段**
//    （本轮实测 asked=9 found=0），所以这里一律逐个查。
//
// ── 退出码契约（与仓库其它闸门一致）────────────────────────────────
//   0 = 成功   1 = 查不到（这是结论）   2 = 环境问题（CLI 不在 / 会话建不起来）
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');
const CACHE_DIR = join(ROOT, 'out', '_edacache');
const SESSION_FILE = join(ROOT, 'out', '_probe', '.eda-session');
const QUERY_JS = join(HERE, 'eda', 'query-lcsc.js');
const BATCH_JS = join(HERE, 'eda', 'query-lcsc-batch.js');
const TTL_DAYS = 30;

// EDA 可执行文件定位。
//
// ⚠ **不许写死个人安装路径**：`test/dev-path-scan.mjs` 会扫全库的功能级开发者路径。
// 这里照 `scripts/tool-paths.ps1` 的 `Resolve-LcedaCli` 同一套口径：
//   环境变量（PCB_AUTO_LCEDA / LCEDA_PRO_EXE）→ 标准安装位置候选 → PATH 里的命令
// 这样在别的机器上装到默认位置也能跑，而不会因为写死一个带用户名的绝对路径
// 就只在我这台机器上成立。
function findCli() {
  const env = [
    process.env.PCB_AUTO_LCEDA,
    process.env.LCEDA_PRO_EXE,
    process.env.LCEDA,
  ].filter(Boolean);
  for (const c of env) if (existsSync(c)) return c;

  // 标准安装位置（与 tool-paths.ps1 的候选清单一致）
  const pf = process.env.ProgramFiles || '';
  const pf86 = process.env['ProgramFiles(x86)'] || '';
  const lad = process.env.LOCALAPPDATA || '';
  const cands = [
    pf && join(pf, 'LCEDA Pro', 'lceda-pro.exe'),
    pf86 && join(pf86, 'LCEDA Pro', 'lceda-pro.exe'),
    lad && join(lad, 'Programs', 'lceda-pro', 'lceda-pro.exe'),
    lad && join(lad, 'LCEDA Pro', 'lceda-pro.exe'),
    lad && join(lad, 'Programs', 'LCEDA Pro', 'lceda-pro.exe'),
  ].filter(Boolean);
  for (const c of cands) if (existsSync(c)) return c;

  // 最后退回 PATH（等价于 tool-paths.ps1 的 -Command 'lceda-pro'）
  const pathext = (process.env.PATHEXT || '.EXE').split(';');
  for (const dir of (process.env.PATH || '').split(';')) {
    if (!dir) continue;
    for (const ext of pathext) {
      const c = join(dir, 'lceda-pro' + ext.toLowerCase());
      if (existsSync(c)) return c;
    }
  }
  return null;
}

function parseJsonLoose(text) {
  if (!text) return null;
  const i = text.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(text.slice(i, text.lastIndexOf('}') + 1)); } catch { return null; }
}

function runCli(cli, args, timeoutMs = 240000) {
  const r = spawnSync(cli, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

/** 建/复用 headless 会话。会话失效时自动重建。 */
export function ensureSession() {
  const cli = findCli();
  if (!cli) return { ok: false, code: 2, why: 'lceda-pro.exe 不存在（设 PCB_AUTO_LCEDA 或装到默认路径）' };

  // 先看已存的会话是否还活着
  if (existsSync(SESSION_FILE)) {
    const sid = (readFileSync(SESSION_FILE, 'utf8') || '').trim();
    if (sid) {
      const r = runCli(cli, ['session', 'list'], 60000);
      const j = parseJsonLoose(r.out);
      const live = (j?.value || []).find((s) => s.sessionId === sid && s.status === 'alive');
      if (live) return { ok: true, cli, sessionId: sid, reused: true };
    }
  }
  const r = runCli(cli, ['open', '--headless', 'true'], 120000);
  const j = parseJsonLoose(r.out);
  const sid = j?.value?.sessionId;
  if (!sid) {
    return { ok: false, code: 2, why: 'open --headless 没返回 sessionId: ' + (r.out || r.err).slice(0, 200) };
  }
  mkdirSync(dirname(SESSION_FILE), { recursive: true });
  writeFileSync(SESSION_FILE, sid + '\n', 'utf8');
  return { ok: true, cli, sessionId: sid, reused: false };
}

/** 在 EDA 里跑一段 invoke 代码。 */
function invoke(cli, sessionId, codeFile, args, timeoutMs = 240000) {
  const r = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile,
    '--args', JSON.stringify(args || {}), '--timeout', String(timeoutMs)], timeoutMs + 60000);
  const j = parseJsonLoose(r.out);
  if (!j) return { ok: false, why: 'invoke 输出无法解析: ' + (r.out || r.err).slice(0, 200), raw: r.out };
  if (j.ok === false) return { ok: false, why: (j.error?.message || 'EDA 报错'), raw: j };
  return { ok: true, value: j.value };
}

/** 从 EDA 原始对象里抽出我们要的事实，字段名全部来自实测。 */
function normalize(d) {
  const p = d.otherProperty || {};
  return {
    lcsc: p['Supplier Part'] || d.supplierId || '',
    name: d.name || '',
    manufacturer: p['Manufacturer'] || d.manufacturer || '',
    mpn: p['Manufacturer Part'] || '',
    footprintName: p['Supplier Footprint'] || d.footprintName || '',
    // ★ 这一项是本次改造的核心收益：基础库/扩展库直接决定贴片上料费
    partClass: p['JLCPCB Part Class'] || '',
    description: String(d.description || p['Description'] || '').slice(0, 200),
    datasheet: p['Datasheet'] || '',
    designator: p['Designator'] || '',
    symbolName: p['SymbolName'] || d.symbolName || '',
    // 只要布尔，不要把 uuid 写进缓存（uuid 跟库版本走，缓存久了会误导）
    has3d: !!(d.model3DUuid || p['3D Model']),
    hasSymbol: !!d.symbolUuid,
    hasFootprint: !!d.footprintUuid,
  };
}

function cachePath(lcsc) { return join(CACHE_DIR, lcsc + '.json'); }

function readCache(lcsc, ttlDays = TTL_DAYS) {
  const f = cachePath(lcsc);
  if (!existsSync(f)) return null;
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'));
    if (ttlDays <= 0) return j;                     // 0 = 永不过期（构建用）
    const ageDays = (Date.now() - Date.parse(j.fetchedAt)) / 86400000;
    if (!(ageDays <= ttlDays)) return null;
    return j;
  } catch { return null; }
}

function writeCache(rec) {
  mkdirSync(CACHE_DIR, { recursive: true });
  rec.fetchedAt = new Date().toISOString();
  writeFileSync(cachePath(rec.lcsc), JSON.stringify(rec, null, 1) + '\n', 'utf8');
  return rec;
}

/**
 * 取一个料号的事实。
 * preferCache=true（默认）时只读缓存，不打 CLI —— 这是构建路径的行为。
 */
export async function getPart(lcsc, { preferCache = true, ttlDays = TTL_DAYS } = {}) {
  const hit = readCache(lcsc, preferCache ? 0 : ttlDays);
  if (hit) return { ok: true, part: hit, source: 'cache' };

  if (preferCache) return { ok: false, code: 1, why: `缓存缺失：${lcsc}（跑 node scripts/eda-parts.mjs --refresh ${lcsc}）` };

  const s = ensureSession();
  if (!s.ok) return { ok: false, code: 2, why: s.why };
  const r = invoke(s.cli, s.sessionId, QUERY_JS, { lcsc });
  if (!r.ok) return { ok: false, code: 1, why: r.why };
  const v = r.value || {};
  if (!v.found) return { ok: false, code: 1, why: 'EDA 查不到 ' + lcsc };
  const rec = writeCache(normalize(v.device || {}));
  if (!rec.lcsc) { rec.lcsc = lcsc; writeCache(rec); }
  return { ok: true, part: rec, source: 'eda' };
}

/**
 * 批量取料号事实。
 *
 * 关键性能事实（实测）：单个料号走一次 invoke ≈ 60 秒，其中绝大部分是
 * `lceda-pro.exe` 的**进程启动**开销，不是查询本身。61 个料号逐个 invoke 要 1 小时。
 * 所以这里按批：**一次进程内循环查完**（见 scripts/eda/query-lcsc-batch.js），
 * 把进程开销摊到 1 次。
 *
 * 注意：进程内仍逐个 id 调 getByLcscIds —— 因为批量传多个 id 时返回对象
 * 没有 lcsc 字段（实测 asked=9 found=0），无法对应回请求。
 */
export async function getParts(lcscs, opts = {}) {
  const out = new Map();
  const misses = [];

  // 先吃缓存
  const need = [];
  for (const id of lcscs) {
    const hit = readCache(id, opts.preferCache === false ? (opts.ttlDays ?? TTL_DAYS) : 0);
    if (hit) out.set(id, hit); else need.push(id);
  }
  if (!need.length) return { parts: out, misses, fromCache: out.size };

  if (opts.preferCache !== false) {
    for (const id of need) misses.push({ lcsc: id, why: `缓存缺失：${id}（跑 node scripts/eda-parts.mjs --refresh ${id}）`, code: 1 });
    return { parts: out, misses, fromCache: out.size };
  }

  // 打 CLI：分成有界批次，避免单次 invoke 超时
  const s = ensureSession();
  if (!s.ok) {
    for (const id of need) misses.push({ lcsc: id, why: s.why, code: 2 });
    return { parts: out, misses, fromCache: out.size };
  }

  const BATCH = 20;
  for (let i = 0; i < need.length; i += BATCH) {
    const chunk = need.slice(i, i + BATCH);
    const r = invoke(s.cli, s.sessionId, BATCH_JS, { lcscs: chunk }, 15 * 60 * 1000);
    if (!r.ok) {
      for (const id of chunk) misses.push({ lcsc: id, why: r.why, code: 1 });
      continue;
    }
    for (const item of (r.value?.results || [])) {
      if (!item.found) { misses.push({ lcsc: item.lcsc, why: item.err, code: 1 }); continue; }
      const rec = normalize(item.device || {});
      if (!rec.lcsc) rec.lcsc = item.lcsc;
      writeCache(rec);
      out.set(item.lcsc, rec);
    }
  }
  return { parts: out, misses, fromCache: out.size - need.length };
}

/** 缓存里已经有几个料号（闸门用来判断覆盖度）。 */
export function cachedCount() {
  if (!existsSync(CACHE_DIR)) return 0;
  return readdirSync(CACHE_DIR).filter((f) => f.endsWith('.json')).length;
}

// ── CLI 入口 ──────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const doRefresh = argv.includes('--refresh');
  const wantAll = argv.includes('--all');
  const ids = argv.filter((a) => !a.startsWith('--'));

  const catalogPath = join(ROOT, 'designs', '_catalog.json');
  let targets = ids;
  if (!targets.length && (wantAll || doRefresh)) {
    const cat = JSON.parse(readFileSync(catalogPath, 'utf8'));
    targets = (cat.parts || []).map((p) => p.lcsc);
  }
  if (!targets.length) {
    console.error('用法: node scripts/eda-parts.mjs [--refresh] [--all] [C1234 ...]');
    process.exit(2);
  }

  let exitCode = 0;

  /*
   * ── EDA 单客户端互斥（2026-12-07 补）─────────────────────────────
   *
   * 这个脚本在 docs/EDA-LOCK-AUDIT.md 的判定表里是「绕开」档：#15，
   * 因为它自己 `open` 会话 + `invoke`，而全文没有一处锁。
   * 它虽然默认读缓存，但**缓存未命中就会打 CLI**，`--refresh` 更是必然打。
   *
   * 所以 CLI 入口整段包在锁里。可重入由 `core/eda-lock.mjs` 的令牌负责：
   * 若祖先（run-all）已持锁，这里直接复用，不会自我死锁。
   *
   * 只包 `isMain` 分支 —— 作为库被 import 时（`getParts`/`ensureSession`）
   * 不该由本模块决定谁来持锁。
   */
  const { acquire, release } = await import('../core/eda-lock.mjs');
  const got = await acquire({ root: ROOT, label: 'eda-parts', design: ids.join(',') || '(all)' });
  if (!got.ok) {
    console.error(`✗ 抢不到 EDA 锁，未查询：${got.reason}`);
    // 抢不到锁 = 此刻轮不到我驱动 EDA，属**环境问题**（2），不是「查不到料」（1）。
    process.exit(2);
  }
  try {
    const { parts, misses } = await getParts(targets, { preferCache: !doRefresh });
    const tally = {};
    for (const p of parts.values()) tally[p.partClass || '(空)'] = (tally[p.partClass || '(空)'] || 0) + 1;

    console.log(`查了 ${targets.length} 个料号：命中 ${parts.size}，未命中 ${misses.length}`);
    console.log('库分类统计:', JSON.stringify(tally, null, 0));
    for (const m of misses) console.log(`  ✗ ${m.lcsc} —— ${m.why}`);
    if (misses.length) {
      const envIssue = misses.some((m) => m.code === 2);
      exitCode = envIssue ? 2 : 1;
    } else {
      exitCode = 0;
    }
  } finally {
    release({ root: ROOT });
  }
  process.exit(exitCode);
}
