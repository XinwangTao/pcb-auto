r"""在 fix-artifacts.js 里去掉冗余的重复钻孔文件。

## 缺陷（实测确认，不是推断）

EDA 导出给 `Gerber.zip` 三个钻孔文件：

| 文件 | 孔数 | 工具 | 内容 |
|---|---|---|---|
| `Drill_PTH_Through.DRL` | 99（含 4 槽孔） | T1=0.29972 / T2=0.3048 / T3=0.8 / T4=0.90002 | 全部 PTH |
| `Drill_PTH_Through_Via.DRL` | 93 | T1=0.29972 / T2=0.3048 | 其中的过孔 |
| `Drill_NPTH_Through.DRL` | 2 | T1=0.6 | 非电镀孔 |

逐孔核对（`out/_probe/drill-subset.mjs`，2026-12-08T07:0x）：
- **Via 的 93 孔 100% 出现在 PTH 里**（93/93），**直径也全部一致**（0 处不符）
- PTH 扣掉 Via 只剩 6 孔：4 个 0.8mm 槽孔 + 2 个 0.9mm 元件孔
- 三文件合计 194 孔记录 / **唯一坐标 101** / **93 组重复，全部是跨文件**

⇒ `Via.DRL` 是 `PTH_Through.DRL` 的**严格子集**，是冗余文件。

## 后果（fabcheck 已如实报出）

```
drill.duplicate: 同一孔位被登记了 93 次（声明 194 孔 / 唯一 101 孔）
```
- **孔数计费翻倍**（194 而不是 101）
- **不去重的厂会二次钻孔** —— 同一位置钻两遍，轻则多耗刀具，重则孔径失准

## 修法：删掉冗余文件，而不是去重每个孔

两种做法：
- (a) 删掉 `Via.DRL` —— PTH 已含全部 99 孔，信息无损
- (b) 把 PTH 拆成「元件孔 / 过孔」两份互不重叠 —— 更麻烦，且改变文件名语义

选 (a)。判据是**无损**：删之前必须验证 Via 的每个孔都在 PTH 里且直径一致，
不一致就**不删，报 degraded**（不知道就不动 —— 这是本仓库的规矩）。

## 为什么不改 fabcheck 的告警

fabcheck 的判定是对的（同坐标同直径 = 重复）。问题在**输入**，不在量具。
把它降级成「可接受」等于把「计费翻倍」这件事藏起来。

## 幂等

已经删过再跑一次，找不到 `Via.DRL` 就走「无需处理」分支。
"""
import hashlib
import io

P = 'scripts/fix-artifacts.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 找到 need 检查那段之前，插入钻孔去冗余步骤
OLD = """const need = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf'];"""

