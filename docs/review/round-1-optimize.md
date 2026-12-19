# Round 1 · optimize（gpt-6.1-sol）

- 时间：2026-12-18T16:04:27.225Z（2026/12/19 00:04:27 北京时间）
- 通道：jarvis-responses
- 模型：gpt-6.1-sol
- 用量：{"input_tokens":40182,"input_tokens_details":{"cached_tokens":4096,"cache_write_tokens":0,"cache_write_tokens_details":{"ttl_30m_tokens":0,"ttl_12h_tokens":0}},"output_tokens":14612,"output_tokens_details":{"reasoning_tokens":6561},"total_tokens":54794,"attribution":{"items":{"msg_034d69ae68bdee21016b2558b2869087d0a4391bb186efc2cf":{"input_tokens":35964,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":0,"content":[{"input_tokens":35964,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":0}]},"msg_034d69ae68bdee21016b2558b377c887d0afd00fbfe88bd5fa":{"input_tokens":2,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":71,"content":[{"input_tokens":2,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":71}]},"msg_034d69ae68bdee21016b25590675b887d08f5021e51a2a14ba":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":112,"content":[{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":112}]},"msg_034d69ae68bdee21016b25593ec25087d0ab1fea5e9d3b04ff":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":7868,"content":[{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":7868}]},"rs_034d69ae68bdee21016b2558b4d64487d087dd457c927795a7":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558c4108087d0883705be12e6d368":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558ca38b087d094342df0e7301324":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558d5c5d887d0b3a4631a14a94be3":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558e25a0887d0b3673ca3f8defce3":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558ede47887d0b6fefd1880e3a944":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2558f72b7487d09bec8b39d9085997":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b255904432087d0b9f875c1fba8b118":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":199},"rs_034d69ae68bdee21016b25590c531c87d094c3969b492d937e":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b2559143a0c87d0aa24a19f3054298d":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b25591cca4087d0805cc963ed9ccae0":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b255926c3e087d0bf2c4ac3dd211375":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b255934e2d087d0b26b8ce670ac4124":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":518},"rs_034d69ae68bdee21016b25593ebc1887d0acf23a33aacbf17f":{"input_tokens":0,"cached_tokens":0,"cache_write_tokens":0,"output_tokens":146}},"request_fields":{"instructions":{"input_tokens":4216,"cached_tokens":4096,"cache_write_tokens":0,"output_tokens":0}}}}
- prompt：docs\review\prompts\round-1-optimize.md（93278 字符）

---

我会先核对代码与文档中的具体承诺，区分确定缺陷、策略取舍和证据不足，再给出局部改造方案。审查仅依据你贴出的快照；测试结果和官方页面内容会作为已报告信息，不视为本轮已复核。
已确认几处代码与承诺不符：无邻接时不会落到 `base`，显式分区实际是后写覆盖先写，自动分区叠加覆盖后会保留旧的角色统计。水印失败也会被静默吞掉。性能方面，代码已按工艺分支生成所需噪声；更值得先优化的是重复的全幅着色、邻域卷积，以及逐连通域扫描整张标签图。
## A. 对抗性审查发现（按严重度排序）

本轮仅依据所贴代码与文档做静态审查，没有执行测试，也没有重新访问官方页面。下面区分确定缺陷、证据边界和策略取舍；不把所报告的测试通过数当作本轮复核结果。**目前没有足够依据列出 P0，但存在多项需要先修的 P1，尤其是水印失效、回执失真和输出目录复用。**

### 1. [P1] `core/render/finish_render.py:_add_watermark` → 水印失败被当作成功

**反例/触发条件：** 没有可用的 CJK 字体，Pillow 默认字体绘制中文时抛出异常；或者文字布局、合成发生其他异常。

**为什么是问题：** 最外层 `except Exception: return img` 会返回未加水印的原图。调用方仍写入：

```json
{
  "watermark": "MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺"
}
```

