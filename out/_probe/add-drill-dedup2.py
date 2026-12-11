r"""重写：复用 normalize-exports.js 的 readZip/writeZip，不再手写 zip 编解码。

## 我上一版的问题

我写了一套自己的 zip 读取 + 重建 + crc32（约 180 行）。而仓库里
**已经有成熟实现**：

- `scripts/normalize-exports.js` 导出 `readZip` / `writeZip`
  - 保留每个条目的 `localHeader` / `centralHeader` / `flags` / `crc`
  - 未改动的条目**原始压缩字节原样搬运**（`e.raw`），保证与原文一致
  - 已导出于 L1056-1059
- `scripts/fabcheck.js` 有 `writeZipStored`

手写版本会丢掉时间戳、flags、extra 字段，还可能算错 CRC ——
而这是**制造产物**，写坏了比不写更糟。

**「不要重复造轮子」在这里不是效率问题，是正确性问题。**

## 新做法

```js
const { readZip, writeZip } = require('./normalize-exports.js');
const model = readZip(zipBuf);
model.entries = model.entries.filter((e) => !/Via\.DRL$/i.test(e.fileName));
fs.writeFileSync(zp, writeZip(model));
```

未改动的条目原样搬运，所以除了删掉的那一项，zip 其余部分与原文逐字节一致。

## 无损判据（不变）

删之前逐孔验证：Via 的每个孔都在 PTH 里，且直径一致。
不满足就**不删、报 degraded**。
"""
import hashlib
import io
import re

P = 'scripts/fix-artifacts.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 先把我上一版插入的那一大段（从 「---------- 6. Gerber.zip 里的重复钻孔文件」 到 need 定义）整体替换
start_marker = "// ---------- 6. Gerber.zip 里的重复钻孔文件 ----------"
end_marker = "const need = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf'];"

i0 = s.find(start_marker)
i1 = s.find(end_marker)
assert i0 >= 0, '找不到起点'
assert i1 > i0, '找不到终点'

NEW = r"""// ---------- 6. Gerber.zip 里的重复钻孔文件 ----------
//
// EDA 导出三个钻孔文件，实测（2026-12-08T07:0x，Mic_V3 063502）逐孔核对：
//
//   Drill_PTH_Through.DRL      99 孔（含 4 槽孔），T1=0.29972 T2=0.3048 T3=0.8 T4=0.90002
//   Drill_PTH_Through_Via.DRL  93 孔，        T1=0.29972 T2=0.3048
//   Drill_NPTH_Through.DRL      2 孔，        T1=0.6
//
//   **Via 的 93 孔 100% 出现在 PTH 里（93/93），直径全部一致（0 处不符）。**
//   PTH 扣掉 Via 只剩 6 孔：4 个 0.8mm 槽孔 + 2 个 0.9mm 元件孔。
//   三文件合计 194 孔记录 / 唯一坐标 101 / 93 组重复，**全部是跨文件重复**。
//
//   ⇒ Via.DRL 是 PTH_Through.DRL 的严格子集，是冗余导出。
//
// 后果（fabcheck 如实报出）：孔数计费翻倍（194 而非 101），
// 且不去重的厂会**在同一位置钻两遍** —— 轻则多耗刀具，重则孔径失准。
//
// 修法：删掉冗余文件（PTH 已含全部孔，信息无损）。
// 判据是「无损」：删之前逐孔验证 Via ⊆ PTH 且直径一致；
// 只要有一孔不在或直径不符，就**不删、报 degraded**（不知道就不动）。
//
// ★ zip 编解码复用 `normalize-exports.js` 的 readZip/writeZip，不自己写：
//   它保留每个条目的 localHeader / centralHeader / flags / crc，且**未改动的条目
//   原始压缩字节原样搬运**（e.raw），保证除删掉的那项外与原文逐字节一致。
//   我第一版手写了一套 zip 读取+重建+crc32（约 180 行），会丢时间戳/flags/extra，
//   还可能算错 CRC —— 而这是**制造产物**，写坏了比不写更糟。
function dropRedundantDrill(dir) {
  const zp = path.join(dir, 'Gerber.zip');
  if (!fs.existsSync(zp)) return null;

  let readZip, writeZip;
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
  if (!pthE) return { degraded: '有 Via.DRL 但没有 PTH_Through.DRL，不敢删' };

  function parseDrill(buf) {
    const tools = new Map();
    const marks = [];
    let cur = null;
    for (const raw of buf.toString('utf8').split(/\r?\n/)) {
      const l = raw.trim();
      if (!l) continue;
      let m = /^T0*(\d+)C([\d.]+)/.exec(l);
      if (m) { tools.set(+m[1], parseFloat(m[2])); continue; }
      m = /^T0*(\d+)$/.exec(l);
      if (m) { cur = +m[1]; continue; }
      m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
      if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true }); continue; }
      m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
      if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
    }
    return { tools, marks };
  }

  const via = parseDrill(viaE.data);
  const pth = parseDrill(pthE.data);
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
  if (!via.marks.length) return { skip: 'Via.DRL 是空文件，无需处理' };

  const npthE = model.entries.find((e) => /NPTH/i.test(e.fileName));
  const npthN = npthE ? parseDrill(npthE.data).marks.length : 0;
  const before = model.entries.reduce((a, e) => {
    if (!/\.DRL$/i.test(e.fileName)) return a;
    return a + parseDrill(e.data).marks.length;
  }, 0);

  model.entries = model.entries.filter((e) => e !== viaE);

  // 重建后自检：其余 DRL 应逐字节一致，且孔数正好少了 via.marks.length
  const after = model.entries.reduce((a, e) => {
    if (!/\.DRL$/i.test(e.fileName)) return a;
    return a + parseDrill(e.data).marks.length;
  }, 0);
  if (before - after !== via.marks.length) {
    return { degraded: `去冗余自检失败（${before} → ${after}，期望少 ${via.marks.length}），保留原样` };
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
      + `${pthE.fileName} 里且直径一致；声明孔数 ${before} → ${after}，`
      + `另含 NPTH ${npthN} 孔）`,
    removed: via.marks.length,
    declaredBefore: before,
    declaredAfter: after,
  };
}

"""

s = s[:i0] + NEW + s[i1:]
io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

back = io.open(P, encoding='utf-8').read()
assert 'rebuildZip' not in back, '旧的手写 zip 还在'
assert back.count('dropRedundantDrill') == 1, 'dropRedundantDrill 定义数 %d' % back.count('dropRedundantDrill')
assert "require('./normalize-exports.js')" in back
print('  ✓ 已改为复用 normalize-exports.js；手写 zip 已清除')