NEW = """// ---------- 6. Gerber.zip 里的重复钻孔文件 ----------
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
// 且不去重的厂会**在同一位置钻两遍**。
//
// 修法：删掉冗余文件（PTH 已含全部孔，信息无损）。
// 判据是「无损」：删之前逐孔验证 Via ⊆ PTH 且直径一致；
// 只要有一孔不在或直径不符，就**不删、报 degraded**。
function dropRedundantDrill(dir) {
  const zp = path.join(dir, 'Gerber.zip');
  if (!fs.existsSync(zp)) return null;
  const zipBuf = fs.readFileSync(zp);

  // 最小 zip 读取（与前面 Schematic.zip 同一套做法：只支持 stored/deflate）
  function listZip(b) {
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) {
      if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const n = b.readUInt16LE(eocd + 10);
    let off = b.readUInt32LE(eocd + 16);
    const out = [];
    for (let k = 0; k < n; k++) {
      if (b.readUInt32LE(off) !== 0x02014b50) break;
      const method = b.readUInt16LE(off + 10);
      const csize = b.readUInt32LE(off + 20);
      const nameLen = b.readUInt16LE(off + 28);
      const extraLen = b.readUInt16LE(off + 30);
      const cmtLen = b.readUInt16LE(off + 32);
      const localOff = b.readUInt32LE(off + 42);
      const name = b.slice(off + 46, off + 46 + nameLen).toString('utf8');
      const lNameLen = b.readUInt16LE(localOff + 26);
      const lExtraLen = b.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      out.push({ name, method, data: b.slice(dataStart, dataStart + csize) });
      off += 46 + nameLen + extraLen + cmtLen;
    }
    return out;
  }

  function drillText(e) {
    if (e.method === 0) return e.data.toString('utf8');
    return require('zlib').inflateRawSync(e.data).toString('utf8');
  }

  function parseDrill(txt) {
    const tools = new Map();
    const marks = [];
    let cur = null;
    for (const raw of txt.split(/\\r?\\n/)) {
      const l = raw.trim();
      if (!l) continue;
      let m = /^T0*(\\d+)C([\\d.]+)/.exec(l);
      if (m) { tools.set(+m[1], parseFloat(m[2])); continue; }
      m = /^T0*(\\d+)$/.exec(l);
      if (m) { cur = +m[1]; continue; }
      m = /^X(-?[\\d.]+)Y(-?[\\d.]+)G85X(-?[\\d.]+)Y(-?[\\d.]+)/.exec(l);
      if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true }); continue; }
      m = /^X(-?[\\d.]+)Y(-?[\\d.]+)/.exec(l);
      if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
    }
    return { tools, marks };
  }

  const entries = listZip(zipBuf);
  if (!entries) return { degraded: 'Gerber.zip 结构解析失败，无法判断钻孔去冗余' };

  const viaE = entries.find((e) => /Via\\.DRL$/i.test(e.name));
  const pthE = entries.find((e) => /PTH_Through\\.DRL$/i.test(e.name) && !/Via/i.test(e.name));
  if (!viaE) return { skip: '没有 Via.DRL，无需处理' };
  if (!pthE) return { degraded: '有 Via.DRL 但没有 PTH_Through.DRL，不敢删' };

  const via = parseDrill(drillText(viaE));
  const pth = parseDrill(drillText(pthE));
  const k = (m) => `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
  const pthMap = new Map(pth.marks.map((m) => [k(m), m]));

  let notIn = 0;
  let diaMismatch = 0;
  for (const m of via.marks) {
    const hit = pthMap.get(k(m));
    if (!hit) { notIn++; continue; }
    const dVia = via.tools.get(m.tool);
    const dPth = pth.tools.get(hit.tool);
    if (dVia !== dPth) diaMismatch++;
  }
  // 无损判据：Via 每个孔都在 PTH 里，且直径一致
  if (notIn || diaMismatch) {
    return {
      degraded: `Via.DRL 不是 PTH 的子集（${notIn} 孔不在 / ${diaMismatch} 孔直径不符），保留原样`,
    };
  }

  // 无损 ⇒ 从 zip 里删掉 Via.DRL，其余条目原样重新打包（store，不压缩）
  const keep = entries.filter((e) => e !== viaE);
  const rebuilt = rebuildZip(keep);
  if (!rebuilt) return { degraded: '重建 Gerber.zip 失败，保留原样' };
  fs.writeFileSync(zp, rebuilt);
  return {
    act: `Gerber.zip 删除冗余的 ${viaE.name}（它的 ${via.marks.length} 孔全在 `
      + `${pthE.name} 里且直径一致；声明孔数 ${pth.marks.length + via.marks.length + 2} → `
      + `${pth.marks.length + 2}）`,
    removed: via.marks.length,
    kept: pth.marks.length,
  };
}

// 用 store（不压缩）重建 zip。保守选择：不压缩不会有兼容问题，体积略大但产物本就小。
function rebuildZip(entries) {
  try {
    const zlib = require('zlib');
    const parts = [];
    const central = [];
    let offset = 0;
    for (const e of entries) {
      let data = e.data;
      let method = e.method;
      if (method === 8) {
        // 先解开再按 store 写入，保证可控
        try { data = zlib.inflateRawSync(e.data); } catch { return null; }
        method = 0;
      }
      const nameBuf = Buffer.from(e.name, 'utf8');
      const crc = crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0, 6);
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(0, 10);
      local.writeUInt16LE(0, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      parts.push(local, nameBuf, data);

      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0);
      cen.writeUInt16LE(20, 4);
      cen.writeUInt16LE(20, 6);
      cen.writeUInt16LE(0, 8);
      cen.writeUInt16LE(method, 10);
      cen.writeUInt16LE(0, 12);
      cen.writeUInt16LE(0, 14);
      cen.writeUInt32LE(crc, 16);
      cen.writeUInt32LE(data.length, 20);
      cen.writeUInt32LE(data.length, 24);
      cen.writeUInt16LE(nameBuf.length, 28);
      cen.writeUInt16LE(0, 30);
      cen.writeUInt16LE(0, 32);
      cen.writeUInt16LE(0, 34);
      cen.writeUInt16LE(0, 36);
      cen.writeUInt32LE(0, 38);
      cen.writeUInt32LE(offset, 42);
      central.push(cen, nameBuf);
      offset += local.length + nameBuf.length + data.length;
    }
    const cenBuf = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cenBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...parts, cenBuf, eocd]);
  } catch { return null; }
}

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[i] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const need = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf'];"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])
print('  ✓ 已插入 dropRedundantDrill + rebuildZip + crc32')