因此会出现“回执说已标注，图片实际未标注”。有的字体不会抛异常，只会画方框，现有测试同样无法识别。`test_03` 只断言字符串存在，并未验证标注实际生成。

**建议修法：**

- 优先使用可用的中文字体；不可用时明确切换为 ASCII，例如 `MIXED FINISH - NOT JLC STANDARD`。
- `_add_watermark` 返回 `(image, annotation_meta)`，失败时抛异常，禁止返回原图冒充成功。
- 元数据记录实际使用的文本、语言和标注区域。
- 小尺寸 `preview_real.png` 使用可换行的底部说明区，避免缩成不可读的文字。

### 2. [P1] `core/render/finish_render.py:run_render` → 先发布无水印图片，整组输出没有提交边界

**反例/触发条件：** 三张无水印 PNG 保存后，进程在加水印、保存某一面或写 JSON 时失败、被终止。

**为什么是问题：** `_save_png_atomic` 只保证**单个文件替换**原子性。它不保证三张图片和两个 JSON 同属一次成功运行。当前顺序明确存在无水印混合图落盘的窗口，也可能留下新旧文件混杂、旧回执指向新图片的目录。

这与文件头“失败不覆盖旧预览”的整体表述不符。

**建议修法：**

```text
完成分区与混合判定
→ 在内存中完成所有必需标注
→ 在临时目录生成并校验整组产物
→ 发布产物
→ 最后提交 finish.json
```

立即修复至少应做到“不先保存无水印的混合图”。如果继续承诺失败后旧结果完整可用，需要使用不可变的运行目录，由原子替换的回执指向该次产物；仅把几个 `os.replace` 连续调用不能提供整组原子性。

### 3. [P1] `core/render/finish_render.py:run_render` / `core/charm.mjs:collectOutputs` → 复用目录会带回旧分区文件

**反例/触发条件：**

1. 对目录 OUT 跑一次 `mixed`；
2. 再对同一目录跑 `solid`。

**为什么是问题：** 第二次不会生成分区文件，也不会清理旧的：

```text
preview_zones.png
preview_zones_back.png
zones.json
```

而 `collectOutputs` 仍按固定路径收集产物，没有通过当前 `finish.json.outputs` 判断归属。因此旧分区文件可能被带入新回执。现有 `test_05` 使用全新目录，发现不了这一问题。

**建议修法：** 渲染派生产物以本次提交的 `finish.json.outputs` 为准，禁止仅凭文件存在收集。成功切换到无分区模式后，可以清理不属于当前清单的旧文件；失败时不要先删上一轮有效结果。

### 4. [P1] `core/render/finish_render.py:run_render` 的 `flat` 分支 → 无法证明保留的是“上游旧平涂”

**反例/触发条件：** 同一目录已经跑过 ENIG 或 mixed 拟真渲染，然后直接调用 Python 渲染器，指定 `--finish flat`。

**为什么是问题：** `flat` 只检查三张文件存在且非空，随后把它们标为：

```json
{"finish": "flat", "legacy": true}
```

但这些文件可能已经是拟真图，甚至带混合水印。**字节没改，不等于它们来自上游平涂。**

**建议修法：**

- 在 Node 的 design 阶段成功后、拟真渲染前，保存一份有来源清单的上游三图，清单绑定 `design.json` 哈希和三图哈希。
- `flat` 从这份来源恢复或引用图片。
- 独立 Python 调用没有可信来源时，明确拒绝“恢复上游平涂”，或只报告“保留现有图片”，不要写 `legacy: true`。

### 5. [P1] `core/render/finish_zones.py:assign` → 无邻接时永远不会选择 `base`

**反例/触发条件：** 一个小于 pad/main 阈值的独立金属块，周围 `silk/copper/pale` 全为零；指定 `base="osp"`。

**为什么是问题：**

```python
tot_ring = np.maximum(tot_ring, 1)
...
if tot_ring[k] <= 0:
    role = "base"
```

