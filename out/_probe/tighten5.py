"""第五版：`$lockFile` 变量名不能无脑放宽 —— 它可能是**另一把锁**。

## 第四版的假阳性

`scripts/record-final.ps1` 里：
    L87:  $lockFile = 'out\\.rec-board.json'      ← 完全是另一把锁！
    L165: while ($true) { ...; Start-Sleep ... }

我的判据把它识别成「等 .pipeline.lock」并对它报 FAIL。而它与 `.pipeline.lock`
毫无关系 —— 报它 FAIL 等于让人去改一个不该改的文件。

## 正确做法

变量形态必须**有证据指向 .pipeline.lock**，不能只看变量名叫 lockFile：
  · 要么文件里出现 `.pipeline.lock` 字面量（run-all.ps1 的 L104 就是），
    且该变量在附近被赋值成它；
  · 要么变量名里带 `pipeline` 字样（`$PipelineLock`）。

具体：识别「锁标识符」为下列之一
  ① `.pipeline.lock` 字面量
  ② 变量名同时含 pipeline 与 lock（不分大小写）
而 `$lockFile` / `$LockFile` 这种泛名**只有**在文件里能证明它指向 .pipeline.lock 时才算。
"""
import io

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """// 锁的多种形态：字面量，或约定俗成的变量名（run-all.ps1 走 $LockFile）
const READ_LOCK = /\\.pipeline\\.lock|\\$(?:LockFile|lockFile|LOCK_FILE)\\b|\\blockFile\\b/i;"""

NEW = """// 锁的识别必须是**有证据指向 .pipeline.lock** 的形态：
//   ① `.pipeline.lock` 字面量（run-all.ps1 L104 `$LockFile = Join-Path $Root '.pipeline.lock'`）
//   ② 变量名同时含 pipeline 与 lock
//
// ⚠ 第四版把 `$lockFile` / `lockFile` 这种**泛名**也算进来，于是
//   `scripts/record-final.ps1` 的 `$lockFile = 'out\\.rec-board.json'`（另一把锁！）
//   被误判成等 `.pipeline.lock`，对它报了 FAIL —— 等于让人去改一个不该改的文件。
const LOCK_LITERAL = /\\.pipeline\\.lock/i;
const LOCK_NAMED_VAR = /\\$?[A-Za-z_]*pipeline[A-Za-z_]*lock[A-Za-z_]*\\b/i;

/** 这个文件里的锁标识符是否真的指向 .pipeline.lock？ */
function lockIdentifiers(code) {
  return {
    literal: LOCK_LITERAL.test(code),
    namedVar: LOCK_NAMED_VAR.test(code),
  };
}"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 改 isWaiter 与主循环
OLD2 = """const isWaiter = (code) => {
  if (/waitLock\\s*\\(/.test(code)) return true;   // 显式等待函数
  const lines = code.split('\\n');
  for (let k = 0; k < lines.length; k++) {
    if (!READ_LOCK.test(lines[k])) continue;
    const win = lines.slice(Math.max(0, k - 25), k + 26).join('\\n');
    if (SLEEP_STMT.test(win) && LOOP.test(win)) return true;
  }
  return false;
};"""

NEW2 = """const isWaiter = (code) => {
  // 显式等待函数 —— build-board.mjs 走这条
  if (/waitLock\\s*\\(/.test(code)) return true;
  const ids = lockIdentifiers(code);
  if (!ids.literal && !ids.namedVar) return false;   // 没有任何证据指向 .pipeline.lock
  const lines = code.split('\\n');
  const lockLineRe = ids.literal
    ? new RegExp(LOCK_LITERAL.source, 'i')
    : new RegExp(LOCK_NAMED_VAR.source, 'i');
  for (let k = 0; k < lines.length; k++) {
    if (!lockLineRe.test(lines[k])) continue;
    const win = lines.slice(Math.max(0, k - 25), k + 26).join('\\n');
    if (SLEEP_STMT.test(win) && LOOP.test(win)) return true;
  }
  return false;
};"""
assert s.count(OLD2) == 1, '第二锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = """  const code = stripCommentsOnly(raw);
  if (!READ_LOCK.test(code)) continue;
  if (!isWaiter(code)) {"""
NEW3 = """  const code = stripCommentsOnly(raw);
  const ids = lockIdentifiers(code);
  if (!ids.literal && !ids.namedVar && !/waitLock\\s*\\(/.test(code)) continue;
  if (!isWaiter(code)) {"""
assert s.count(OLD3) == 1, '第三锚点不唯一: %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改第五版（锁标识必须有证据指向 .pipeline.lock）')
