"""修 zero-sample-behaviour 的对照条件：要求「无产物目录」，不是「out/ 全空」。

## 实测

`git ls-files 'out/*'` 显示 `out/` 下有大量**被跟踪**的文件，但全部在
`out/_probe/`（量具与文档）加两个根文件（`_build-ledger.md`、`交付说明.html`）。
**没有任何产物目录**（形如 `out/<设计名>-<时间戳>/`）。

所以 `git archive` 出来的仓库，`out/` 里恰好有 `_probe/` + 2 个文件 ——
这就是「全新克隆」的真实形态。我原来要求「out/ 完全空」，那条件永远不成立。

## 正确的对照条件

`out/` 下**产物目录数 == 0**，其中「产物目录」= 不以 `_` 开头、不是 `latest`。
这与仓库里所有闸门的扫描口径一致（它们都用这个过滤）。

另外把这个数打印出来，作为「分母确实是 0」的证据 ——
否则「零样本」只是我嘴上说的。
"""
import io

P = 'test/zero-sample-behaviour.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const outDirs = readdirSync(join(tmp, 'out'));
  if (outDirs.length !== 0) {
    envFail(`临时 out/ 不是空的（有 ${outDirs.length} 项）—— 对照条件被破坏`);
  }"""

NEW = """  // 对照条件：没有**产物目录**。
  //
  // `git archive` 出来的 out/ 里有被跟踪的 `out/_probe/`（量具与文档）
  // 和 2 个根文件，但**没有任何形如 `<设计名>-<时间戳>/` 的产物目录** ——
  // 这正是「全新克隆」的真实形态。要求 out/ 完全空是错的条件，永远不成立。
  // 过滤口径与仓库里所有扫产物的闸门一致：不以 `_` 开头、不是 latest。
  const outEntries = readdirSync(join(tmp, 'out'));
  const artifactDirs = outEntries.filter((d) => {
    if (d.startsWith('_') || d === 'latest') return false;
    try {
      return statSync(join(tmp, 'out', d)).isDirectory();
    } catch { return false; }
  });
  if (artifactDirs.length !== 0) {
    envFail(`临时 out/ 里有 ${artifactDirs.length} 个产物目录（应为 0）—— 对照条件被破坏`);
  }"""

assert s.count(OLD) == 1, '对照条件锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 打印时的读数改成 artifactDirs
OLD2 = """  console.log(`  git archive 导出已跟踪文件，out/ 为空（${outDirs.length} 项）`);"""
NEW2 = """  console.log(`  git archive 导出已跟踪文件；out/ 里产物目录 **0 个**`
    + `（其余 ${outEntries.length} 项是 _probe 量具与文档，它们被跟踪）`);"""
assert s.count(OLD2) == 1, '打印锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# 需要 statSync
OLD3 = "import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';"
NEW3 = "import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';"
if s.count(OLD3) == 1:
    s = s.replace(OLD3, NEW3)
    print('  已换 readFileSync → statSync')

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修对照条件（无产物目录 ≠ out/ 全空）')