这个判断永远不成立。三个比例均为零时，`max(fr, key=fr.get)` 会选字典中最先出现的 `silk`，默认得到 ENIG。文档中的“无邻接 → 基准工艺”没有实现。

**建议修法：**

```python
raw_total = sum(counts.values())

# 分类时
if raw_total[k] == 0:
    role = "base"
else:
    role = max(
        ("silk", "pale", "copper"),
        key=lambda key: counts[key][k],
    )
```

平票顺序应单独定义并写进策略版本，不能依赖字典构造顺序。

### 6. [P1] `core/render/finish_render.py:render_side` → 显式分区优先级与文档相反

**反例/触发条件：** 第一个 zone 给某区域 HASL，第二个 zone 与之重叠并指定 OSP。

**为什么是问题：** 当前循环不断覆写：

```python
for z in zones:
    labels[zm & (gold > 0.5)] = ...
```

实际是**后出现的优先**。函数注释、CLI help 和文档全部承诺先出现的优先。

**建议修法：**

```python
claimed = np.zeros((H, W), dtype=bool)
for z in zones:
    candidate = (_rasterize(z["polygons"], W, H, tp) > 0.5) & metal_geom
    apply = candidate & ~claimed
    labels[apply] = METAL_IDS.index(z["finish"])
    claimed |= candidate
```

`claimed` 只记录显式分区，保证第一个显式分区仍能覆盖 auto。

### 7. [P1] `core/render/finish_render.py:render_side/run_render` → “最终画面实际使用的工艺”统计口径不成立

**反例/触发条件：** ENIG 金属正常可见，另一块标成 HASL 的 gold 完全被 silk 遮住，或者完全落在钻孔内。

**为什么是问题：** 分类和面积报告使用 `gold > 0.5`；最终绘制使用：

```python
w_gold = gold * (1.0 - silk) * (1.0 - hole)
```

`_used` 来自报告，因此仍把不可见区域计入“画面实际使用”。钻孔中甚至不存在金属。分区图也没有按丝印遮挡关系显示，与拟真图的可见金属并不一致。

**建议修法：** 明确分开两种集合：

```python
metal_geom = (gold > 0.5) & (hole < 0.5)
visible_metal = metal_geom & (silk < 0.5)
```

- `finishesUsed`：分配给实际保留金属的工艺。
- `visibleFinishesUsed`：拟真画面可见的工艺。
- 面积分别给出分配面积和可见面积。
- 制造策略判断按分配集合，避免把藏在丝印下的混配说成单一工艺。
- 如采用保守水印规则，也按分配集合，但不要再称为“最终画面实际出现”。

不能只把所有统计替换成 `w_gold`，否则会把“不可见”和“没有该工艺分配”混为一谈。

### 8. [P1] `core/render/finish_render.py:render_side` → auto 叠加显式覆盖后，报告内部不自洽

**反例/触发条件：** auto 先产生 ENIG 主轮廓，显式分区再把全部金属改为 OSP。

**为什么是问题：** 代码只重算每种工艺的 `areaMm2/share`，仍复制旧的：

- `roles` 及其面积；
- `components`；
- `mainComponent.finish`。

最终可能出现“OSP 总面积覆盖整板，但角色面积仍来自覆盖前”，或者 `mainComponent.finish="enig"`，而 `finishesUsed` 只有 OSP。这样的回执不能支持审计。

**建议修法：** 分开保存“原始自动决策”和“最终分配统计”：

```json
{
  "automatic": {"...": "覆盖前的策略解释"},
  "effective": {"...": "按最终 labels 重新统计"}
}
```

若最终仍要提供角色面积，应保留像素级或连通域级的原始 role，并对最终 `(role, finish)` 交集重新计数。显式分区可能切开原连通域，不能继续沿用覆盖前的工艺组件数。

### 9. [P1] `docs/research/jlc-finish-mixing.md` / `docs/finish-rendering.md` → 把单一 finish、工厂能力、可下单混成了一个结论

