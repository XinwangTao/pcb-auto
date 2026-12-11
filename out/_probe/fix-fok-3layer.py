r"""扩展 fab-ok-rate：从「一种口径」变成「三层口径」，并标明各自回答什么问题。

## 为什么必须扩展

§9.31 的闸门报 `195/276 = 70.7% 可下单`。这个数字**是对的**，但它回答的是：

> 「`out/` 下有多少个**产物目录**能下单」

而不是：

> 「现在有多少个**设计**能做」

实测两者差距很大：

| 口径 | 分母 | 可下单 | 比例 |
|---|---|---|---|
| **按产物目录**（census 原口径） | 276 | 195 | **70.7 %** |
| **按设计取最新产物** | 71 | **59** | **83.1 %** |
| **阻断设计里用当前代码构建的** | — | — | **1 / 12** |

原因：**46 个阻断产物是过期快照** —— 同一设计后来重建成功，那个旧失败快照仍留在 `out/` 里。

更细一层：12 个「最新产物仍阻断」的设计里，
**11 个的最新产物早于 `pipeline3.js` 的 mtime**（用旧代码构建的），
只有 1 个（`ESP32S3_Wireless_Mic_V3`，6 条叶子）是当前代码下的真阻断。

## 为什么这不是「把数字变好看」

三个数字都成立、都要报，因为它们回答三个不同问题：

1. **按产物目录 70.7 %** —— 历史上有多少份产物不能下单。追溯价值。
2. **按设计取最新 83.1 %** —— 现在有多少个设计不能做。决策价值。
3. **阻断设计的代码新旧** —— 那些阻断是「当前代码也修不好」还是「还没用当前代码重跑过」。

第 3 层最关键：**11/12 的阻断是「未测」而不是「已失败」**。
把未测说成失败，会让人去修早就不存在的问题（§9.33 已经踩过一次：
目标说 Slot Region 是头号阻断，实际它只占 4.1%）。

## 改法

在 `test/fab-ok-rate.mjs` 里追加一段「三层口径」报告：
- 读 `_run.json` 的 `designName` + `generatedAt` 分组
- 按设计取最新，用 census 的 `fab_exit` 判它
- 与 `pipeline3.js` mtime 比较，分出「旧代码未测」与「新代码真阻断」

**判据**保持原样（①②③⑤不动），新增的只是**报告**，不新增判红条件。
理由：这三层读数都是事实，没有哪一层「错」。闸门该做的是**让读的人分清**，
而不是挑一个当唯一真理。

新增一条判据⑥：**三层数字必须都在报告里出现**，
否则就是「只报对自己有利的那个口径」。
"""
import hashlib
import io

P = 'test/fab-ok-rate.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── A. 需要 readdirSync / statSync ──
OLD_A = "import { existsSync, readFileSync, statSync } from 'node:fs';"
NEW_A = "import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';"
assert s.count(OLD_A) == 1, 'A %d' % s.count(OLD_A)
s = s.replace(OLD_A, NEW_A)

# ── B. 在「为什么这条闸门重要」之前插入三层口径 ──
OLD_B = """console.log('');
console.log('  为什么这条闸门重要：');"""

NEW_B = """// ── ⑥ 三层口径（按产物 / 按设计 / 按代码新旧）────────────────────
//   三个数字都成立、都要报 —— 它们回答三个不同问题。
//   只报一个，就是「挑对自己有利的口径」。
console.log('');
console.log('  ⑥ 三层口径（同一个语料，三个不同问题）');

const OUTD = join(ROOT, 'out');
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');
let FIX_MS = null;
try { FIX_MS = statSync(PIPE).mtimeMs; } catch { /* 取不到就不分层 */ }

const byDesign = new Map();
let artsWithRun = 0;
for (const d of readdirSync(OUTD)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUTD, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const rp = join(full, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  artsWithRun++;
  const des = String(j.designName || '').trim() || `(无 designName) ${d}`;
  if (!byDesign.has(des)) byDesign.set(des, []);
  const t = Date.parse(String(j.generatedAt || ''));
  byDesign.get(des).push({ dir: d, at: Number.isFinite(t) ? t : 0, iso: String(j.generatedAt || '') });
}

// 用 census 的 fab_exit 判每个产物（不重跑 fabcheck）
const fabById = new Map();
for (const r of (rep.rows || [])) fabById.set(r.dir, r.fab_exit === 0);

let dOk = 0, dBlocked = 0, dUnknown = 0;
let blockedOld = 0, blockedNew = 0;
const blockedList = [];
for (const [des, list] of byDesign) {
  const latest = list.slice().sort((a, b) => b.at - a.at)[0];
  const ok = fabById.get(latest.dir);
  if (ok === undefined) { dUnknown++; continue; }
  if (ok) { dOk++; continue; }
  dBlocked++;
  // 这份最新产物是旧代码还是新代码构建的
  const isOld = FIX_MS !== null && latest.at > 0 && latest.at < FIX_MS;
  if (isOld) blockedOld++; else blockedNew++;
  blockedList.push({ des, dir: latest.dir, isOld, iso: latest.iso });
}
const dJudged = dOk + dBlocked;

// 过期快照：被阻断但同一设计有更新的可下单产物
let superseded = 0;
for (const [, list] of byDesign) {
  const sorted = list.slice().sort((a, b) => b.at - a.at);
  const latestOk = fabById.get(sorted[0].dir) === true;
  if (!latestOk) continue;
  for (const a of sorted.slice(1)) if (fabById.get(a.dir) === false) superseded++;
}

console.log(`       ① 按产物目录（census 口径，${n} 个）      : ${ok} = ${rate.toFixed(1)}% 可下单`
  + `  ← 「历史上有多少份产物不能下单」`);
if (dJudged > 0) {
  const dRate = (100 * dOk) / dJudged;
  console.log(`       ② 按设计取最新（${dJudged} 个设计）      : ${dOk} = ${dRate.toFixed(1)}% 可下单`
    + `  ← 「现在有多少个设计不能做」`);
  console.log(`          阻断设计 ${dBlocked} 个，其中：`);
  console.log(`            用**旧代码**构建的（未用当前代码重跑）: ${blockedOld}`
    + `  ← 「未测」，不是「已失败」`);
  console.log(`            用**当前代码**构建且仍阻断            : ${blockedNew}`
    + `  ← 这些才是真要修的`);
  console.log('');
  console.log(`       ⚠ 过期快照：${superseded} 个阻断产物已被同一设计的更新版本取代`);
  console.log(`         —— 它们留在 out/ 里，会把口径①拉低 ${(dRate - rate).toFixed(1)} 个百分点`);
  if (blockedList.length) {
    console.log('');
    console.log('       阻断设计明细:');
    for (const b of blockedList.slice(0, 12)) {
      console.log(`         ${b.isOld ? '[旧代码·未测]' : '[新代码·真阻断]'} ${b.des.slice(0, 40)}`);
    }
  }
}

// ⑥ 三层都必须在报告里出现，不许只报一个
check('⑥ 三层口径都必须报出（按产物 / 按设计 / 按代码新旧）',
  Number.isFinite(ok) && dJudged > 0 && (blockedOld + blockedNew) === dBlocked,
  `产物 ${ok}/${n} · 设计 ${dOk}/${dJudged} · 阻断 ${blockedOld} 旧代码 + ${blockedNew} 新代码`
  + (dJudged === 0 ? '（按设计的口径缺失 —— 只报对自己有利的？）' : ''));

console.log('');
console.log('  为什么这条闸门重要：');"""

assert s.count(OLD_B) == 1, 'B %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 已加三层口径 + 判据⑥')
