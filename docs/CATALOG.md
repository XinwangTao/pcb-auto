# 器件目录：覆盖了什么，以及"有料不等于能用"

`designs/_catalog.json` 是「一句中文想法 → 设计 JSON」这条链上**唯一可信的器件来源**。
每条都必须经 `lib_Device.getByLcscIds` 实际校验存在，否则编译器会给出一个库里查无此料的方案。

## 当前状态

| 指标 | 值 | 测于 | 怎么算的 |
|---|---|---|---|
| 目录条数 | **59** | 2026-12-06T10:50 | `len(_catalog.json.parts)` |
| 设计用到的不同料号 | 54 | 同上 | `designs/*.json` 的 `components[].lcsc` 去重 |
| **设计用料被目录覆盖** | **54 / 54 = 100%** | 同上 | 集合差 |
| 其中 `trusted: false`（无原厂/datasheet） | 2（`C9900192758`、`C2875567`） | 同上 | 字段直读 |

2026-12-06 这轮补进 6 条，全部经 EDA 实际查询确认存在（含符号与封装）：

| 料号 | 型号 | 类别 | 用途 |
|---|---|---|---|
| `C1548` | 0402CG150J500NT | Basic | 15pF C0G，晶振负载电容 |
| `C25076` | 0402WGF1000TCE | Basic | 100Ω 0402 |
| `C2934560` | ESP32-C3-WROOM-02-N4 | Extended | ESP32-C3 主控（19 脚，含 EP） |
| `C32346` | Q13FC13500004 | Basic | 32.768kHz RTC 晶振 |
| `C7519` | USBLC6-2SC6 | Extended | USB ESD 保护 |
| `C9002` | X322512MSB4SI | Basic | 12MHz 主晶振 |

补齐前是 48/54（89%），有 6 个料号被设计用到却不在目录里 ——
`audit-design.js` 会对这种情形报「未登记在 _catalog（无法校验引脚）」。

## 一个必须说清的边界：目录有料 ≠ 想法能编译

补齐之后我实测了三句想法，**全部编译失败**：

```
"做一个 12MHz 晶振板"           → ✗ 晶振 —— 需晶体 + 匹配电容
"做一个带按键输入的板子"          → ✗ 按键输入 —— 需轻触按键 + 上拉/去抖电容
"做一个 ESP32-C3 最小系统板…"     → ✗ 按键输入 / ✗ 晶振
```

**不是目录缺料**：`C9002`/`C32346` 的 `role` 含「晶振」、`tags` 含 `crystal`，
实测 `partServes(p, /晶振|振荡器|crystal|时钟源/i)` 返回 `true`；按键同理。

真正的原因是 `requirements.js` 的判据落在 **`picked`（编译器实际选中的料）** 上，
而不是整个目录：

```js
function unsupportedUnserved(u, picked) {
  const parts = [...picked].map(l => byLcscOf(l)).filter(Boolean);
  return !parts.some(p => partServes(p, u.re));   // ← picked 为空 ⇒ 必然报缺口
}
```

而 `picked` 由**配方**填充。没有哪个配方会在「纯晶振板 / 纯按键板」这种想法里选料，
于是 `picked` 为空的板子被判「点名却没装」。

已验证这不是本次改动引入的：用 `git stash` 退回改动前的目录，同样三句照样失败。

**结论**：这是**配方覆盖缺口**，不是目录覆盖缺口。两者要分开修 ——
扩目录解决的是「想用的料库里没有」；加配方解决的是「有料但没有代码路径会选它」。
`idea2design.js:1660` 早先给 TVS 加 `finish()` 修饰，就是同一类修法的先例。

## 怎么加一个新料（流程，别省步骤）

1. `lib_Device.getByLcscIds([lcsc])` 确认存在，取 `name` / `class` / `Designator` /
   `footprintName` / `otherProperty['Manufacturer']` / `['Datasheet']`
2. `lib_Symbol.getGeometry(symbolUuid, libraryUuid)` 取 `pins[]`（`pinNumber`/`pinName`/`x`/`y`/`side`）
3. 写进 `parts[]`，**必填字段**：`lcsc` `name` `class` `trusted` `designator` `role`
   `package` `tags` `netHints`；有引脚的补 `pins`（名字→编号）
4. `trusted` 只在**有原厂且有 datasheet** 时写 `true`；缺任一条就写 `false`，
   不许猜 —— 下单前要靠它做人工复核提示
5. 校验：`node scripts/audit-design.js`（应仍为 44 设计 / 2 FAIL，两个 FAIL 是
   `d10-esp32c3` 与 `d12-usbc-typec` 的 `noConnect` 未声明，与目录无关）

## 复算命令

```powershell
# 覆盖缺口
python -c "import json,glob;have={p['lcsc'] for p in json.load(open('designs/_catalog.json',encoding='utf-8'))['parts']};used=set(c['lcsc'] for f in glob.glob('designs/*.json') if '_catalog' not in f for c in (json.load(open(f,encoding='utf-8')).get('components') or []) if c.get('lcsc'));print(len(have),len(used),len(used-have),sorted(used-have))"

# 单条是否真能匹配某功能（把 re 换成 requirements.js 里的那条）
node -e "const R=require('./scripts/requirements.js');const p=R.loadCatalog().parts.find(x=>x.lcsc==='C9002');const hay=[p.name,p.role,...(p.tags||[])].filter(Boolean).join(' ');console.log(hay, /晶振|crystal/i.test(hay))"
```

## 相关

- 编译器自身的限制与闸门：[DRC-FAILURE-MODES.md](DRC-FAILURE-MODES.md)
- 交付物分类：[DELIVERABLES.md](DELIVERABLES.md)