**反例/触发条件：** 用户选择 `solid + silver + jlc-standard`，依据错误提示中的“要可下单请用……”理解为已经通过嘉立创能力确认。

**为什么是问题：**

- 单一 finish 是当前策略允许的结构，不足以证明指定工厂、层数、服务档位支持该工艺。
- 文档自己也承认沉银/沉锡仍需确认开放情况。
- `fabcheck orderable=true` 的已知范围是 Gerber/DFM，不能证明混合效果能由该制造包生产。
- 所贴 E2/E3 支持把局部混配排除在当前标准策略之外，但不足以证明“行业中只有一种合法形态”“实际只能做两块板”等排他结论。
- E1 表格仍写有“另有沉银、沉锡等按工厂/层数开放”，与快照总结中较谨慎的表述不完全一致。

**建议修法：**

- 将 `jlc-standard` 明确定义为**本项目的标准打样表面处理约束检查**。
- 错误提示改成“满足本项目单一表面处理约束，请另行确认工厂支持情况”，删除“要可下单请用五选一”。
- 增加独立字段，例如：

```json
{
  "finishPolicyConformance": "pass",
  "manufacturerCapability": "unverified",
  "previewRepresentation": "render-only"
}
```

保留 `fabcheck` 的 DFM 结果，但不能据此概括混合预览可制造。

### 10. [P2] `core/render/finish_zones.py:assign` → 邻接计数没有使用实际可见图层优先级

**反例/触发条件：** 某细线邻域全部有 copper，其中 70% 又被 silk 覆盖，且该块不触发 ring/pad/main。

**为什么是问题：** 渲染中可见邻接是 70% 白油、30% 深色阻焊；当前计数却是 copper 100%、silk 70%，会选择 HASL。这个结果与文档“贴着哪种可见底色”的解释相反。

另一个问题是：渲染器把剩余板面作为浅色阻焊，分区器却只认输入 `pale` 多边形，二者可能不一致。

**建议修法：** 在调用处分配可见、互斥的邻接图层：

```python
adj_silk = board & ~hole & silk
adj_copper = board & ~hole & ~silk & copper
adj_pale = board & ~hole & ~silk & ~copper
```

这里是阈值化后的布尔掩膜；统计时继续排除金属本身。这样策略使用的“白底/深底/浅底”才与渲染一致。

### 11. [P2] `core/render/finish_zones.py:assign` → 碎片化图案存在不必要的全图重复扫描

**反例/触发条件：** 图片产生数千个细小金属连通域，渲染栅格接近尺寸上限。

**为什么是问题：**

```python
for i in idxs:
    labels[cc == i] = ...
```

若有 K 个组件、N 个像素，这部分是 `O(KN)`。此外，先做圆盘全图卷积生成邻域，随后又做能提供同一距离信息的 EDT，重复了工作。

**建议修法：**

```python
finish_lut = np.full(n + 1, -1, dtype=np.int8)
# 循环内只设置 finish_lut[i]
labels = finish_lut[cc]
```

邻域直接复用外部距离变换：

```python
dist, inds = _ndi.distance_transform_edt(~gmask, return_indices=True)
radius_px = int(max(1, round(ring_mm * S)))
ring_mask = (~gmask) & (dist <= radius_px)
```

对于当前离散圆盘定义，这与卷积判断“半径内是否存在金像素”等价。删除未使用的 `fro`，并避免无须保留的中间标签数组。

### 12. [P2] `core/render/finish_render.py:_load_zones_file/render_side` 与文档 → 坐标原点承诺不准确

**反例/触发条件：** 板框坐标范围为 `x=10..20, y=30..40`。用户依据“原点是左下角”，用 `0..10` 绘制局部分区。

**为什么是问题：** 显式顶点直接进入与 design 几何共用的 `tp`，代码没有加上 `(minx, miny)`。它实际要求使用 **design 的原始坐标系**，不保证板框左下角为 `(0,0)`。结果可能是分区完全没命中，却成功退出。

**建议修法：** 兼容性最好的方案是修改文档：

