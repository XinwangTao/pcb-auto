r"""修 antenna-overhang-consistency 的判定盲区。

## 缺陷（实测确证）

`test/antenna-overhang-consistency.mjs`：

```js
L131  for (const r of withEdge.sort(...)) {   // ← 只遍历带 antennaEdge 的
        ...
L148    if (r.overhangMil <= 0 && !reportedInError) {   // 「埋入却放行」
          verdictBad++;
        }
      }
L160  if (withoutEdge.length) {                // ← 缺 antennaEdge 的只打印前 8 条
        console.log('旧判据算的（没有 antennaEdge，无法核对贴边方向）');
      }
```

实测（2026-12-08T08:1x，分母 176 条 `overhangMil` 记录）：

| 分组 | 数 | 占比 | 是否被判定 |
|---|---|---|---|
| `withEdge`（带 `antennaEdge`） | **12** | **6.8 %** | **是** |
| `withoutEdge`（缺字段） | **163** | **92.6 %** | **否 —— 只打印** |
| 无 `overhangDetail` | 1 | 0.6 % | 否 |

**天线深度埋入（> 8 mm，射频会废）的 5 条，全部落在不判定的 92.6% 里：**

```
AI_ESP32_C3_最小系统_15pl29e-20261208-024530    U1  埋入  608 mil = 15.44 mm
AI_闭环步进驱动板_50pafnc-20261205-160458       U4  埋入  783 mil = 19.89 mm
AI_闭环步进驱动板_55p9fk4-20261205-162709       U4  埋入 1144 mil = 29.06 mm
ESP32S3_Wireless_Mic_V3-20261126-171654        U1  埋入  664 mil = 16.87 mm
ESP32S3_Wireless_Mic_V2-20261126-152721         ?  埋入 3603 mil = 91.52 mm
```

⇒ 这是「读不到输入就保持沉默」的实例：
**天线被板子盖住 91.5 mm 的产物，因为缺一个字段，从未被判定过。**

而闸门打印的是 `ANTENNA-OVERHANG=PASS` —— PASS 的分母里根本没有它们。

## 修法（只加判定，不改已有判据的语义）

1. **`withoutEdge` 也必须被判定「埋入」**：
   `antennaEdge` 缺失只影响「能不能按贴边方向重算悬出量」，
   **不影响「overhangMil <= 0 是不是埋入」** —— 后者直接用记录值就能判。
   所以把「埋入却放行」这条判据扩展到**全部**有 `overhangMil` 的记录。

2. **缺 `overhangDetail` 的也要单独报**：
   连 `overhangMil` 都没有的记录不能算通过，要计入「无法判定」并**单独列数**。

3. **新增判据④：深度埋入必须进 errorList**。
   §9.x 的阈值：`ANT_FLUSH_MM=3.0`（贴边）、`ANT_BAD_MM=8.0`（埋入警戒）。
   深度埋入（`overhangMil < -8mm`）却不在错误列表里 ⇒ 红。
   这条直接盯住上面那 5 条。

4. **判据⑤：分母可见**。打印「判定 N 条 / 未判定 M 条」，
   不许再用「PASS」掩盖 92.6% 没被判定的事实。

## 边界（必须写进输出）

- 这条闸门**不判断“埋 15mm 是不是设计意图”**（有些设计用板载天线，不需要悬出）。
  它判断的是「**埋入却没有被报成错误**」—— 要么数据错，要么判据漏。
- 判据④ 的 8 mm 阈值来自 `ANT_BAD_MM`，是仓库已有常数，不是我新定的。
"""
import io
import hashlib

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── 1. 扩展「埋入却放行」到全部记录 ──
OLD1 = """  // ③④ 判据有没有生效
  if (r.overhangMil > 0 && reportedInError) {
    verdict += ` ${C.red}✗ 悬出了却报错${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '悬出却报错' });
  }
  if (r.overhangMil <= 0 && !reportedInError) {
    verdict += ` ${C.red}✗ 埋入却放行${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '埋入却放行' });
  }"""

NEW1 = """  // ③④ 判据有没有生效
  if (r.overhangMil > 0 && reportedInError) {
    verdict += ` ${C.red}✗ 悬出了却报错${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '悬出却报错' });
  }
  if (r.overhangMil <= 0 && !reportedInError) {
    verdict += ` ${C.red}✗ 埋入却放行${C.reset}`;
    verdictBad++;
    badRows.push({ r, why: '埋入却放行' });
  }
  // ★ 深度埋入（超过 ANT_BAD_MM）必须进错误列表。
  //   实测：5 条深埋 15.4~91.5mm 的记录全在 withoutEdge 组，从未被判定过。
  //   这条与 ③ 的区别：③ 只查「没报错」，④ 还查「报得够不够重」
  //   —— 深埋不是「未悬出」那么轻，它是天线被板子盖住。
  if (r.overhangMil < -BAD_MIL && !/埋入|未悬出|embedded/i.test(errText)) {
    verdict += ` ${C.red}✗ 深埋却未报错${C.reset}`;
    deepMissed++;
    badRows.push({ r, why: '深埋却未报错' });
  }"""

assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ── 2. 声明 deepMissed ──
OLD2 = """let mismatch = 0;
let verdictBad = 0;
const badRows = [];"""
NEW2 = """let mismatch = 0;
let verdictBad = 0;
let deepMissed = 0;
let deepTotal = 0;
const badRows = [];"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 已加「深埋却未报错」判定')
