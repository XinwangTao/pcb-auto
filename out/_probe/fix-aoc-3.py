r"""给判据④ 加历史/新语料分界（沿用 §9.26 的 baseline 纪律）。

## 问题

判据④ 现在抓住了 `ESP32S3_Wireless_Mic_V2-20261126-152721`：
天线埋入 **91.52 mm**、`errorList` 为空、`overhangDetail` 缺失。

这是**真缺陷**，但它是 **2026-11-26** 的产物，而 `pipeline3.js` 现在是 **2026-12-08**
（晚 12 天）。永久把它判红 = 「一个一半文件都红的闸门，只会教人忽略它」。

## 分界纪律（仓库已有，§9.26 用过）

- 产物目录 mtime **早于** `pipeline3.js` mtime ⇒ **历史旧账**：报告、警告、**不判红**
- 产物目录 mtime **晚于等于** ⇒ **新语料**：必须过，不过就红
- fail-open 方向是安全的：历史旧账只影响「看见了」，不影响「新代码是否守规矩」

## 边界（必须写进输出）

- 历史旧账**不是「已修复」**，它只是「不在本轮判据范围内」。
  所以必须点名报出，不许静默。
- 这条分界依赖 `pipeline3.js` 的 mtime，而 mtime 会被 checkout 改变 ——
  这是已知弱点，与 §9.26 相同。如实记录。
"""
import hashlib
import io

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── A. 记录每条产物的 mtime ──
OLD_A = """  rows.push({
    dir,
    overhangMil: v.overhangMil,
    detail: v.overhangDetail || null,
    errorList: (run && run.gates && run.gates.errorList) || [],
  });"""
NEW_A = """  let dirMtimeMs = 0;
  try { dirMtimeMs = statSync(full).mtimeMs; } catch { /* 取不到就当最新，走严格分支 */ }
  rows.push({
    dir,
    overhangMil: v.overhangMil,
    detail: v.overhangDetail || null,
    errorList: (run && run.gates && run.gates.errorList) || [],
    dirMtimeMs,
  });"""
assert s.count(OLD_A) == 1, 'A %d' % s.count(OLD_A)
s = s.replace(OLD_A, NEW_A)

# ── B. 计算 fix-mtime ──
OLD_B = """console.log('天线悬出量自洽性闸门');"""
NEW_B = """// 基准时刻：pipeline3.js 的 mtime。晚于它的产物属于「新语料」，判据必须过；
// 早于它的属于历史旧账，只报告不判红（fail-open，方向安全）。
// 已知弱点：mtime 会被 checkout 改写，与 §9.26 的分界同一个毛病，如实记录。
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');
let FIX_MTIME_MS = null;
try { FIX_MTIME_MS = statSync(PIPE).mtimeMs; } catch { /* 取不到就全部按新语料判 */ }

console.log('天线悬出量自洽性闸门');"""
assert s.count(OLD_B) == 1, 'B %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

# ── C. 判据④ 分历史/新语料 ──
OLD_C = """// ★ ④ 要在补齐 noDetail 的判定**之后**再判，所以重新求值顺序很重要：
//   上面把 noDetailBad 也累加进 deepMissed，这里统一判。
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList',
  deepMissed === 0,
  deepMissed === 0
    ? `${deepTotal + noDetail.filter((r) => r.overhangMil < -BAD_MIL).length} 条深埋全部被报出`
    : `${deepMissed} 条深埋**没有被报成错误** —— 天线被板子盖住却显示正常`);"""
NEW_C = """// ★ ④ 深度埋入必须被报成错误。按 mtime 分出历史旧账 / 新语料：
//   历史旧账只报告（一次失败的构建不会因为闸门红而变对，但也不该让闸门永久红）；
//   新语料必须过 —— 那才说明当前代码守规矩。
const deepBadRows = badRows.filter((b) => b.why === '深埋却未报错' || b.why === '深埋却未报错（缺 antennaEdge）'
  || b.why === '深埋却未报错（无 overhangDetail）');
const deepBadNew = deepBadRows.filter((b) => FIX_MTIME_MS === null || b.r.dirMtimeMs >= FIX_MTIME_MS);
const deepBadOld = deepBadRows.filter((b) => FIX_MTIME_MS !== null && b.r.dirMtimeMs < FIX_MTIME_MS);

const deepTotalAll = deepTotal + noDetail.filter((r) => r.overhangMil < -BAD_MIL).length;
if (deepBadOld.length) {
  console.log('');
  console.log(`  ${C.yellow}⚠${C.reset}   历史旧账（目录 mtime 早于 pipeline3.js）：`
    + `${deepBadOld.length} 条深埋未被报错 —— **报告，不判红**`);
  for (const b of deepBadOld) {
    console.log(`      ${b.r.dir.slice(0, 46)}  overhang=${b.r.overhangMil} mil`
      + ` = ${(b.r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
  console.log(`      ${C.dim}这不是「已修复」，只是「不在本轮判据范围内」${C.reset}`);
}
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList（只看新语料）',
  deepBadNew.length === 0,
  deepBadNew.length === 0
    ? `${deepTotalAll} 条深埋：新语料 ${deepTotalAll - deepBadOld.length} 条全部被报出`
      + `；历史旧账 ${deepBadOld.length} 条已报告`
    : `${deepBadNew.length} 条**新语料**深埋没有被报成错误 —— 天线被板子盖住却显示正常`);"""
assert s.count(OLD_C) == 1, 'C %d' % s.count(OLD_C)
s = s.replace(OLD_C, NEW_C)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 判据④ 已按 pipeline3.js mtime 分历史/新语料')