> 单位 mm，使用 design.json 原始坐标系；x 向右、y 向上，不额外平移到板框左下角。

若确实需要局部坐标，增加明确的 `coordinateSystem: "board-local"`，只在该模式下转换，不能悄悄改变现有坐标语义。

### 13. [P2] `core/charm.mjs:parseCharmArgs` → `flat + zones-file` 未在参数阶段拒绝

**反例/触发条件：**

```text
--finish flat --finish-scheme solid --zones-file valid-nonempty.json
```

**为什么是问题：** Node 只检查 `flat + 非solid`，因此参数解析成功，可能执行完整上游流程后，Python 才拒绝。随后又被映射为 `MEASUREMENT_FAILED`。这是明确的参数组合错误，却被报告成渲染测量失败。

此外，Python 对 `zones=[]` 使用真假值判断，导致空分区文件和非空文件的 flat 行为不同。

**建议修法：**

```javascript
if (finish === 'flat' && (finishScheme !== 'solid' || zonesFile)) {
  return { error: invocationError('BAD_ARGS', 'flat 不支持自动或显式分区', ...) }
}
```

Python 同样根据是否提供 `zpath` 校验，而不是根据解析后的列表是否非空。

以下几项应明确判为“核查通过”或“尚无证据判错”：

- **`jlc-standard + 任意 zones-file`：实现确实全部拒绝。** 快照中“单一工艺 zones 允许”的疑问不符合当前代码。保守拒绝本身没有诚实性问题，只是比“最终单一即可”更严格。
- **合法 holes 已经支持。** `_load_zones_file` 接受带 `ext` 的对象，`_rasterize` 会处理 `holes`；缺的是 holes 的完整输入校验和测试。
- **非图片输出只有 `bytes/sha256` 合理。** `zones.json` 没有 width/height 不是问题。
- **混合路径已只调用实际出现工艺的 `_metal_height`，函数内部也按工艺分支生成噪声。** “只生成该工艺所需噪声”已经实现，不能算新的优化收益。
- **背面复用物理挂孔坐标是合理的。** 两面共用板坐标和通孔位置时，不应因为背面图案独立就擅自镜像挂孔。`tab=None`、`tp=None` 也已有跳过保护。
- **最大组件是 pad 后没有 main，是现有测试明确锁定的策略。** 如果希望改成“从剩余合格组件里选最大”，属于策略变更，不能说现有实现违背了这条测试。
- 新增输出键是否破坏旧消费者、solid 是否与 v1.0 保持相同算法，需要未贴出的消费者或旧实现才能确认。本轮不能仅凭测试通过数证明。

## B. 优化方案（可落地）

建议按以下五项实施。前两项先确定数据含义与规则，再处理发布和性能，最后改变混合高度模型，避免同时改变统计口径、随机序列和画面后无法定位回归。

### 1. 修复分区确定性，并收紧“通用规则”的含义

**修改文件：** `core/render/finish_zones.py`、调用它的 `render_side`、对应测试与策略说明。

**具体改动：**

1. 修复 `raw_total == 0 → base`。
2. 明确平票顺序；报告中写入 `tieBreakOrder`。
3. 邻接输入使用与渲染一致的互斥可见图层。
4. 通过 LUT 一次性构造最终标签。
5. 校验 `S` 有限且大于零；阈值有限，分别规定零表示禁用还是非法，禁止 `_disk` 暗中把 `ring_mm=0` 变成一像素邻域。
6. 保留当前“每个连通块一个工艺”的约束，但降低角色的语义承诺。

`pad` 目前是**局部最大厚度分类**，不能可靠推断真实焊盘。一个 1.4 mm 圆块连接很长的 0.2 mm 线网，就能让整个网络成为 HASL；这是已知规则的必然结果，不是把阈值从 1.2 改成另一个常数就能解决。

建议增加一个可解释的宽区域占比，作为新的策略候选：

