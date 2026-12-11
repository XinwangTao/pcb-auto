"""第四版判据：不剥字符串，改用「语句位置」排除假阳性。

## 第三版造成的假阴性（比假阳性危险得多）

第三版把**字符串字面量**剥掉了，于是：
  `run-all.ps1` L104 的 `$LockFile = Join-Path $Root '.pipeline.lock'`
  → 变成 `$LockFile = Join-Path $Root ''`
  → 全文再无 `.pipeline.lock` 字面量 → 扫描不到 → **分母从 5 掉到 1**。

`run-all.ps1` 恰恰是这道闸门最重要的对象（AGENTS.md 四条硬规则全都关于它）。
它被漏掉之后，闸门打印 `PASS 1 个等锁脚本` —— 看起来干净，实际瞎了。

## 正确判据

不剥字符串（锁文件名常常只以字面量出现一次），而是：
  ① 只剥注释；
  ② 锁的识别放宽到**变量形态**：`.pipeline.lock` | `$LockFile` | `lockFile` | `LOCK_FILE`；
  ③ 睡眠必须是**语句位置**（行首空白 / `;` / `{` / `}` 之后），
     这样 `preflight.mjs` 里 `+ ' Start-Sleep 25 ...'` 这种提示文字不会被当成代码；
  ④ 锁标识符出现处 ±25 行内同时有「语句位置的睡眠」与「循环」。
"""
import io

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

START = "// 判据演进史（三版，每版都是被假阳性逼出来的）："
END = "  waiters.push({ rel, hasToken: raw.includes(TOKEN) });\n}"

i = s.index(START)
j = s.index(END) + len(END)

NEW = '''// 判据演进史（四版，每版都是被一次错判逼出来的）：
//   ① 整文件上两个正则分别成立就命中 → `run-gates.mjs` 仅注释提到锁，**假阳性**
//   ② 剥注释，仍误判 `preflight.mjs`：`Start-Sleep` 在**字符串字面量**里（提示文字）
//   ③ 连字符串一起剥 → `run-all.ps1` 用 `$LockFile` 变量间接引用，唯一的
//      `'.pipeline.lock'` 字面量被剥掉 ⇒ 扫描不到 ⇒ 分母从 5 掉到 1，**假阴性**
//      （它恰恰是这道闸门最重要的对象 —— AGENTS.md 四条硬规则全都关于它）
//   ④ 本版：只剥注释；锁的识别放宽到变量形态；睡眠必须在**语句位置**。
//
// 教训：剥字符串会剥掉「锁文件名只以字面量出现一次」这种真实形态；
//       而判假阳性应当靠「这句代码在不在语句位置」，不是靠删文本。
function stripCommentsOnly(src) {
  let out = src.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '');
  out = out.replace(/^\\s*\\/\\/.*$/gm, '');
  out = out.replace(/^\\s*#.*$/gm, '');
  out = out.replace(/\\s\\/\\/.*$/gm, '');
  return out;
}

// 锁的多种形态：字面量，或约定俗成的变量名（run-all.ps1 走 $LockFile）
const READ_LOCK = /\\.pipeline\\.lock|\\$(?:LockFile|lockFile|LOCK_FILE)\\b|\\blockFile\\b/i;
// 睡眠必须处于语句位置：行首空白之后，或 ; { } 之后。
// 这样 `+ ' Start-Sleep 25 ; ...'` 这类字符串里的内容不会被当成代码。
const SLEEP_STMT = /(?:^|[;{}])\\s*(Start-Sleep|setTimeout\\s*\\(|sleep\\s*\\()/m;
const LOOP = /(while\\s*\\(|for\\s*\\(|do\\s*\\{)/;

const isWaiter = (code) => {
  if (/waitLock\\s*\\(/.test(code)) return true;   // 显式等待函数
  const lines = code.split('\\n');
  for (let k = 0; k < lines.length; k++) {
    if (!READ_LOCK.test(lines[k])) continue;
    const win = lines.slice(Math.max(0, k - 25), k + 26).join('\\n');
    if (SLEEP_STMT.test(win) && LOOP.test(win)) return true;
  }
  return false;
};

const waiters = [];
const readOnly = [];
for (const rel of files) {
  let raw;
  try { raw = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  const code = stripCommentsOnly(raw);
  if (!READ_LOCK.test(code)) continue;
  if (!isWaiter(code)) {
    readOnly.push(rel);
    continue;
  }
  waiters.push({ rel, hasToken: raw.includes(TOKEN) });
}'''

s = s[:i] + NEW + s[j:]
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改第四版（不剥字符串 + 语句位置判睡眠）')
