r"""补最后一块：无 overhangDetail 但有 overhangMil 的记录也必须判。

## 澄清（避免把好事写成坏事）

我原以为那 4 条深埋「从未被判定」。**核实后是错的**：
它们的 `_run.json.gates.errorList` 里**确实有** `antennaKeepout: 天线未悬出板边 overhang=-608mil`。
流水线**报了错**，只是闸门 L131 没去检查它们。

所以要区分两件事：
- (a) **流水线报了错，闸门没查** —— 那是闸门覆盖缺口（本轮已修）
- (b) **流水线没报错，闸门也没查** —— 那是真漏

核实结果：
| 产物 | overhangMil | errorList | 属于 |
|---|---|---|---|
| `15pl29e-024530` | -608 | **有** | (a) |
| `50pafnc-160458` | -783 | **有** | (a) |
| `55p9fk4-162709` | -1144 | **有** | (a) |
| `Mic_V3-171654` | -664 | **有** | (a) |
| **`Mic_V2-152721`** | **-3603** | **空** | **(b) 真漏** |

⇒ 剩 1 条真漏：`ESP32S3_Wireless_Mic_V2-20261126-152721`，
天线埋入 **91.52 mm** 且 `errorList` 为空。它没有 `overhangDetail`，
落在「未判定 1 条」里 —— 被静默跳过了。

## 修法

无 `overhangDetail` 的记录若满足 `overhangMil < -BAD_MIL` 且 errorList 无天线错误
⇒ 判红（`深埋却未报错`）。这条**不能**只看 detail 是否存在，
因为「没有 detail」不等于「没有 overhangMil」。
"""
import hashlib
import io

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 在 ⑤ 判据之前插入「无 detail 的深埋检查」
OLD = """// ⑤ 分母可见：不许用 PASS 掩盖大量未判定
const judged = withEdge.length + withoutEdge.length;
const unjudged = noDetail.length;"""
NEW = """// ⑤ 分母可见：不许用 PASS 掩盖大量未判定
//
// ★ 无 `overhangDetail` 的记录也**必须**查深埋。
//   「没有 detail」不等于「没有 overhangMil」—— 实测 ESP32S3_Wireless_Mic_V2
//   的记录里 overhangMil=-3603（天线埋入 91.52mm）且 errorList 为空，
//   而它没有 detail，于是旧实现在这里被静默跳过。
let noDetailBad = 0;
for (const r of noDetail) {
  const errText = r.errorList.join(' | ');
  if (r.overhangMil < -BAD_MIL && !/埋入|未悬出|embedded/i.test(errText)) {
    noDetailBad++;
    deepMissed++;
    badRows.push({ r, why: '深埋却未报错（无 overhangDetail）' });
  }
}
if (noDetailBad) {
  console.log('');
  console.log(`  ${C.red}无 overhangDetail 但深度埋入却未报错：${noDetailBad} 条${C.reset}`);
  for (const r of noDetail.filter((x) => x.overhangMil < -BAD_MIL).slice(0, 5)) {
    console.log(`    ${r.dir.slice(0, 44)}  overhang=${r.overhangMil} mil`
      + ` = ${(r.overhangMil / MM2MIL).toFixed(2)} mm`);
  }
}

// ★ ④ 要在补齐 noDetail 的判定**之后**再判，所以重新求值顺序很重要：
//   上面把 noDetailBad 也累加进 deepMissed，这里统一判。
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList',
  deepMissed === 0,
  deepMissed === 0
    ? `${deepTotal + noDetail.filter((r) => r.overhangMil < -BAD_MIL).length} 条深埋全部被报出`
    : `${deepMissed} 条深埋**没有被报成错误** —— 天线被板子盖住却显示正常`);

const judged = withEdge.length + withoutEdge.length;
const unjudged = noDetail.length;"""
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 删掉原来的 ④（现在移到 ⑤ 之前统一判）
OLD4 = """// ④ 深度埋入必须被报成错误
check('④ 深度埋入（< -ANT_BAD_MM = 8mm）的记录必须进 errorList',
  deepMissed === 0,
  deepMissed === 0
    ? `${deepTotal} 条深埋全部被报出`
    : `${deepMissed} / ${deepTotal} 条深埋**没有被报成错误** —— 天线被板子盖住却显示正常`);

"""
assert s.count(OLD4) == 1, '原④ 锚点 %d' % s.count(OLD4)
s = s.replace(OLD4, '')

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 无 detail 的深埋也纳入判定')
