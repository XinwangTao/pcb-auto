r"""判据③ 也要按历史/新语料分界（与④ 同一口径）。

## 为什么

反向证明的注入④ 暴露了它：
产物 mtime 早于 `pipeline3.js`（历史旧账），`errorList` 为空、overhang=-1000（深埋）。
判据④ 正确地「报告不判红」，但判据③ **仍然判红**：

```
FAIL ③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现  — 1 个判定有问题
```

⇒ 两条判据用了**两套口径**：④ 分历史/新语料，③ 不分。
同一份数据在一条判据下是「报告」、在另一条下是「红」—— 自相矛盾。

## 修法

判据③ 也只看新语料。历史旧账单独报出（沿用 ④ 已建的分界）。

**注意**：③ 与 ④ 的语义不同，不能合并：
- ③ 查「埋入有没有被报成'未悬出'」（严重度较低，可能是文档错误）
- ④ 查「深埋（>8mm）有没有被报错」（严重度高，天线被盖住）

两者共用**同一套历史分界**，但各自独立判红。

## 教训

「同一份数据在一条判据下是报告、在另一条下是红」是**口径分裂**。
反向证明的注入④ 本来只想验 ④，却顺带抓出了 ③ —— 这是它的价值。
"""
import hashlib
import io

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现',
  verdictBad === 0,
  verdictBad === 0
    ? `${withEdge.length + withoutEdge.length} 个判定与记录一致`
    : `${verdictBad} 个判定有问题`);"""

NEW = """// ③ 与 ④ 必须共用同一套历史/新语料分界，否则同一份数据在一条判据下是「报告」、
//    在另一条下是「红」—— 那是口径分裂，读的人无法判断哪个才是真结论。
const verboseBadRows = badRows.filter((b) => b.why === '埋入却放行' || b.why === '埋入却放行（缺 antennaEdge）'
  || b.why === '悬出却报错');
const verboseBadNew = verboseBadRows.filter((b) => FIX_MTIME_MS === null || b.r.dirMtimeMs >= FIX_MTIME_MS);
const verboseBadOld = verboseBadRows.filter((b) => FIX_MTIME_MS !== null && b.r.dirMtimeMs < FIX_MTIME_MS);

if (verboseBadOld.length) {
  console.log('');
  console.log(`  ${C.yellow}⚠${C.reset}   历史旧账（判据③）：${verboseBadOld.length} 条埋入/悬出判定与错误列表不一致`
    + ` —— **报告，不判红**`);
  for (const b of verboseBadOld) {
    console.log(`      ${b.r.dir.slice(0, 46)}  overhang=${b.r.overhangMil} mil  ${b.why}`);
  }
}

check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现（只看新语料）',
  verboseBadNew.length === 0,
  verboseBadNew.length === 0
    ? `${withEdge.length + withoutEdge.length} 个判定中，新语料全部一致`
      + (verboseBadOld.length ? `；历史旧账 ${verboseBadOld.length} 条已报告` : '')
    : `${verboseBadNew.length} 条**新语料**判定有问题`);"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 判据③ 已与④ 共用历史分界')