```python
core = d_in >= pad_min_mm / 2

if core.any():
    # 欧氏形态学开运算近似：宽核心向外恢复一个半径
    opened = gmask & (
        _ndi.distance_transform_edt(~core) / S <= pad_min_mm / 2
    )
else:
    opened = np.zeros_like(gmask)

wide_share = component_area(opened) / component_area(gmask)
pad_hit = (thick_max >= pad_min_mm) & (wide_share >= 0.35)
```

`0.35` 是待夹具评估的视觉策略初值，**不是 DFM 标准**。建议以新策略版本启用，并记录 `maxWidthMm/wideShare`。角色说明改为“宽金属区域”，不再把它当作已识别的功能焊盘。挂环 HASL 同样应解释为视觉选择，不应声称镀层承担挂件受力。

**预期收益：** 修复兜底错误，让邻接选择与画面一致，降低单个粗结点把整个线网归为大焊盘的概率。

**回归风险：** 分类面积和示例图会变化；低分辨率下宽度量化仍然存在，不能承诺任意图都能得到语义正确的角色。

**需要的测试：**

- 空 gold、小孤岛、无邻接且 base 非 ENIG；
- silk 覆盖 copper 的邻域；
- 圆盘、细长线、圆盘连接长细线、密集 centerline 网络；
- 同一物理几何在两个充分分辨的栅格尺度下，远离阈值的角色保持稳定；
- 每个组件仍只有一种工艺，标签覆盖与金属掩膜一致。

### 2. 用最终标签统一生成回执，拆开基准、可见结果和制造约束

**修改文件：** `core/render/finish_render.py`、`core/charm.mjs`、`core/ops.mjs`、两份 finish 文档。

**具体改动：**

把“标签分配”抽成一个内部函数，明确返回：

```python
labels, automatic_report, metal_geom, visible_metal
```

随后：

1. 用 `claimed` 实现先出现的显式分区优先。
2. 统一从最终 labels 生成有效面积、组件数、工艺集合。
3. 自动策略解释保留在 `automatic`，不再冒充最终统计。
4. `finish/material` 保留为兼容字段，明确它们描述基准；增加明确的有效结果字段。

建议新增字段形态：

```json
{
  "baseFinish": "enig",
  "effectiveFinish": "osp",
  "finishesUsed": ["osp"],
  "visibleFinishesUsed": ["osp"],
  "appearance": "single",
  "previewRepresentation": "render-only",
  "finishPolicyConformance": "pass",
  "manufacturerCapability": "unverified",
  "materials": {
    "osp": {}
  }
}
```

`effectiveFinish` 仅在实际分配集合恰好为一种时取值；零种或多种时为 `null`。`materials` 在 solid 和分区模式都按相同规则生成。`scheme="solid"` 应解释为初始分配策略；有显式覆盖后，不能据此推断最终单一。

Node 侧先拒绝 `flat + zones-file`。维持当前 `jlc-standard` 对 auto/zones 的保守拒绝即可，这轮无需扩大允许范围。同步修正“solid 即可下单”、坐标原点和水印触发条件的文案。

**预期收益：** 消费者可以可靠读取最终工艺，不必猜测 `finish` 是请求值、基准值还是实际值；回执能解释 auto 与显式覆盖的关系。

**回归风险：** 统计口径与 schema 含义发生变化。建议给渲染回执增加独立 schema 标识，并把分区报告升级为 `finish-zones/2`；不要静默改变 `/1` 中角色面积的含义。

**需要的测试：**

- auto 全部覆盖成单一工艺、局部覆盖、两个重叠显式区域；
- 正面 ENIG、背面 HASL：整板分配集合必须为两种；
- 仅钻孔中有第二工艺；第二工艺仅被丝印遮挡；
- 每种工艺面积之和等于总分配面积，角色交集面积与最终工艺面积一致；
- `solid + zones` 最终只剩 OSP 时，`baseFinish=enig`、`effectiveFinish=osp`；
- Node/Python 对 flat 参数冲突给出一致的参数错误。

