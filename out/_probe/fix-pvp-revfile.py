"""改判据③ 用 `_pipeline_rev.txt` —— 产物目录里真的记着构建用的 pipeline3 sha。

## 我上一版的两个错

1. 在 `_log.json` 里找 sha（找不到）—— 真实位置是产物目录的 `_pipeline_rev.txt`
2. 误以为「用 generatedAt 判断」够了 —— 052835 是**改前启动、改后完成**，
   generatedAt 晚于修复点，于是旧指纹被当成新违规报红

## 真实格式（run-all.ps1 L212-221 产生）

`_pipeline_rev.txt` 里是 `key = value` 若干行，含 `file` / `sha` / `bytes` / `mtime`。

实测 052835：
```
pipeline3.js sha=9f74995b3cd2 569849B mtime=2026-12-08 05:13:09
```
那个 sha 与我改前的 `fdfe9d783f6e` 不同、与改后的 `f8a3fbd55602` 也不同 ——
说明构建期间文件又被别人（或我的后续编辑）改过。
**这正好说明「必须按 sha 判，不能按时间判」。**

## 判据

- 读 `_pipeline_rev.txt` 的 sha
- 与当前 `pipeline3.js` 的 sha256_12 相等 ⇒ 改后产物
- 不等或读不到 ⇒ 改前产物（不知道就当旧账，宁可少报不误报）
"""
import io

P = 'test/polygon-vertex-parse.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  // 产物记录的 pipeline3 sha（build 会记 `pipeline3.js sha=...`）
  let artSha = null;
  try {
    const ltxt = readFileSync(lp, 'utf8');
    const m = ltxt.match(/pipeline3\\.js[^0-9a-f]{0,20}([0-9a-f]{12})/i);
    if (m) artSha = m[1].toLowerCase();
  } catch { /* 读不到 */ }

  // 「改后产物」= 记录的 sha 与当前文件一致。
  // 没记 sha 的老产物一律当改前（不知道就当旧账，宁可少报也不误报）。
  const isPost = artSha ? artSha === CUR_SHA : false;"""

NEW = """  // 产物目录里的 `_pipeline_rev.txt` 记着这一轮**真正用的** pipeline3.js 指纹。
  //
  // 格式（run-all.ps1 L212-221 产生）：key = value 若干行，含 file/sha/bytes/mtime。
  //
  // ★ 必须按 sha 判，不能按 generatedAt 判：
  //   052835 是**改前启动、改后完成**（05:28 启动 / 05:43 完成），
  //   generatedAt 晚于 POLY_FIX_AT，于是它的旧指纹被当成新违规报红。
  //   时间戳回答「什么时候完成」，不回答「用哪份代码构建」。
  let artSha = null;
  try {
    const rev = readFileSync(join(full, '_pipeline_rev.txt'), 'utf8');
    const m = rev.match(/sha\\s*=\\s*([0-9a-fA-F]{6,64})/);
    if (m) artSha = m[1].toLowerCase().slice(0, 12);
  } catch { /* 没有指纹文件 */ }

  // 「改后产物」= 记录的 sha 与当前文件一致。
  // 没记 sha 的产物一律当改前（不知道就当旧账，宁可少报也不误报）。
  const isPost = artSha !== null && artSha === CUR_SHA;"""
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 报告里补上样本统计
OLD2 = """console.log(`    （「改后」口径 = 产物记录的 pipeline3 sha == 当前 ${CUR_SHA}；`
  + `没记 sha 的老产物算改前）`);"""
NEW2 = """console.log(`    （「改后」口径 = _pipeline_rev.txt 的 sha == 当前 ${CUR_SHA}；`
  + `sha 不符或读不到算改前）`);
console.log(`    有 _pipeline_rev.txt 的产物：${stat.withRev} 条遥测所属目录`);
if (stat.shaSamples.size) {
  console.log(`    产物记录的 sha 分布（前 5）：`
  + `${[...stat.shaSamples.entries()].slice(0, 5)
    .map(([k, n]) => `${k || '(无)'}x${n}`).join(', ')}`);
}"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# stat 里加字段
OLD3 = """const stat = { total: 0, poly: 0, polyFp: 0, polyPre: 0, polyPreFp: 0,
  polyPost: 0, polyPostFp: 0, byKind: new Map() };"""
NEW3 = """const stat = { total: 0, poly: 0, polyFp: 0, polyPre: 0, polyPreFp: 0,
  polyPost: 0, polyPostFp: 0, byKind: new Map(),
  withRev: 0, shaSamples: new Map() };"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

OLD4 = """  const isPost = artSha !== null && artSha === CUR_SHA;"""
NEW4 = """  const isPost = artSha !== null && artSha === CUR_SHA;
  if (artSha !== null) stat.withRev++;
  if (artSha) stat.shaSamples.set(artSha, (stat.shaSamples.get(artSha) || 0) + 1);"""
assert s.count(OLD4) == 1, '锚点4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：读 _pipeline_rev.txt 的 sha，报出 sha 分布')
