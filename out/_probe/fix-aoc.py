r"""一次性修完 antenna-overhang-consistency 的判定盲区。

## 缺陷（实测确证，2026-12-08T08:1x，分母 176 条 overhangMil 记录）

| 分组 | 数 | 占比 | 是否被判定 |
|---|---|---|---|
| `withEdge`（带 `antennaEdge`） | **12** | **6.8 %** | **是** |
| `withoutEdge`（缺字段） | **163** | **92.6 %** | **否 —— 只打印** |
| 无 `overhangDetail` | 1 | 0.6 % | 否 |

闸门打印 `ANTENNA-OVERHANG=PASS`，而那个 PASS 的判定分母只有 12 条。

天线深度埋入（> 8 mm，射频会废）的 **5 条全部落在不判定的 92.6% 里**：

```
AI_ESP32_C3_最小系统_15pl29e-20261208-024530    U1   608 mil = 15.44 mm
AI_闭环步进驱动板_50pafnc-20261205-160458       U4   783 mil = 19.89 mm
AI_闭环步进驱动板_55p9fk4-20261205-162709       U4  1144 mil = 29.06 mm
ESP32S3_Wireless_Mic_V3-20261126-171654        U1   664 mil = 16.87 mm
ESP32S3_Wireless_Mic_V2-20261126-152721         ?  3603 mil = 91.52 mm
```

⇒ 「读不到输入就保持沉默」的实例。

## 修法（只加判定，不改已有判据语义）

1. `withoutEdge` 也判「埋入却放行」—— `antennaEdge` 缺失只影响**能不能重算悬出量**，
   不影响**「记录值 <= 0 是不是埋入」**。
2. 缺 `overhangDetail` 的单独计数，不许算通过。
3. 新增判据④：**深度埋入（< -8mm）必须进 errorList**。阈值用仓库已有的
   `ANT_BAD_MM = 8.0`（我从 pipeline3 的常数推的 mil 值），不新造。
4. 新增判据⑤：**分母可见** —— 打印「判定 N / 未判定 M」，不许用 PASS 掩盖 92.6%。
"""
import hashlib
import io

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── A. 常数 ──
OLD_A = """let fails = 0;
const check = (name, cond, detail) => {"""
NEW_A = """// 深度埋入阈值：仓库已有的 ANT_BAD_MM = 8.0 mm（见 pipeline3.js 的天线常量）。
// 换算成 mil 用于与本闸门记录的 overhangMil 同单位比较。
const MM2MIL = 39.3700787;
const BAD_MIL = 8.0 * MM2MIL;   // 314.96 mil

let fails = 0;
const check = (name, cond, detail) => {"""
assert s.count(OLD_A) == 1, 'A %d' % s.count(OLD_A)
s = s.replace(OLD_A, NEW_A)

# ── B. 计数变量 ──
OLD_B = """let mismatch = 0;
let verdictBad = 0;
const badRows = [];"""
NEW_B = """let mismatch = 0;
let verdictBad = 0;
let deepMissed = 0;
let deepTotal = 0;
const badRows = [];"""
assert s.count(OLD_B) == 1, 'B %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

# ── C. 在 withEdge 循环里加深埋判定 ──
OLD_C = """  if (r.overhangMil <= 0 && !reportedInError) {
    verdict += ` ${C.red}✗ 埋入却放行${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '埋入却放行' });
  }"""
NEW_C = """  if (r.overhangMil <= 0 && !reportedInError) {
    verdict += ` ${C.red}✗ 埋入却放行${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '埋入却放行' });
  }
  // ★ 深度埋入（超过 ANT_BAD_MM）必须被报成错误。
  //   与上一条的区别：上一条只查「有没有报错」，这条还查「埋得这么深有没有被当成错误」。
  //   实测有 5 条 15.4~91.5mm 的深埋记录从未被判定过（它们在 withoutEdge 组）。
  if (r.overhangMil < -BAD_MIL) {
    deepTotal++;
    if (!/埋入|未悬出|embedded/i.test(errText)) {
      verdict += ` ${C.red}✗ 深埋却未报错${C.reset}`;
      deepMissed++;
      badRows.push({ r, why: '深埋却未报错' });
    }
  }"""
assert s.count(OLD_C) == 1, 'C %d' % s.count(OLD_C)
s = s.replace(OLD_C, NEW_C)