### 3. 让水印、flat 来源和产物归属可验证

**修改文件：** `core/render/finish_render.py` 的标注与 IO；`core/charm.mjs` 的 design 后处理、回执读取和 `collectOutputs`。

**具体改动：**

- 所有必需水印在保存前完成；中文字体不可用时改用 ASCII。
- 说明区放在板体之外，保留板上细节。
- 回执记录实际标注结果，而不是预定文本：

```json
{
  "annotation": {
    "required": true,
    "applied": true,
    "text": "MIXED FINISH - NOT JLC STANDARD",
    "language": "en",
    "placement": "footer"
  }
}
```

- design 阶段保存并验证上游平涂来源，flat 只从该来源取得图像。
- 每轮产物先写入私有目录，完整校验后发布到不可变运行目录，再原子提交引用这些路径的 `finish.json`。
- `collectOutputs` 按当前回执读取渲染产物；根目录旧文件只能作为兼容副本，不能作为本轮有效性的凭据。
- 分区图生成失败若允许继续，必须写 `warnings/outputStatus`。当前注释说“如实写进回执”，实际上捕获后只把 `p_zones` 设为 `None`，没有记录错误。

**预期收益：** 消除“无水印但声称已标注”“flat 实际是拟真图”“旧分区混入新回执”三类来源问题。

**回归风险：** 采用运行目录后，消费者需要支持相对产物路径。若暂时保留固定文件名，必须明确单文件原子写的限制，不能继续承诺整组失败恢复。

**需要的测试：**

- 强制字体不可用，仍能生成可读 ASCII 标注；
- 强制标注失败，运行失败且不提交成功回执；
- 在中途写入失败时，上一轮已提交清单及其文件仍有效；
- 同目录 `mixed → solid → flat`，逐轮核对产物归属和 flat 来源哈希；
- 小尺寸 real 图的说明区边界与板体不重叠。常规测试检查标注布局和实际像素变化，另人工查看一组跨平台样张。

### 4. 先做不改变随机序列的性能优化

**修改文件：** `core/render/finish_zones.py`、`core/render/finish_render.py` 的混合着色分支。

**具体改动：**

分区侧实施前述 EDT 复用和 LUT。渲染侧首先解决**每种工艺都对整幅图计算 GGX/环境反射**的问题。

当前 `_shade_metal` 内部没有空间滤波或求导，可以只传入该工艺对应的法线与 AO：

```python
gold_col = np.zeros((H, W, 3), np.float32)

for i, fid in enumerate(METAL_IDS):
    m = labels == i
    if not m.any():
        continue

    shaded = _shade_metal(
        nx[m][:, None],
        ny[m][:, None],
        nz[m][:, None],
        REGISTRY[fid],
        ao[m][:, None],
    )
    gold_col[m] = shaded[:, 0, :]
```

这样输入仍是函数所需的二维空间形状，昂贵着色计算量从“每种工艺一次全图”降到“各自所占的像素”。

本项保持以下内容不动：

- solid 分支；
- RNG 调用顺序；
- 全幅噪声生成与标准差归一化；
- 前后面的随机序列关系。

不要为追求速度直接裁剪噪声 ROI：当前 `noise()` 按全图标准差归一化，裁剪会改变幅度和纹理。也不要直接让前后面复用同一噪声，这会改变现有图像。

**预期收益：** 减少混合模式的着色计算和分区开销。实际能否从 38 秒降到接近 13 秒，需要测量；当前不能给出保证。噪声高斯滤波可能仍是主要瓶颈。

**回归风险：** 稀疏数组的内存布局可能影响末位浮点结果，需要对比确认，不能仅凭公式相同宣称 PNG 字节一致。

**需要的测试：**

- 固定同一版本和输入，比较优化前后标签、PNG 哈希；若哈希不同，定位差异来源；
- 对整块、碎片化和稀疏金属三种夹具分别测耗时与峰值内存；
- 真实 55 mm 样例至少重复三次，分别记录分区、高度场、着色、IO 时间；
- solid 的随机调用序列及输出必须保持本轮优化前一致。

