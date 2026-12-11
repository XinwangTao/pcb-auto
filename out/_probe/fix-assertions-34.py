"""修 ③④ 的判据：改成剥注释后判**实际代码**，并要求语义完整。

## ③ 为什么没抓到

注入把 `const tok = process.env[EDA_LOCK_TOKEN_ENV];` 改成 `const tok = undefined;`，
但我的判据是 `/sameProcess|自己等自己/.test(bb) && /process\\.exit\\(2\\)/`
—— 这两个词在文件里**别处还有**（`sameProcess` 变量声明、其它 `process.exit(2)`），
于是判据仍绿。

正确判据：**剥注释后**必须同时存在这几块**真实的代码结构**：
  ① `process.env[EDA_LOCK_TOKEN_ENV]`（真的读令牌）
  ② `existsSync(lock)`（真的检查锁）
  ③ 一个 if 分支里同时有 `process.exit(2)`

## ④ 为什么没抓到

注入把 `$env:PCB_AUTO_EDA_LOCK_TOKEN = "$PID"` 换成注释，但
`ra.includes(TOKEN)` 仍被**注释**（L394-395 提到这个变量名）命中。

正确判据：剥掉 ps1 的 `#` 行注释后，必须还能找到**赋值语句**。
"""
import io

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 先加一个剥注释工具（在 read 定义之后）
OLD_READ = """const read = (rel) => {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return null;
  try { return readFileSync(p, 'utf8'); } catch { return null; }
};"""
NEW_READ = """const read = (rel) => {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return null;
  try { return readFileSync(p, 'utf8'); } catch { return null; }
};

// 剥掉注释再判 —— 否则「注释里提到令牌名」会让判据假绿。
// 这是本轮反复踩的坑：run-all.ps1 的 L394-395 是**注释**，却提到令牌名，
// 于是「去掉真正赋值行」的注入没能让判据变红。
const stripComments = (src) => src
  .replace(/\\/\\*[\\s\\S]*?\\*\\//g, '')
  .replace(/^\\s*\\/\\/.*$/gm, '')
  .replace(/^\\s*#.*$/gm, '')
  .replace(/\\s#[^\\n]*$/gm, '');"""
assert s.count(OLD_READ) == 1, 'read 锚点不唯一'
s = s.replace(OLD_READ, NEW_READ)

# ② 改 ③ 的判据
OLD3 = """  // 关键：误包时必须 exit 2，不能继续等。查有没有那个分支。
  ok('② 有「自等自己 ⇒ exit 2」的分支',
    /sameProcess|自己等自己/.test(bb) && /process\\.exit\\(2\\)/.test(bb),
    '缺这条分支则误包仍会白等 900 秒');"""
NEW3 = """  // 关键：误包时必须 exit 2，不能继续等。
  //
  // ⚠ 判据必须看**真实代码结构**，不能只看「文件里有没有这些词」。
  //   第一版判据是 `/sameProcess|自己等自己/ && /process\\.exit\\(2\\)/`，
  //   而注入「把 `const tok = process.env[...]` 改成 undefined」之后，
  //   这两个词在文件别处仍然存在（sameProcess 变量声明、其它 exit(2)），判据照旧绿。
  //   所以这里剥注释 + 要求三块结构同时在场。
  const bbCode = stripComments(bb);
  const readsToken = /process\\.env\\[EDA_LOCK_TOKEN_ENV\\]/.test(bbCode);
  const checksLock = /existsSync\\(lock\\)/.test(bbCode);
  // 「读令牌 + 查锁 + exit(2)」必须在同一个 if 块里（粗略但足够：看这段代码里三者共存）
  const branchIdx = bbCode.indexOf('RONBROKEN');
  const hasVeto = /if\\s*\\([^)]*tok[^)]*\\)[\\s\\S]{0,600}?process\\.exit\\(2\\)/.test(bbCode);
  ok('② 有「自等自己 ⇒ exit 2」的完整分支',
    readsToken && checksLock && hasVeto,
    `读令牌=${readsToken} 查锁=${checksLock} 退出分支=${hasVeto}`
      + (readsToken && checksLock && hasVeto ? '' : ' —— 缺任一块则误包仍会白等 900 秒'));"""
assert s.count(OLD3) == 1, '③ 锚点不唯一'
s = s.replace(OLD3, NEW3)

# ③ 改 ④ 的判据
OLD4 = """  ok('③ run-all.ps1 认识令牌（可被 eda-lock run 包裹）', ra.includes(TOKEN),
    ra.includes(TOKEN) ? '' : `缺 ${TOKEN}：AGENTS.md 推荐的 eda-lock run 形态会自我死锁`);"""
NEW4 = """  // ⚠ 剥注释！第一版用 `ra.includes(TOKEN)`，而 run-all.ps1 的 L394-395 是**注释**，
  //   里面提到这个变量名。于是「把真正的赋值行换成注释」的注入没能让判据变红。
  //   现在要求剥注释后仍存在**赋值语句**。
  const raCode = stripComments(ra);
  const assigns = new RegExp(`\\\\$env:${TOKEN}\\\\s*=`).test(raCode);
  const reads = new RegExp(`\\\\$env:${TOKEN}`).test(raCode);
  ok('③ run-all.ps1 真的读写令牌（可被 eda-lock run 包裹）', reads && assigns,
    `剥注释后 读取=${reads} 赋值=${assigns}`
      + (reads && assigns ? '' : ` —— 缺 ${TOKEN} 的真实赋值：AGENTS.md 推荐的形态会自我死锁`));"""
assert s.count(OLD4) == 1, '④ 锚点不唯一'
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 ③④ 判据（剥注释 + 要求真实代码结构）')
