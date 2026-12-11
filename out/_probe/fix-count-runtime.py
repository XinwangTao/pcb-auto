"""把「计数自洽」改成运行时计数 —— 这才是正确做法。

上一版错在哪：
  · 它数的是**源码里 `check(` 出现几次**（54 次），
    而循环会把它展开成**运行时 62 条断言**（lid 那组一条 check 跑 7 次）。
    源码计数 ≠ 运行时断言数，这个判据从根上就量错了对象。
  · 它的第二条断言正则 `/17 组坏样本/` 命中了**它自己写的注释** ——
    自指陷阱：检查「有没有写死旧数字」的那段代码，本身就把旧数字写进了源码。

正确做法：让 `check()` 自己累加，结论行直接用运行时计数。
这样根本不需要 `ASSERTIONS` / `NEG_CASES` 常量，
也就**不存在常量腐烂**这件事 —— 从「靠人记得改」变成「结构上不可能错」。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 删掉上一版加的常量块（含其注释）
OLD_CONSTS = """
// 这两个数字是给结论行用的。它们必须与文件里真实的断言数一致 ——
// 所以下面有自证：播下的断言数对不上就退 1（见文件末尾的「计数自洽」断言）。
// 重算方式：跑一遍本文件，数输出里 `ok` 开头的行。
const ASSERTIONS = 62;   // ok 断言总数
const NEG_CASES = 29;    // 其中 ★ 开头（反例）的条数
"""
assert s.count(OLD_CONSTS) == 1, '常量块锚点不唯一: %d' % s.count(OLD_CONSTS)
s = s.replace(OLD_CONSTS, '')

# ② 让 check() 累加运行时计数
OLD_CHECK = """const check = (name, cond, detail) => {"""
assert s.count(OLD_CHECK) == 1, 'check 定义锚点不唯一'
NEW_CHECK = """// 运行时计数：结论行的数字从这里取，不写死、也不需要常量。
// 为什么不用常量：常量会腐烂（加断言忘了改），而这条文件的价值恰恰是「覆盖面变了」
// —— 上一版结论行写死的「17 组坏样本」已经和实际的 29 组脱节了。
let ranAssertions = 0;
let ranNegatives = 0;
const check = (name, cond, detail) => {
  ranAssertions++;
  if (String(name).includes('★')) ranNegatives++;"""
s = s.replace(OLD_CHECK, NEW_CHECK, 1)

# ③ 删掉上一版那段错误的「计数自洽」块（累计它的两条 check 也在 ranAssertions 里，
#    但那没问题：它们也是真实播下的断言）
OLD_BLOCK_START = "// ── 18. 计数自洽：结论行的数字必须等于实际播下的断言数 ──────────────"
OLD_BLOCK_END = "console.log('');\nif (fails) {"
i = s.index(OLD_BLOCK_START)
j = s.index(OLD_BLOCK_END)
NEW_BLOCK = r'''// ── 18. 计数自洽：结论行必须用运行时计数，不许写死 ──────────────────
//
// 上一版这里数的是**源码里 `check(` 出现几次**，而循环会把它展开成更多条运行时断言
// （lid 那组一条 check 跑 7 次）—— 源码计数 ≠ 断言数，量错了对象。
// 它的第二条断言还去正则 `/17 组坏样本/`，结果命中的是**它自己写的注释**：
// 检查「有没有写死旧数字」的代码，本身把旧数字写进了源码。
//
// 现在改成：`check()` 自己累加 `ranAssertions`，结论行直接用。
// 于是「忘了改常量」这件事**结构上不可能发生**。
{
  check('★ 结论行用的是运行时计数（源码里没有写死的断言总数）',
    !/const ASSERTIONS = \d+/.test(readFileSync(new URL(import.meta.url), 'utf8')));
  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,
    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条`);
}

'''
s = s[:i] + NEW_BLOCK + s[j:]

# ④ 结论行改用运行时计数
OLD_TAIL = """// 结论行不写死计数 —— 写死的数字必然腐烂，这条注释自己就是证据
// （它曾经写「17 组坏样本」，而实际已远不止）。
// 计数从本文件的断言常量取，改断言时不用记得同时改这里。
console.log(`外壳自证闸门自测：全部符合预期（好样本通过，`
  + `${NEG_CASES} 组坏样本全部被抓，共 ${ASSERTIONS} 条断言，`
  + `含 lid 8 项 / 天线埋入 / 极性未知三类反例）`);"""
assert s.count(OLD_TAIL) == 1, '结论行锚点不唯一: %d' % s.count(OLD_TAIL)
NEW_TAIL = """// 结论行的数字来自运行时计数（`check()` 自己累加），不写死、不引用常量。
// 这样「加了断言但忘了改结论行」结构上不可能发生。
console.log('外壳自证闸门自测：全部符合预期（好样本通过，'
  + `${ranNegatives} 条 ★ 反例全部被抓，共 ${ranAssertions} 条断言，`
  + '含 lid 8 项 / 天线埋入 / 极性未知三类反例）');"""
s = s.replace(OLD_TAIL, NEW_TAIL)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成运行时计数')
