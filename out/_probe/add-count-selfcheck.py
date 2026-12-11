"""给 selftest 加「计数自洽」断言（修正版：先补 readFileSync 导入）。

为什么需要：结论行是唯一一行人可能只读的结论。它曾写死「17 组坏样本」，
而实际已有 29 组 —— 旧计数会让人以为覆盖面没变。
改成引用常量后，常量本身也会腐烂（下次加断言忘了改），
所以让文件自己检查自己。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 补 readFileSync 导入（幂等）
OLD_IMP = "import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';"
NEW_IMP = "import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';"
assert s.count(OLD_IMP) == 1, '导入锚点不唯一: %d' % s.count(OLD_IMP)
s = s.replace(OLD_IMP, NEW_IMP)

# ② 插入计数自洽断言
ANCHOR = "console.log('');\nif (fails) {\n  console.error(`✗ 自证失败 ${fails} 项"
assert s.count(ANCHOR) == 1, '插入锚点不唯一: %d' % s.count(ANCHOR)

BLOCK = r'''// ── 18. 计数自洽：结论行的数字必须等于实际播下的断言数 ──────────────
//
// 结论行是**唯一一行**人可能只读的结论。它曾经写死「17 组坏样本」，
// 而实际已经有 29 组 —— 旧计数会让人以为覆盖面没变，而覆盖面正是本文件的价值。
//
// 改成引用常量之后，常量本身也会腐烂（下次加断言忘了改）。
// 所以让文件自己检查自己：数源码里 `check(` 出现几次，对不上就退 1。
{
  const src = readFileSync(new URL(import.meta.url), 'utf8');
  // `check(` 出现在两处：定义处 `const check = (` 一处，其余都是调用。
  const callSites = (src.match(/\bcheck\(/g) || []).length - 1;
  // 本段自己再播 2 条，所以期望 = ASSERTIONS + 2。
  const expected = ASSERTIONS + 2;
  check('★ 计数自洽：ASSERTIONS 常量与实际断言数一致',
    callSites === expected,
    `源码里调用 check( ${callSites} 次；期望 ${expected}（改断言后请同步改 ASSERTIONS）`);
  check('★ 结论行的数字来自常量而非写死',
    !/17 组坏样本/.test(src) && /NEG_CASES/.test(src));
}

'''

s = s.replace(ANCHOR, BLOCK + ANCHOR)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已插入计数自洽断言 + 补 readFileSync 导入')
