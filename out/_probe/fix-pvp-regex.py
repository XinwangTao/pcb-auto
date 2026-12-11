r"""修 _pipeline_rev.txt 的正则：字段名是 `sha256_12`，不是 `sha`。

## 真实文件内容

```
pipeline3.js = pipeline3.js
sha256_12    = 9f74995b3cd2
bytes        = 569849
mtime        = 2026-12-08 05:13:09
fallback     = False
recorded_at  = 2026-12-08 05:43:34
```

我的正则 `/sha\s*=\s*([0-9a-fA-F]{6,64})/` 要求 `sha` 后紧跟空白和 `=`。
实际是 `sha256_12    = ...` —— `sha` 后面是 `256_12`，不匹配。
**于是 artSha 永远是 null，全部当「改前」，判据③ 永远不生效。**

这正是本仓库反复记的「读不到输入却保持沉默」：闸门没报错，
只是把「匹配不到」当成了「没有指纹文件」。

## 修法

`/sha[0-9_a-z]*\s*=\s*([0-9a-fA-F]{6,64})/i` —— 允许 `sha256_12` 这类后缀。

## 附加：读不到时必须能区分

「文件不存在」和「文件存在但没有 sha 字段」是两件事。
后者说明格式变了（或我读错了），应当**显式计数并报出来**，
而不是静默当成「老产物」。
"""
import io

P = 'test/polygon-vertex-parse.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  let artSha = null;
  try {
    const rev = readFileSync(join(full, '_pipeline_rev.txt'), 'utf8');
    const m = rev.match(/sha\\s*=\\s*([0-9a-fA-F]{6,64})/);
    if (m) artSha = m[1].toLowerCase().slice(0, 12);
  } catch { /* 没有指纹文件 */ }"""

NEW = """  // ★ 字段名是 `sha256_12`，不是 `sha`。
  //   上一版写 `/sha\\s*=\\s*(...)/`，要求 sha 后紧跟空白，而实际是 `sha256_12    =`
  //   ⇒ 永远匹配不到 ⇒ artSha 永远 null ⇒ 全部当「改前」⇒ 判据③ 永不生效。
  //   这是「读不到输入却保持沉默」的又一例：没报错，只是把「解析失败」
  //   当成了「没有指纹文件」。
  let artSha = null;
  let revState = 'no-file';
  try {
    const rev = readFileSync(join(full, '_pipeline_rev.txt'), 'utf8');
    const m = rev.match(/sha[0-9_a-z]*\\s*=\\s*([0-9a-fA-F]{6,64})/i);
    if (m) { artSha = m[1].toLowerCase().slice(0, 12); revState = 'ok'; }
    else revState = 'no-sha-field';   // 文件在但格式变了 —— 必须报出来
  } catch { /* 没有指纹文件 = 老产物 */ }
  if (revState === 'no-sha-field') stat.revNoShaField++;"""
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# stat 加字段
OLD2 = """  withRev: 0, shaSamples: new Map() };"""
NEW2 = """  withRev: 0, shaSamples: new Map(), revNoShaField: 0 };"""
assert s.count(OLD2) == 1
s = s.replace(OLD2, NEW2)

# 报告里报 no-sha-field 计数
OLD3 = """console.log(`    有 _pipeline_rev.txt 的产物：${stat.withRev} 条遥测所属目录`);"""
NEW3 = """console.log(`    有 _pipeline_rev.txt 且解析出 sha 的产物：${stat.withRev} 个目录`);
if (stat.revNoShaField) {
  console.log(`    ${C.red}⚠ ${stat.revNoShaField} 个目录有 rev 文件但读不出 sha 字段`
    + ` —— 格式变了，这条判据对它们是瞎的${C.reset}`);
}"""
assert s.count(OLD3) == 1
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：正则支持 sha256_12 字段名 + 区分「无文件」与「读不出字段」')
