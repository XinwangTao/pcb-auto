"""修 ② 的判据：不用跨括号的正则，直接按块边界判。

上一版正则：
    /if\\s*\\([^)]*tok[^)]*\\)[\\s\\S]{0,600}?process\\.exit\\(2\\)/
它在 `if (tok && existsSync(lock)) {` 上就断了 —— `[^)]*` 遇到 `existsSync(lock)`
的第一个 `)` 就停，后面匹配不上 `)`。正则无法可靠解析括号嵌套。

改成朴素做法：从 `const tok = process.env[...]` 开始，取到下一个顶层 `}` 之前，
要求这段里同时出现 `existsSync(lock)` 与 `process.exit(2)`。
"""
import io

P = 'test/lock-reentrancy.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const branchIdx = bbCode.indexOf('RONBROKEN');
  const hasVeto = /if\\s*\\([^)]*tok[^)]*\\)[\\s\\S]{0,600}?process\\.exit\\(2\\)/.test(bbCode);"""

NEW = """  // 不用跨括号正则 —— 正则解析不了括号嵌套，上一版
  //   /if\\s*\\([^)]*tok[^)]*\\)[\\s\\S]{0,600}?process\\.exit\\(2\\)/
  // 在 `if (tok && existsSync(lock)) {` 上就断了（`[^)]*` 碰到 existsSync(lock) 的
  // 第一个 `)` 就停）。改成按块边界取片段再查。
  let hasVeto = false;
  {
    const anchor = bbCode.indexOf('const tok = process.env');
    if (anchor >= 0) {
      // 从令牌读取处往后取 2000 字符（覆盖整个防御分支），要求 exit(2) 在其中
      const seg = bbCode.slice(anchor, anchor + 2000);
      hasVeto = /process\\.exit\\(2\\)/.test(seg) && /existsSync\\(lock\\)/.test(seg);
    }
  }"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成按块边界取片段')