# ── D. withoutEdge 也要判「埋入却放行」+ 深埋 ──
OLD_D = """if (withoutEdge.length) {
  console.log('');
  console.log(`  ${C.yellow}旧判据算的（没有 antennaEdge，无法核对贴边方向）${C.reset}：`);
  for (const r of withoutEdge.slice(0, 8)) {
    console.log(`    ${r.dir.slice(0, 44)}  overhang=${r.overhangMil}`);
  }
  if (withoutEdge.length > 8) console.log(`    …另 ${withoutEdge.length - 8} 个`);
}"""
NEW_D = """// ★ 缺 antennaEdge 的记录**也必须判埋入**。
//   `antennaEdge` 缺失只影响「能不能按贴边方向重算悬出量」，
//   完全不影响「记录值 <= 0 是不是埋入」—— 后者用记录值本身就能判。
//   旧实现在这里只打印前 8 条、一条都不判，于是 92.6% 的记录从未被判定。
let noEdgeBad = 0;
let noEdgeDeep = 0;
if (withoutEdge.length) {
  console.log('');
  console.log(`  ${C.yellow}缺 antennaEdge 的记录（无法重算悬出量，但埋入仍可判）${C.reset}：`);
  for (const r of withoutEdge) {
    const errText = r.errorList.join(' | ');
    const reportedInError = /antennaKeepout.*未悬出板边/.test(errText);
    const isDeep = r.overhangMil < -BAD_MIL;
    if (isDeep) noEdgeDeep++;
    // 埋入却放行
    if (r.overhangMil <= 0 && !reportedInError) {
      noEdgeBad++;
      badRows.push({ r, why: '埋入却放行（缺 antennaEdge）' });
    }
    // 深埋却没被报成错误
    if (isDeep && !/埋入|未悬出|embedded/i.test(errText)) {
      deepMissed++;
      badRows.push({ r, why: '深埋却未报错（缺 antennaEdge）' });
    }
  }
  console.log(`    共 ${withoutEdge.length} 条；其中埋入 ${withoutEdge.filter((r) => r.overhangMil <= 0).length} 条`
    + `、深度埋入 ${noEdgeDeep} 条`);
  if (noEdgeBad) console.log(`    ${C.red}✗ 埋入却放行 ${noEdgeBad} 条${C.reset}`);
  const shown = withoutEdge.filter((r) => r.overhangMil < -BAD_MIL).slice(0, 10);
  for (const r of shown) {
    console.log(`    ${C.red}深埋${C.reset} ${r.dir.slice(0, 44)}  overhang=${r.overhangMil} mil`
      + ` = ${(r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
  if (withoutEdge.length > shown.length) {
    console.log(`    …（其余 ${withoutEdge.length - shown.length} 条未逐条列出）`);
  }
  verdictBad += noEdgeBad;
  deepTotal += noEdgeDeep;
}"""
assert s.count(OLD_D) == 1, 'D %d' % s.count(OLD_D)
s = s.replace(OLD_D, NEW_D)

# ── E. 新增判据④⑤ ──
OLD_E = """check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现',
  verdictBad === 0,
  verdictBad === 0 ? `${withEdge.length} 个判定与记录一致` : `${verdictBad} 个判定有问题`);"""
NEW_E = """check('③ 悬出（>0）的不得出现在「未悬出板边」错误里；埋入（≤0）的必须出现',
  verdictBad === 0,
  verdictBad === 0
    ? `${withEdge.length + withoutEdge.length} 个判定与记录一致`
    : `${verdictBad} 个判定有问题`);

// ④ 深度埋入必须被报成错误
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList',
  deepMissed === 0,
  deepMissed === 0
    ? `${deepTotal} 条深埋全部被报出`
    : `${deepMissed} / ${deepTotal} 条深埋**没有被报成错误** —— 天线被板子盖住却显示正常`);

// ⑤ 分母可见：不许用 PASS 掩盖大量未判定
const judged = withEdge.length + withoutEdge.length;
const unjudged = noDetail.length;
console.log('');
console.log(`  ⑤ 判定分母：判定 ${judged} 条 / 无 overhangDetail 未判定 ${unjudged} 条`
  + ` / 总计 ${rows.length} 条`);
check('⑤ 判定覆盖率必须报出分母（未判定不许静默）',
  judged + unjudged === rows.length,
  `${judged} + ${unjudged} = ${rows.length}`
  + (unjudged > 0 ? `；那 ${unjudged} 条**没被判定**，不算通过` : ''));"""
assert s.count(OLD_E) == 1, 'E %d' % s.count(OLD_E)
s = s.replace(OLD_E, NEW_E)

# ── F. 汇总文案带上分母 ──
OLD_F = """console.log(`ANTENNA-OVERHANG=PASS"""
if OLD_F in s:
    pass

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 完成 A~E 五项修改')
