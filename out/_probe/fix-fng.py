r"""修 fmt-null-gate 的两处判据语义错误。

## ③ 写反了

```js
check('③ 剔注释后定位到的读取点 == 真代码里的读取点',
  readIdxNoStrip < 0 || readIdxNoStrip >= readIdx,
  stripMattered ? `不剔注释会早 ${readIdx - readIdxNoStrip} 行 —— 已剔` : '一致');
```

`stripMattered = true`（不剔注释会早 21 行）意味着**剔除是必要的、且已经生效**，
这是**好事**，应该 PASS。我写成了 `readIdxNoStrip >= readIdx` ⇒
`stripMattered` 时反而 FAIL。判据方向反了。

正确条件：只要「剔注释后的读取点确实是真代码那一行」就成立。
`stripMattered` 说明剔除**必要**，是闸门自身的正确性证明，不该判红。

## ④ 把修复前的产物当成了违反

`Crystal_RTC_Clock-20261208-085515` 与 `Mic_V3-20261208-073410` 是**修复之前**
（`run-all.ps1` mtime 早于它们）构建的。它们 `artifactsFormat=null` 是**缺陷的历史证据**，
不是「修复没生效」。

分界应该用 **`run-all.ps1` 的 mtime**，不是 `pipeline3.js` 的 mtime ——
本缺陷在 run-all.ps1 里，不在 pipeline3.js 里。

## 为什么这个错误值得记

我用了错的分界文件（`pipeline3.js` 而不是 `run-all.ps1`），
于是把「修复前的历史证据」判成「修复后的违反」。
**分界必须锚在缺陷所在的那个文件上。** 锚错了，闸门会永久红。
"""
import hashlib
import io

P = 'test/fmt-null-gate.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── ③ 修方向 ──
OLD3 = """check('③ 剔注释后定位到的读取点 == 真代码里的读取点',
  readIdxNoStrip < 0 || readIdxNoStrip >= readIdx,
  stripMattered ? `不剔注释会早 ${readIdx - readIdxNoStrip} 行 —— 已剔` : '一致');"""

NEW3 = """// ③ 的自检目标不是「剔除前后一致」，而是「剔除后的位置确实落在真代码上」。
// `stripMattered = true` 说明注释里**确实有**冒充代码 —— 那是剔除必要的证明，
// 是这条闸门正确性的证据，**不该判红**。
// 真正该红的是：剔完注释仍定位到注释行（说明剔除逻辑坏了）。
const readLineText = live[readIdx] || '';
check('③ 剔注释后定位到的读取点必须落在真代码上（不是注释行）',
  !readLineText.trim().startsWith('#') && readLineText.trim() !== '',
  stripMattered
    ? `不剔注释会误定位到 L${readIdxNoStrip + 1}，剔后 L${readIdx + 1}（注释里有示例代码，剔除必要）`
    : `剔与不剔都定位到 L${readIdx + 1}（该处注释无冒充代码）`);"""

assert s.count(OLD3) == 1, '③ 锚点 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ── ④ 分界改为 run-all.ps1 的 mtime ──
OLD4 = """let PIPEM = null;
try { PIPEM = statSync(join(ROOT, 'scripts', 'pipeline3.js')).mtimeMs; } catch { /* */ }"""
NEW4 = """// ★ 分界必须锚在**缺陷所在的文件**上 —— 本缺陷在 run-all.ps1，不在 pipeline3.js。
//   我最初用 pipeline3.js 的 mtime，于是把「修复前构建的产物」判成了「修复后的违反」，
//   闸门永久红。分界锚错文件，比没有分界更糟。
let PIPEM = null;
try { PIPEM = statSync(SCRIPT).mtimeMs; } catch { /* */ }"""
assert s.count(OLD4) == 1, '④ 锚点 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

# 报告文案也改：说明这是「修复前证据」
OLD5 = """  for (const x of nullNew.slice(0, 6)) {
    console.log(`       ${C.red}✗${C.reset} [当前代码] ${x.dir}`);
  }"""
NEW5 = """  for (const x of nullNew.slice(0, 6)) {
    console.log(`       ${C.red}✗${C.reset} [run-all.ps1 修改后构建] ${x.dir}`);
  }
  if (nullOld.length) {
    console.log(`       ${C.dim}${nullOld.length} 个是 run-all.ps1 修改前构建的 —— 缺陷的历史证据，已豁免${C.reset}`);
  }"""
assert s.count(OLD5) == 1, '⑤ 锚点 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

OLD6 = """  check('④ 当前代码构建的产物里 artifactsFormat 不许是 null',
    nullNew.length === 0,
    nullNew.length === 0
      ? `当前代码 ${evNull - nullOld.length === 0 ? '全部有读数' : '无 null'}；历史 ${nullOld.length} 个已豁免`
      : `${nullNew.length} 个当前代码构建的产物 artifactsFormat 仍是 null`);"""
NEW6 = """  check('④ run-all.ps1 修改后构建的产物里 artifactsFormat 不许是 null',
    nullNew.length === 0,
    nullNew.length === 0
      ? `修改后构建的 ${evCount - evNull} 个全部有读数；修改前的 ${nullOld.length} 个已豁免`
      : `${nullNew.length} 个修改后构建的产物 artifactsFormat 仍是 null`);"""
assert s.count(OLD6) == 1, '⑥ 锚点 %d' % s.count(OLD6)
s = s.replace(OLD6, NEW6)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ ③ 方向修正 + ④ 分界改锚 run-all.ps1')
