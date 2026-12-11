"""第三版判据：要求「等待」与「锁」在**同一段代码邻近**，且排除字符串字面量。

前两版都太松：
  第一版：整文件上两个正则分别成立就命中 → run-gates.mjs（注释提到锁）误判
  第二版：剥了注释，但 `preflight.mjs` 仍误判 —— 因为
          · `Start-Sleep` 在**字符串字面量**里（L188 是一句给用户看的提示文字）
          · `for (...)` 是 L102/L113 遍历依赖包，与锁毫无关系
          判据仍是在整文件上分别成立。

第三版：只接受三种**结构上真的是在等**的形态，且必须在锁出现的附近：
  ① `waitLock(` 调用
  ② `while (...)` 里出现 `.pipeline.lock`（存在性轮询）
  ③ 读 `.pipeline.lock` 之后 20 行内出现 `Start-Sleep`/`setTimeout`/`sleep(` 且在循环里
并先剥掉字符串字面量（单/双/反引号），避免提示文字干扰。
"""
import io

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

OLD_START = "// 把注释剥掉再判 —— 第一版没剥，于是"
OLD_END = "  waiters.push({ rel, hasToken: raw.includes(TOKEN) });\n}"

i = s.index(OLD_START)
j = s.index(OLD_END) + len(OLD_END)

NEW = '''// 判据演进史（三版，每版都是被假阳性逼出来的）：
//   ① 整文件上两个正则分别成立就命中 → `run-gates.mjs` 仅注释提到锁，误判
//   ② 剥了注释，仍误判 `preflight.mjs`：它的 `Start-Sleep` 在**字符串字面量**里
//      （一句给用户看的提示文字），`for (...)` 是遍历依赖包，与锁无关
//   ③ 本版：先剥注释**和字符串字面量**，再要求「等待」与「锁」在结构上真的相邻
function stripNonCode(src) {
  // 块注释、行注释
  let out = src.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '');
  out = out.replace(/^\\s*\\/\\/.*$/gm, '');
  out = out.replace(/^\\s*#.*$/gm, '');
  out = out.replace(/\\s\\/\\/.*$/gm, '');
  // 字符串字面量（单/双/反引号，非贪婪、不跨行太多）—— 提示文字里常出现 sleep/lock
  out = out.replace(/'[^'\\n]{0,200}'/g, "''");
  out = out.replace(/"[^"\\n]{0,200}"/g, '""');
  out = out.replace(/`[^`]{0,300}`/g, '``');
  return out;
}

// 只在**锁出现的行附近**找等待证据，且必须结构上像「真的在等」
const READ_LOCK = /\\.pipeline\\.lock|waitLock\\s*\\(/;
const SLEEP = /(Start-Sleep|setTimeout\\s*\\(|sleep\\s*\\()/;
const LOOP = /(while\\s*\\(|for\\s*\\(|do\\s*\\{)/;

const isWaiter = (code) => {
  // ① 调 waitLock(...)
  if (/waitLock\\s*\\(/.test(code)) return true;
  const lines = code.split('\\n');
  for (let k = 0; k < lines.length; k++) {
    if (!READ_LOCK.test(lines[k])) continue;
    // ② 同一行就是 while 轮询
    if (/while\\s*\\(/.test(lines[k]) && /\\.pipeline\\.lock/.test(lines[k])) return true;
    // ③ 锁出现处前后 25 行内同时有「睡眠」与「循环」
    const win = lines.slice(Math.max(0, k - 25), k + 26).join('\\n');
    if (SLEEP.test(win) && LOOP.test(win)) return true;
  }
  return false;
};

const waiters = [];
const readOnly = [];
for (const rel of files) {
  let raw;
  try { raw = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  const code = stripNonCode(raw);
  if (!READ_LOCK.test(code)) continue;
  if (!isWaiter(code)) {
    readOnly.push(rel);
    continue;
  }
  waiters.push({ rel, hasToken: raw.includes(TOKEN) });
}'''

s = s[:i] + NEW + s[j:]
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成第三版判据（剥字符串 + 要求结构相邻）')
