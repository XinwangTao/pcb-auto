"""修 slot-void-geometry 作用域（第 3 版：不用反引号，避免 Python/JS 语法混用）。

问题：`_copperVoids` 是通用机制，被用于两种场景：
  · 槽孔禁布 —— 有钻孔 G85 槽
  · 封装内开口禁布（MEMS 硅麦 DMM-4026 的 17x17mil）—— 没有钻孔槽
第一版假设每条都必须匹配钻孔槽 ⇒ mic-v5/v6a 的 1/3 条全被判 FAIL（368/60 mil）。
把「不适用」判成「失败」会让好闸门因误报被忽略。

修法：显式 `kind: 'slot'`，只核这些；其余跳过并计数。
"""
import io
import json

# ── ① design：给 4 条加 kind ───────────────────────────────────────
P = 'designs/esp32-usbc.json'
d = json.loads(io.open(P, encoding='utf-8').read())
n = 0
for v in d.get('_copperVoids', []):
    if 'kind' not in v:
        v['kind'] = 'slot'
        n += 1
io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print('  已给 %d 条标 kind=slot' % n)

G = 'test/slot-void-geometry.mjs'
s = io.open(G, encoding='utf-8').read()

BT = chr(96)   # 反引号，用它拼 JS 模板串，避免在 Python 源码里直接写

OLD1 = """  const V = Array.isArray(d._copperVoids) ? d._copperVoids : [];
  if (!V.length) continue;
  designs.push({ file: f, name: d.name || f.replace(/\\.json$/, ''), voids: V });"""
NEW1 = ("  const V = Array.isArray(d._copperVoids) ? d._copperVoids : [];\n"
        "  if (!V.length) continue;\n"
        "  // 只核**槽孔**禁区。_copperVoids 是通用机制，也被用来声明封装内开口\n"
        "  // （MEMS 硅麦 DMM-4026 的 17x17mil 开口）—— 那些在钻孔文件里根本不存在，\n"
        "  // 拿它们匹配 G85 槽会得到 368/60 mil 的「偏差」，把「不适用」误判成「失败」。\n"
        "  const slotVoids = V.filter((v) => v && v.kind === 'slot');\n"
        "  const otherCount = V.filter((v) => !v || v.kind !== 'slot').length;\n"
        "  if (!slotVoids.length) continue;\n"
        "  designs.push({\n"
        "    file: f, name: d.name || f.replace(/\\.json$/, ''),\n"
        "    voids: slotVoids, otherCount,\n"
        "  });")
assert s.count(OLD1) == 1, 'OLD1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

OLD2 = "console.log(" + BT + "  分母：designs/ 下声明了 _copperVoids 的设计 = ${designs.length}" + BT + ");"
NEW2 = "console.log(" + BT + "  分母：designs/ 下含 kind='slot' 禁区的设计 = ${designs.length}" + BT + ");"
assert s.count(OLD2) == 1, 'OLD2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = "console.log(" + BT + "  其中能对上已构建产物的：${checked.length} 个（跳过 ${skipped.length} 个：无产物）" + BT + ");"
NEW3 = ("const otherTotal = designs.reduce((a, x) => a + (x.otherCount || 0), 0);\n"
        + OLD3 + "\n"
        + "console.log(" + BT + "  另有 ${otherTotal} 条非槽禁区（封装内开口）不由本闸门核对 —— 它们本来就不该匹配钻孔槽" + BT + ");")
assert s.count(OLD3) == 1, 'OLD3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

OLD4 = ("  console.log(" + BT + "    钻孔槽 ${geo.slots.length} 条，声明禁区 ${des.voids.length} 条，"
        "焊盘闪点 ${geo.flashes.length} 个" + BT + ");")
NEW4 = ("  console.log(" + BT + "    钻孔槽 ${geo.slots.length} 条，声明槽禁区 ${des.voids.length} 条"
        + "（另有 ${des.otherCount || 0} 条非槽禁区未核），焊盘闪点 ${geo.flashes.length} 个" + BT + ");")
assert s.count(OLD4) == 1, 'OLD4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

OLD5 = ("console.log(" + BT + "SLOT-VOID-GEOMETRY=PASS  ${checked.length} 个设计：禁区与钻孔槽逐条吻合，"
        + BT + "\n  + " + BT + "盒内 0 焊盘（跳过 ${skipped.length} 个无产物的设计）" + BT + ");")
NEW5 = ("console.log(" + BT + "SLOT-VOID-GEOMETRY=PASS  ${checked.length} 个设计：槽禁区与钻孔 G85 槽逐条吻合，"
        + BT + "\n  + " + BT + "盒内 0 焊盘；跳过 ${skipped.length} 个无产物设计、" + BT + "\n"
        + "  + " + BT + "${otherTotal} 条非槽禁区不在本闸门范围" + BT + ");")
assert s.count(OLD5) == 1, 'OLD5 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

OLD6 = " * ── 判据 ────────────────────────────────────────────────────────────"
NEW6 = (" * ── 只核 kind='slot'（一条自我纠错）────────────────────────────────\n"
        " * 第一版假设「每条 _copperVoids 都必须匹配钻孔槽」，实测立刻暴露它错了：\n"
        " * _copperVoids 是通用机制，也被用于**没有钻孔槽**的场景（MEMS 硅麦封装内开口）。\n"
        " * 于是 mic-esp32s3-v5 / v6a-usb 的 1 / 3 条禁区全被判 FAIL（偏差 368 / 60 mil）——\n"
        " * 它们本来就不该匹配。把「不适用」判成「失败」会让好闸门因误报被忽略。\n"
        " * 现在用显式 kind:'slot' 区分；非槽禁区跳过**并计数**（跳过 ≠ 通过）。\n"
        " *\n"
        " * ── 判据 ────────────────────────────────────────────────────────────")
assert s.count(OLD6) == 1, 'OLD6 %d' % s.count(OLD6)
s = s.replace(OLD6, NEW6)

io.open(G, 'w', encoding='utf-8').write(s)
print('  已改闸门作用域')
