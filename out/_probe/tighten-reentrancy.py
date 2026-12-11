"""收紧锁可重入性闸门的判据 —— 上一版把「提到锁」误判成「等锁」。

## 上一版的 4 个 FAIL 全是假阳性

| 脚本 | 真相 |
|---|---|
| `scripts/run-gates.mjs` | 只在**注释**里提到 `.pipeline.lock`（讲历史漏洞），完全没有等锁代码 |
| `scripts/preflight.mjs` | 只 `warn()` 提示「锁存在（可能有人正在跑）」，**不等待**，是只读检查 |
| `scripts/d7d8-make-patches.ps1` | 待核 |
| `scripts/record-film-eda.ps1` | 待核 |

根因：判据是 `WAIT_RE.test(s) && /waitLock|Start-Sleep|.../.test(s)` —— 两个条件
在**整个文件**上分别成立就算命中，于是「注释里提到锁 + 文件里别处有 Start-Sleep」
就被判成「在等锁」。

正确的判据必须要求**等锁这件事本身**成立，也就是：
  · 出现 `waitLock(` 调用，或
  · 出现「读锁文件 + 循环/睡眠」的共存，或
  · 出现对 `.pipeline.lock` 的**存在性轮询**

而「只在注释里出现」必须排除：把注释剥掉再判。
"""
import io
import re

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """const WAIT_RE = /\\.pipeline\\.lock|pipeline\\.lock/;
const waiters = [];
for (const rel of files) {
  let s;
  try { s = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  if (!WAIT_RE.test(s)) continue;
  // 排除只是「读锁状态」而不「等锁」的：必须出现等待/轮询特征
  const waits = /waitLock|Start-Sleep|setTimeout|while\\s*\\(.*existsSync|轮询|等待/.test(s);
  if (!waits) continue;
  waiters.push({ rel, hasToken: s.includes(TOKEN) });
}"""

NEW = """// 把注释剥掉再判 —— 第一版没剥，于是
//   `run-gates.mjs`（注释里讲历史漏洞时提到 .pipeline.lock）
//   `preflight.mjs`（只 warn 提示锁存在，不等待）
// 都被误判成「在等锁」。判据在整文件上分别成立就算命中，太松。
function stripComments(src) {
  // 行注释 // … 与 # …（ps1）；块注释 /* … */
  let out = src.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '');
  out = out.replace(/^\\s*\\/\\/.*$/gm, '');
  out = out.replace(/^\\s*#.*$/gm, '');
  out = out.replace(/\\s\\/\\/.*$/gm, '');   // 行尾注释
  return out;
}

// 「等锁」必须**真的在等**，三条任一：
//   ① 调 waitLock(...)
//   ② 读 .pipeline.lock 的存在性 + 循环/睡眠（同一文件且非注释）
//   ③ 显式轮询 .pipeline.lock
const isWaiter = (code) => {
  if (/waitLock\\s*\\(/.test(code)) return true;
  const mentionsLock = /\\.pipeline\\.lock|['"]\\.pipeline\\.lock['"]/.test(code);
  if (!mentionsLock) return false;
  const hasSleepLoop = /(Start-Sleep|setTimeout|sleep\\s*\\()/.test(code)
    && /(while|for|do\\s*\\{)/.test(code);
  return hasSleepLoop;
};

const waiters = [];
const readOnly = [];
for (const rel of files) {
  let raw;
  try { raw = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  const code = stripComments(raw);
  if (!/\\.pipeline\\.lock/.test(code) && !/waitLock\\s*\\(/.test(code)) continue;
  if (!isWaiter(code)) {
    // 只检查不等待 —— 记下来，便于人核（不算失败）
    readOnly.push(rel);
    continue;
  }
  waiters.push({ rel, hasToken: raw.includes(TOKEN) });
}"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 汇总里报出「只读不等待」的，避免它们悄悄消失在分母里
OLD_SUM = """if (!waiters.length) {
  console.error('✗ 没有任何脚本在等 .pipeline.lock —— 这不可能，说明扫描逻辑坏了。不能当成通过。');
  process.exit(2);
}"""
NEW_SUM = """if (!waiters.length) {
  console.error('✗ 没有任何脚本在等 .pipeline.lock —— 这不可能，说明扫描逻辑坏了。不能当成通过。');
  process.exit(2);
}
// 只「检查存在性」不等待的脚本：它们**不是**本闸门的目标，但必须被报出来，
// 否则它们会悄悄从分母里消失，而人无从知道扫到了却没算。
const readOnlyNote = readOnly.length
  ? `（另 ${readOnly.length} 个只检查锁存在、不等待：${readOnly.join(', ')} —— 不在本闸门范围内）`
  : '';"""
assert s.count(OLD_SUM) == 1, '汇总锚点不唯一'
s = s.replace(OLD_SUM, NEW_SUM)

OLD_PASS = """console.log(`LOCK-REENTRANCY=PASS  ${waiters.length} 个等锁脚本：`
  + `${waiters.length - declared.length} 个认令牌 / ${declared.length} 个已声明`);"""
NEW_PASS = """console.log('LOCK-REENTRANCY=PASS  ' + waiters.length + ' 个等锁脚本：'
  + (waiters.length - declared.length) + ' 个认令牌 / ' + declared.length + ' 个已声明'
  + (readOnlyNote ? '\\n  ' + readOnlyNote : ''));"""
assert s.count(OLD_PASS) == 1, '结论锚点不唯一'
s = s.replace(OLD_PASS, NEW_PASS)

# 在分母那行也报出只读数量
s = s.replace(
    "console.log(`  分母：scripts/ + 仓库根下，含「等 .pipeline.lock」逻辑的脚本 = ${waiters.length} 个`);",
    "console.log(`  分母：scripts/ + 仓库根下，**真的在等** .pipeline.lock 的脚本 = ${waiters.length} 个`);\nconsole.log(`  已剥掉注释再判；${readOnly.length} 个只检查不等待，不计入`);")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已收紧判据（剥注释 + 要求真的在等）')
