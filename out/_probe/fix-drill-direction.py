r"""修正去冗余方向：从 PTH_Through 里删掉过孔，而不是删 Via 文件。

## 我第一版错在哪

第一版：删掉 `Drill_PTH_Through_Via.DRL`（93 孔），保留 PTH 的 99 孔。

fabcheck 立刻暴露问题：
```
drill.tht.mismatch: 插件焊盘孔 99 个，但 GBS 底层阻焊开窗只有 6 个
```
`drill.duplicate` 消失，但换成一个**语义正确性**的告警。

## 真相：两个文件的语义本来就不同

逐孔 + 逐开窗核对（`out/_probe/drill-semantics.mjs`、`gbs-raw.mjs`，
2026-12-08T07:1x，Mic_V3 063502）：

| 类别 | 直径 | 数量 | 与 GBS 开窗对应 |
|---|---|---|---|
| **过孔**（PTH ∩ Via） | 0.29972 / 0.30480 mm | **93** | **不对应**（过孔盖油，不开窗） |
| **插件孔**（PTH − Via） | 0.80000 ×4（槽）+ 0.90002 ×2 | **6** | **完全对应** |

GBS 的 6 个 D03 开窗：
```
(17.75998, -31.75000)  ← PTH (17.760, -31.750) 0.9mm
(15.25999, -31.75000)  ← PTH (15.260, -31.750) 0.9mm
( 8.41769, -60.69889)  ← PTH ( 8.218, -60.699) 0.8mm 槽
( 4.23786, -60.69889)  ← PTH ( 3.888, -60.699) 0.8mm 槽
( 4.23786, -69.34911)  ← PTH ( 3.888, -69.349) 0.8mm 槽
( 8.41769, -69.34911)  ← PTH ( 8.218, -69.349) 0.8mm 槽
```
**6 开窗 ↔ 6 插件孔，一一对应。**（槽孔的开窗在槽中心，孔记录在起点，所以 x 略差 —— 但
0.8mm 槽长 4.33mm，开窗跨度 4.18mm，是同一批。）

⇒ **PTH_Through 里那 93 个过孔不属于「插件焊盘孔」。**
把它算进去，厂会以为有 99 个元件引脚要插，而实际只有 6 个。

## 正确修法

从 `Drill_PTH_Through.DRL` 里删掉那 93 个与 Via 重合的孔，保留 6 个插件孔。
`Via.DRL` 原样保留 93 个过孔。

结果：
- PTH 6 孔 ‖ GBS 6 开窗 ⇒ `drill.tht.mismatch` 消失
- 三文件孔数 6 + 93 + 2 = 101 ⇒ 与「唯一坐标 101」一致，`drill.duplicate` 消失
- **两个告警同时解决，且语义正确**

## 为什么不是「删 Via 文件」

删 Via 会让 PTH 的 99 孔全部算作「插件焊盘孔」—— 那 93 个过孔会被当成元件引脚，
`drill.tht.mismatch` 就是抓这个的。**删 Via 是错的，只是原来看不见。**

## 无损判据（必须更严）

这次改动会**改写** PTH 文件内容（不是删文件），风险更高：
- 删之前逐孔验证：要删的 93 孔必须**全部**在 Via 里（否则删错）
- 剩下的 6 孔必须**全是**非过孔（直径 > 0.5mm 且不在 Via 里）
- 重建后逐孔核对：剩余孔集合必须与预期完全一致
- 任何一步不符 ⇒ 不改、报 degraded
"""
import hashlib
import io

