"""修 polygon-vertex-parse 判据③：用 pipeline3.js 的 sha 判「是不是改后产物」。

## 我犯的错（第 24 轮同一个错，这是第二次）

我用 `generatedAt > POLY_FIX_AT` 判断「改后产物」。

但 `052835` 这个产物：**05:28:34 启动**（当时 pipeline3.js 还是旧代码），
**05:43:34 完成**，`generatedAt ≈ 21:43Z` 晚于 `POLY_FIX_AT = 21:40Z`
⇒ 被判成「改后产物」，于是它的旧指纹被当成新违规报红。

**时间戳回答的是「什么时候完成」，不是「用哪份代码构建」。**

（第 24 轮踩过同一形状：`ownerCheck` 读的是产物遥测，看不见设计文件的编辑。
这次是「generatedAt 读的是完成时刻，看不见启动时的代码版本」。）

## 正解：用构建记录里的 pipeline3.js sha

build 会记 `pipeline3.js sha=... mtime=...`。把当前文件的 sha256_12
与产物记录的 sha 对比：相同 = 确实是改后产物。

产物没记 sha 时（老产物），一律当「改前」处理 —— **不知道就当作旧账**，
宁可少报也不把旧账算成新违规。
"""
import io

P = 'test/polygon-vertex-parse.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 引入 crypto，记录当前 sha
OLD0 = "import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';"
NEW0 = ("import { createHash } from 'node:crypto';\n"
        "import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';")
assert s.count(OLD0) == 1
s = s.replace(OLD0, NEW0)

# ② 算当前 pipeline3 的 sha256_12
OLD1 = """const src = readFileSync(PIPE, 'utf8');
const codeLines = src.split('\\n').filter((ln) => !ln.trim().startsWith('//'));
const code = codeLines.join('\\n');"""
NEW1 = """const src = readFileSync(PIPE, 'utf8');
const codeLines = src.split('\\n').filter((ln) => !ln.trim().startsWith('//'));
const code = codeLines.join('\\n');

// 当前 pipeline3.js 的 sha256_12 —— 用它判断产物是不是「改后」构建的。
//
// ★ 不能用 generatedAt 判断。实测 052835：05:28 启动（旧代码）、05:43 完成，
//   generatedAt 晚于 POLY_FIX_AT，于是旧指纹被当成新违规报红。
//   时间戳回答的是「什么时候完成」，不是「用哪份代码构建」。
const CUR_SHA = createHash('sha256').update(src).digest('hex').slice(0, 12);"""
assert s.count(OLD1) == 1
s = s.replace(OLD1, NEW1)

# ③ 判据③ 改用 sha 匹配
OLD2 = """  const isPost = genAt ? Date.parse(genAt) > Date.parse(POLY_FIX_AT) : false;"""
NEW2 = """  // 产物记录的 pipeline3 sha（build 会记 `pipeline3.js sha=...`）
  let artSha = null;
  try {
    const ltxt = readFileSync(lp, 'utf8');
    const m = ltxt.match(/pipeline3\\.js[^0-9a-f]{0,20}([0-9a-f]{12})/i);
    if (m) artSha = m[1].toLowerCase();
  } catch { /* 读不到 */ }

  // 「改后产物」= 记录的 sha 与当前文件一致。
  // 没记 sha 的老产物一律当改前（不知道就当旧账，宁可少报也不误报）。
  const isPost = artSha ? artSha === CUR_SHA : false;"""
assert s.count(OLD2) == 1
s = s.replace(OLD2, NEW2)

# ④ 报告里写出判据口径
OLD3 = """console.log(`    POLYGON 改动前：${stat.polyPre} 条，${stat.polyPreFp} 满足指纹`);
console.log(`    POLYGON 改动后：${stat.polyPost} 条，${stat.polyPostFp} 满足指纹`);"""
NEW3 = """console.log(`    POLYGON 改动前：${stat.polyPre} 条，${stat.polyPreFp} 满足指纹`);
console.log(`    POLYGON 改动后：${stat.polyPost} 条，${stat.polyPostFp} 满足指纹`);
console.log(`    （「改后」口径 = 产物记录的 pipeline3 sha == 当前 ${CUR_SHA}；`
  + `没记 sha 的老产物算改前）`);"""
assert s.count(OLD3) == 1
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：判据③ 用 pipeline3 sha 判改后产物，不再用 generatedAt')
print(f'  当前 CUR_SHA 会在运行时计算')
