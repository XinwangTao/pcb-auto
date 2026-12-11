r"""两处修：

## A. 闸门① 的真缺陷：`wired` 无法区分「定义了」和「调用了」

```js
const hasFn = /function dropRedundantDrill\(dir\)/.test(code);
const wired = /dropRedundantDrill\(dir\)/.test(code);
```

函数定义的签名 `function dropRedundantDrill(dir)` **本身就含** `dropRedundantDrill(dir)`。
所以 `wired` 在只定义不调用时也 true ⇒ 判据① 永远通过 ⇒ **它是假闸门**。

这正是本仓库反复记的「一个在读不到输入时保持沉默的检查，不是检查」的变体：
**一个永真的判据不是判据。**

修法：调用点必须**不是**定义行。用两条判据分开：
- `hasFn`：`function dropRedundantDrill(dir)` 存在
- `wired`：存在 `dropRedundantDrill(dir)` 且**该行不以 function 开头**
  但 `注释`里也可能出现 —— 所以还要排除注释行。

代码里已有 `code`（去注释），所以只需排除 `function ` 前缀：
```js
const callLines = code.split('\n').filter((l) => /dropRedundantDrill\(dir\)/.test(l)
  && !/^\s*function\s/.test(l));
const wired = callLines.length > 0;
```

## B. prove-ds 的期望文案大小写

闸门输出 `删文件写法=true`（模板字符串里 `${deletesFile}` 是 JS boolean → `true` 小写）。
我的期望写 `删文件写法=True`（大写）。改小写。
"""
import io

# ── A. 修闸门 ──
G = 'test/drill-semantics.mjs'
g = io.open(G, encoding='utf-8').read()

OLD = """const hasFn = /function dropRedundantDrill\\(dir\\)/.test(code);
const wired = /dropRedundantDrill\\(dir\\)/.test(code);
check('① fix-artifacts.js 有 dropRedundantDrill 且已接入主流程',
  hasFn && wired,
  hasFn && wired ? '函数已定义并调用' : `定义=${hasFn} 调用=${wired}`);"""

NEW = """// ★ 判据① 必须区分「定义了」和「调用了」。
//   第一版写 `const wired = /dropRedundantDrill\\(dir\\)/.test(code)` ——
//   而函数签名 `function dropRedundantDrill(dir)` **本身就含** `dropRedundantDrill(dir)`，
//   所以只定义不调用时 wired 也为 true ⇒ 判据永远通过 ⇒ **它是假判据**。
//   这正是「一个永真的判据不是判据」。
//
//   修法：调用行必须不以 `function ` 开头（`code` 已去掉注释，所以只剩代码行）。
const hasFn = /function dropRedundantDrill\\(dir\\)/.test(code);
const callLines = code.split('\\n').filter((l) => /dropRedundantDrill\\(dir\\)/.test(l)
  && !/^\\s*function\\s/.test(l));
const wired = callLines.length > 0;
check('① fix-artifacts.js 有 dropRedundantDrill 且已接入主流程（调用点非定义行）',
  hasFn && wired,
  hasFn && wired
    ? `函数已定义；调用点 ${callLines.length} 处：${callLines.map((l) => l.trim()).join(' | ').slice(0, 80)}`
    : `定义=${hasFn} 非定义行的调用=${callLines.length}`);"""

assert g.count(OLD) == 1, '闸门锚点 %d' % g.count(OLD)
g = g.replace(OLD, NEW)
io.open(G, 'w', encoding='utf-8').write(g)
print('  A. 已修闸门①：wired 排除定义行')

# ── B. 修证明脚本的期望文案 ──
P = 'out/_probe/prove-ds.py'
p = io.open(P, encoding='utf-8').read()
p = p.replace(
    "'FAIL' in o and '删文件写法=True' in o.replace(' ', '')",
    "'FAIL' in o and '删文件写法=true' in o.replace(' ', '')")
io.open(P, 'w', encoding='utf-8').write(p)
print('  B. 已修期望文案：True → true')