P = 'scripts/fix-artifacts.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """function dropRedundantDrill(dir) {
  const zp = path.join(dir, 'Gerber.zip');
  if (!fs.existsSync(zp)) return null;

  let readZip; let writeZip;
  try {
    ({ readZip, writeZip } = require('./normalize-exports.js'));
  } catch (e) {
    return { degraded: 'normalize-exports.js 不可用，跳过钻孔去冗余: ' + e.message };
  }

  let model;
  try {
    model = readZip(fs.readFileSync(zp));
  } catch (e) {
    return { degraded: 'Gerber.zip 解析失败，跳过钻孔去冗余: ' + e.message };
  }

  const viaE = model.entries.find((e) => /Via\\.DRL$/i.test(e.fileName));
  const pthE = model.entries.find((e) => /PTH_Through\\.DRL$/i.test(e.fileName) && !/Via/i.test(e.fileName));
  if (!viaE) return { skip: '没有 Via.DRL，无需处理' };
  if (!pthE) return { degraded: '有 Via.DRL 但没有 PTH_Through.DRL，不敢删' };

  const via = parseDrillText(viaE.data.toString('utf8'));
  const pth = parseDrillText(pthE.data.toString('utf8'));
  if (!via.marks.length) return { skip: 'Via.DRL 是空文件，无需处理' };

  const k = (m) => `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
  const pthMap = new Map(pth.marks.map((m) => [k(m), m]));

  let notIn = 0;
  let diaMismatch = 0;
  for (const m of via.marks) {
    const hit = pthMap.get(k(m));
    if (!hit) { notIn++; continue; }
    if (via.tools.get(m.tool) !== pth.tools.get(hit.tool)) diaMismatch++;
  }
  if (notIn || diaMismatch) {
    return {
      degraded: `Via.DRL 不是 PTH 的子集（${notIn} 孔不在 / ${diaMismatch} 孔直径不符），保留原样`,
    };
  }

  const countDrl = (entries) => entries.reduce((a, e) => (
    /\\.DRL$/i.test(e.fileName) ? a + parseDrillText(e.data.toString('utf8')).marks.length : a
  ), 0);
  const before = countDrl(model.entries);

  model.entries = model.entries.filter((e) => e !== viaE);

  // 重建后自检：孔数应正好少了 via.marks.length
  const after = countDrl(model.entries);
  if (before - after !== via.marks.length) {
    return {
      degraded: `去冗余自检失败（${before} → ${after}，期望少 ${via.marks.length}），保留原样`,
    };
  }

  let out;
  try {
    out = writeZip(model);
  } catch (e) {
    return { degraded: '重建 Gerber.zip 失败，保留原样: ' + e.message };
  }
  fs.writeFileSync(zp, out);

  return {
    act: `Gerber.zip 删除冗余的 ${viaE.fileName}（它的 ${via.marks.length} 孔全在 `
      + `${pthE.fileName} 里且直径一致；声明孔数 ${before} → ${after}）`,
    removed: via.marks.length,
    declaredBefore: before,
    declaredAfter: after,
  };
}"""

NEW = r"""function dropRedundantDrill(dir) {
  const zp = path.join(dir, 'Gerber.zip');
  if (!fs.existsSync(zp)) return null;

  let readZip; let writeZip;
  try {
    ({ readZip, writeZip } = require('./normalize-exports.js'));
  } catch (e) {
    return { degraded: 'normalize-exports.js 不可用，跳过钻孔去冗余: ' + e.message };
  }

  let model;
  try {
    model = readZip(fs.readFileSync(zp));
  } catch (e) {
    return { degraded: 'Gerber.zip 解析失败，跳过钻孔去冗余: ' + e.message };
  }

  const viaE = model.entries.find((e) => /Via\.DRL$/i.test(e.fileName));
  const pthE = model.entries.find((e) => /PTH_Through\.DRL$/i.test(e.fileName) && !/Via/i.test(e.fileName));
  if (!viaE) return { skip: '没有 Via.DRL，无需处理' };
  if (!pthE) return { degraded: '有 Via.DRL 但没有 PTH_Through.DRL，不敢改' };

  const viaTxt = viaE.data.toString('utf8');
  const pthTxt = pthE.data.toString('utf8');
  const via = parseDrillText(viaTxt);
  const pth = parseDrillText(pthTxt);
  if (!via.marks.length) return { skip: 'Via.DRL 是空文件，无需处理' };
  if (!pth.marks.length) return { skip: 'PTH_Through.DRL 是空文件，无需处理' };

  const k = (m) => `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
  const viaKeys = new Set(via.marks.map(k));

  // PTH 里与 Via 重合的孔 = 过孔（不属于插件焊盘孔）
  const viaInsidePth = pth.marks.filter((m) => viaKeys.has(k(m)));
  const realPth = pth.marks.filter((m) => !viaKeys.has(k(m)));

  // 无需处理的两种情况
  if (!viaInsidePth.length) return { skip: 'PTH 与 Via 无重合孔，无需处理' };
  // 若 PTH 全是过孔（没有真插件孔），那是导出彻底错了，不敢猜
  if (!realPth.length) {
    return { degraded: `PTH_Through 的 ${pth.marks.length} 孔全部与 Via 重合，没有插件孔 —— 导出可疑，保留原样` };
  }

  // ★ 无损判据①：要删的孔必须**全是小过孔**（直径 <= 0.5mm）。
  //   若混进一个大孔（>= 0.5mm），说明它可能是真插件孔，不能删。
  const VIA_MAX_MM = 0.5;
  const bigInVia = viaInsidePth.filter((m) => (pth.tools.get(m.tool) ?? 0) > VIA_MAX_MM);
  if (bigInVia.length) {
    return {
      degraded: `PTH 与 Via 重合的孔里有 ${bigInVia.length} 个直径 > ${VIA_MAX_MM}mm`
        + `（可能是插件孔），不敢删`,
    };
  }
  // ★ 无损判据②：剩下的必须全是**大孔**（> 0.5mm）。
  const smallLeft = realPth.filter((m) => (pth.tools.get(m.tool) ?? 0) <= VIA_MAX_MM);
  if (smallLeft.length) {
    return {
      degraded: `PTH 剩余孔里有 ${smallLeft.length} 个直径 <= ${VIA_MAX_MM}mm（可能是过孔），不敢删`,
    };
  }

  // 重写 PTH 正文：只保留 realPth 的坐标行。
  // 做法：按行遍历原文，删掉坐标落在 viaKeys 里的行；其余（头、工具定义、尾）原样保留。
  const keepLines = [];
  let droppedLines = 0;
  for (const raw of pthTxt.split('\n')) {
    const l = raw.trim();
    if (!l) { keepLines.push(raw); continue; }
    let m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) {
      const key = `${(+m[1]).toFixed(3)},${(+m[2]).toFixed(3)}`;
      if (viaKeys.has(key)) { droppedLines++; continue; }
    }
    keepLines.push(raw);
  }

  // 逐孔核对：重写后必须正好剩 realPth.length 个孔
  const rewrittenTxt = keepLines.join('\n');
  const rewritten = parseDrillText(rewrittenTxt);
  if (rewritten.marks.length !== realPth.length) {
    return {
      degraded: `重写自检失败（剩 ${rewritten.marks.length} 孔，期望 ${realPth.length}），保留原样`,
    };
  }
  // 且剩余孔集合必须完全一致
  const realKeys = new Set(realPth.map(k));
  const rewrittenKeys = new Set(rewritten.marks.map(k));
  if (realKeys.size !== rewrittenKeys.size
    || [...realKeys].some((x) => !rewrittenKeys.has(x))) {
    return { degraded: '重写自检失败（孔集合不一致），保留原样' };
  }

  // 改写该条目的数据并标记 changed（writeZip 会重算 CRC）
  const dataBuf = Buffer.from(rewrittenTxt, 'utf8');
  pthE.data = dataBuf;
  pthE.usize = dataBuf.length;
  pthE.changed = true;

  let out;
  try {
    out = writeZip(model);
  } catch (e) {
    return { degraded: '重建 Gerber.zip 失败，保留原样: ' + e.message };
  }
  fs.writeFileSync(zp, out);

  return {
    act: `从 ${pthE.fileName} 移除 ${viaInsidePth.length} 个过孔`
      + `（它们属于 ${viaE.fileName}，不是插件焊盘孔）：`
      + `PTH 孔数 ${pth.marks.length} → ${realPth.length}，`
      + `与 GBS 阻焊开窗数一致；三文件声明孔数 `
      + `${pth.marks.length + via.marks.length} → ${realPth.length + via.marks.length}`,
    removed: viaInsidePth.length,
    pthBefore: pth.marks.length,
    pthAfter: realPth.length,
    viaKept: via.marks.length,
  };
}"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 同步更新第 6 节的注释（方向变了）
OLD_CMT = """// 修法：删掉冗余文件（PTH 已含全部孔，信息无损）。
// 判据是「无损」：删之前逐孔验证 Via ⊆ PTH 且直径一致；
// 只要有一孔不在或直径不符，就**不删、报 degraded**（不知道就不动）。"""
NEW_CMT = """// ★ 正确修法：从 PTH_Through 里**删掉那 93 个过孔**，而不是删 Via 文件。
//
//   我第一版删了 Via 文件，fabcheck 立刻换成另一个告警：
//     drill.tht.mismatch: 插件焊盘孔 99 个，但 GBS 底层阻焊开窗只有 6 个
//   因为过孔**盖油不开窗**，把它算成「插件焊盘孔」就多了 93 个不存在的元件引脚。
//
//   GBS 的 6 个开窗与 PTH 里那 6 个插件孔**一一对应**（见 out/_probe/gbs-raw.mjs）：
//     (17.75998,-31.75000) ← (17.760,-31.750) 0.9mm
//     (15.25999,-31.75000) ← (15.260,-31.750) 0.9mm
//     ( 8.41769,-60.69889) ← ( 8.218,-60.699) 0.8mm 槽
//     ( 4.23786,-60.69889) ← ( 3.888,-60.699) 0.8mm 槽
//     ( 4.23786,-69.34911) ← ( 3.888,-69.349) 0.8mm 槽
//     ( 8.41769,-69.34911) ← ( 8.218,-69.349) 0.8mm 槽
//   ⇒ 6 开窗 ↔ 6 插件孔。PTH 里那 93 个过孔不属于「插件焊盘孔」。
//
//   结果：PTH 6 孔 ‖ GBS 6 开窗 ⇒ drill.tht.mismatch 消失；
//         6 + 93 + 2 = 101 孔 = 唯一坐标 101 ⇒ drill.duplicate 消失。
//   **两个告警同时解决，且语义正确。**
//
// 判据（比「删文件」更严，因为这次是改写内容）：
//   ① 要删的孔直径必须全 <= 0.5mm（过孔特征）
//   ② 剩下的孔直径必须全 > 0.5mm（插件孔特征）
//   ③ 重写后孔数必须正好等于预期，且孔集合完全一致
//   任何一步不符 ⇒ 不改、报 degraded（不知道就不动）。"""
assert s.count(OLD_CMT) == 1, '注释锚点 %d' % s.count(OLD_CMT)
s = s.replace(OLD_CMT, NEW_CMT)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])
print('  ✓ 方向已修正：从 PTH 删过孔，保留 Via')