### 5. 混合路径使用统一金属边界，避免材质标签制造假沟槽

**修改文件：** `core/render/finish_render.py:render_side/_metal_height`，以及混合高度模型说明。

**问题判断：** 用户对接缝的担心有代码依据。显式分区能把同一块连续金属切开；当前对每个工艺独立求 EDT，会把材质边界当成金属外边缘。随后把高度拼接再统一求导，又会让材质高度差成为额外坡面。

法线不会数值“炸掉”——现有归一化会限制它——但可能产生很强的假沟槽、斜坡高光和 AO 暗线。自动分区按整块分配时，这个问题主要出现在显式切分的连续金属内部。

**具体改动：**

本轮建议明确采用“连续铜面上的材质与微表面比较模型”，不尝试模拟未知的选择性处理交界截面：

1. EDT 只对去掉孔的完整金属几何求一次：

```python
d_gold = _dist_mm(metal_geom, S)
```

2. 所有工艺都使用这个 `d_gold` 生成候选高度，不再把材质标签当作金属边界。
3. 将“高度 → 平滑 → 法线”的逻辑抽成小函数。
4. 混合模式下，逐工艺生成其连续的候选表面法线，再仅在该工艺标签处着色；**不对拼接后的材质高度阶跃求导**。
5. 阻焊/丝印和基础 AO 使用共同的几何参考表面，避免内部材质标签制造暗缝。
6. 逐工艺处理并释放临时高度与法线，避免同时缓存五份全图。
7. solid 分支维持原行为；回执记录新的 `heightModel`。

这里保留 HASL 的圆顶观感，但文档必须继续称其为示意增厚。不能把 `0.24 mm` 的视觉参数解释为该工厂实际镀层厚度。

**预期收益：** 材质边界保留金银铜颜色变化，连续金属内部不再因分区标签凭空形成一条几何沟槽。

**回归风险：** 这是有意改变混合画面，需要提升渲染算法版本。它也不会预测真实选择性 HASL/ENIG 接口的台阶与阴影，模型边界必须写清。

**需要的测试：**

- 一个连续矩形，一半 ENIG、一半 HASL；交界位于远离外缘的位置；
- 一条 0.2 mm 金属线被显式分区横切；
- 两块真实不连通的金属岛，确认外边缘圆顶仍存在；
- 检查内部标签边界不再让 `d_gold` 归零；
- 用“除常数高度差外完全相同”的合成材质关闭噪声测试：内部边界不应产生额外法线倾斜。该测试比只检查法线为有限数更能验证修复。

## C. 希望 Lead 在下一轮对抗性审查里核验的 3 个断言

1. **“混配判定、可见结果和最终回执使用了明确且一致的口径。”**  
   用“第二工艺完全落在孔内”“第二工艺被丝印遮住”“正背面分别只有一种、合起来有两种”“auto 被显式全部覆盖”为反例，检查 `finishesUsed`、`visibleFinishesUsed`、面积、有效工艺、水印和策略判断。重点防止只修正可见统计，却把被遮挡的分配误判为没有混配。

2. **“成功回执只引用本轮完整产物，且需要的标注确实存在。”**  
   强制字体缺失、标注失败和中途写盘失败，再执行同目录 `mixed → solid → flat`。检查上一轮结果能否继续验证、本轮是否错误提交成功、旧 zones 是否混入、flat 是否确实来自已验证的上游图片。不能以 `watermark` 字段非空代替图片证据。

3. **“提速没有偷偷改变 solid 的随机行为，接缝修复没有抹掉真实金属外缘。”**  
   对性能改动独立比较输出和耗时；对高度模型改动独立检查连续金属内部边界与真实外边界。重点防止用噪声裁剪、前后面共用纹理换取速度后仍声称保持原画面，也防止通过过度平滑把 HASL 圆顶一并消掉。
