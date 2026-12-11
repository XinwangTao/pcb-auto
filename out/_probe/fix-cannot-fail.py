"""修 ④ 断言永不失败的问题 —— 我用了只打印的 `ok()`。

## 错误

闸门里有两个辅助：
    const bad = (n, d) => { ...; fails++; };     // 失败时才调
    const ok  = (n, d) => console.log(...);       // 只打印，不参与判定

而我的 ④ 三条断言写成了：
    ok('④ 根因在源码里仍成立…', usesFill && knowsPads, ...)
    ok('④ 「只普查不建」的推迟决定仍在…', deferred, ...)

即使条件为 false，`ok()` 也只打印「ok」那一行，`fails` 不变，**闸门照常 PASS**。
反向证明里注入 ①②③ 全都没变红，就是这个原因 —— 不是竞态，是断言本身失效。

这是本 session 第四次踩「无法失败的断言」（前三次：`checked` 从未 push、
`!r.recovered` 死代码、注入在当前数据上 no-op）。共同点都是：
**写的时候看着像在检查，实际上没有能力说「不」。**

## 修法

引入 `check(name, cond, detail)`：条件为真走 ok、为假走 bad。
所有断言统一走它，不再直接调 `ok` 做判定。
"""
import io

P = 'test/slot-keepout-structural.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 加 check 辅助
OLD_H = """let fails = 0;
const bad = (n, d) => { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; };
const ok = (n, d) => console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);"""
NEW_H = """let fails = 0;
const bad = (n, d) => { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; };
const ok = (n, d) => console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);

// ⚠ `ok()` 只打印、不参与判定。断言一律走 `check()`。
//   我第一版把三条断言写成 `ok('…', cond, …)` —— 条件为假时它照样打印绿字、
//   `fails` 不变、闸门照常 PASS。反向证明注入 ①②③ 全没变红就是这个原因。
//   一个无法失败的断言比没有断言更糟：它让人以为那里被守着。
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };"""
assert s.count(OLD_H) == 1, '辅助锚点不唯一'
s = s.replace(OLD_H, NEW_H)

# ② ⑥ 三处 ok(...断言...) 改成 check(...)
s = s.replace(
    "ok('④ 根因在源码里仍成立（用 Fill 找槽 + 已知槽是 Pad）', usesFill && knowsPads,",
    "check('④ 根因在源码里仍成立（用 Fill 找槽 + 已知槽是 Pad）', usesFill && knowsPads,")
s = s.replace(
    "ok('④ 「只普查不建」的推迟决定仍在代码里（附理由）', deferred,",
    "check('④ 「只普查不建」的推迟决定仍在代码里（附理由）', deferred,")

# ③ ①②③ 本来用 if/else + bad()，也统一成 check
s = s.replace(
    """if (foundPos.length === 0) {
  ok('① found 在所有产物上恒为 0 —— 结构性失效，不是偶发', `${rows.length}/${rows.length}`);
} else {
  bad('① found 出现 > 0', `${foundPos.length} 份 —— 说明机制并非结构性失效，本闸门的结论需重写`);
}""",
    """check('① found 在所有产物上恒为 0 —— 结构性失效，不是偶发', foundPos.length === 0,
  foundPos.length === 0
    ? `${rows.length}/${rows.length}`
    : `${foundPos.length} 份出现 > 0 —— 说明机制并非结构性失效，本闸门的结论需重写`);""")

s = s.replace(
    """if (withSlots.length > 0) {
  ok('② 板上有槽的产物 > 0 —— 与 found=0 构成矛盾（查错了对象）',
    `${withSlots.length} 份有槽，${contradiction.length} 份同时 found=0`);
} else {
  bad('② 没有任何产物有槽', '无法证明「found=0 与有槽矛盾」，本闸门的核心推断失去依据');
}""",
    """check('② 板上有槽的产物 > 0 —— 与 found=0 构成矛盾（查错了对象）', withSlots.length > 0,
  withSlots.length > 0
    ? `${withSlots.length} 份有槽，${contradiction.length} 份同时 found=0`
    : '无法证明「found=0 与有槽矛盾」，本闸门的核心推断失去依据');""")

s = s.replace(
    """if (createdPos.length === 0) {
  ok('③ created 恒为 0 —— 禁布区从未建成（与 L4693「只普查、不建」一致）');
} else {
  console.log(`  ${C.yellow}注意${C.reset} created > 0 出现 ${createdPos.length} 份 —— 机制可能已被修好，`);
  console.log('    请收紧本闸门并更新 docs/SLOT-KEEPOUT-BASELINE.json');
}""",
    """check('③ created 恒为 0 —— 禁布区从未建成（与 L4693「只普查、不建」一致）',
  createdPos.length === 0,
  createdPos.length === 0 ? '' : `created > 0 出现 ${createdPos.length} 份 —— 机制可能已被修好，`
    + '请收紧本闸门并更新 docs/SLOT-KEEPOUT-BASELINE.json');""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已把全部断言改成 check()')
