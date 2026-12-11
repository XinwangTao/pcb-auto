
## 9.35 · 完美的产物被判成「没能测量」：成功分支读到 `null`

### 触发：重跑 Crystal_RTC_Clock，产物好得很，却退出 2

§9.34 的结论说「12 个阻断设计里 11 个只是没重跑过」。本轮按这个结论重跑
`designs/d11-crystal-rtc.json`（`Crystal_RTC_Clock`），产物是**完美的**：

```
_run.json        ok=true   drcLeafCount=0
fabcheck         exit=0   blockers=0  warnings=0
Gerber.zip       39197 B，14 个文件 / 8 个必需层齐全
BOM.xlsx / PnP.csv / Netlist.json / TestPoints.xlsx / Board.pdf / Board.step 全在
```

但 `run-all` 报：

```
终判不通过：产物格式有硬伤或未检查
退出码 2 = 没能测量（这些闸门没有读数：产物格式）
```

`_gates.independent.json` 里六个闸门五个是 `true`，只有：

```json
"artifactsFormat": null
```

### 根因（代码级，`run-all.ps1`）

```
L1247  if ($envList.Count -gt 0) {              ← 失败分支
L1347    $script:LastFmtBad = $false            ← 唯一初始化点
L1349    fix-artifacts.js（失败分支内的调用）
       }
L1367  Log '流水线自述通过，开始独立校验'          ← 成功分支起点
L1370  $fmtBad = $script:LastFmtBad             ← 读到 $null
```

⇒ **成功分支从未初始化 `$script:LastFmtBad`**（首次尝试即成功时不经过失败分支）
⇒ `$fmtBad = $null` → `$bestFmtBad = $null` → `$gFmt = $null`
⇒ 三态判成「没能测量」⇒ **exit 2**。

另一次 `fix-artifacts` 调用在 L1639（重试分支内），也在读取点之后，改不了这一轮的值。

### 这是「读不到输入却报通过」的镜像

仓库反复强调「一个在读不到输入时保持沉默的检查，不是检查」。
这里是**同一类错误的另一个方向**：

| 方向 | 表现 | 后果 |
|---|---|---|
| 原版（已修多次） | 读不到输入，却报「通过」 | 不合格的东西被放行 |
| **本缺陷** | **读得到输入（产物完好），却报「没读到」** | **一个通过的构建被判成「没能测量」** |

`exit 2` 的语义是「没能测量」，人会去查环境；
而真相是产物好得很、只是成功分支没初始化那个变量。
**两个方向都让读数与事实脱钩。**

### 修法

成功分支**自己**跑一次规范化并初始化：

```powershell
$script:LastFmtBad = $false
try {
  $fxRawOk = (& $nodeVerify (Join-Path $Root 'scripts\fix-artifacts.js') $OutDir 2>&1 | Out-String)
  $fxCodeOk = $LASTEXITCODE
  if ($fxCodeOk -ne 0) { $script:LastFmtBad = $true; ... }
} catch { $script:LastFmtBad = $true; ... }
$fmtBad = $script:LastFmtBad
```

**为什么不只写 `$script:LastFmtBad = $false` 了事**：
那样 `artifactsFormat` 会恒为 `true` —— **一个永真的判据不是判据**。
必须真的调用规范化、读它的退出码。

### 实测对比（同一设计 `d11-crystal-rtc.json`，同一天）

| 产物 | 时刻 | `run-all` 退出码 | `artifactsFormat` | `fabcheck` | 叶子 |
|---|---|---|---|---|---|
| `-20261126-085027` | 11-26 | — | `null` | — | 78 |
| **`-20261208-085515`** | **09:05** | **2（没能测量）** | **`null`** | exit 0 | 0 |
| **`-20261208-091815`** | **09:18** | **0（六道闸门都测过且通过）** | **`true`** | **exit 0** | **0** |

修复后 `_gates.independent.json`：

```json
"finalOk": true, "exitCode": 0,
"gates": {"pipelineSelfOk":true,"verifyArtifacts":true,"drcIndependent":true,
          "fabcheck":true,"artifactsFormat":true,"deliverableDocs":true}
```

`fabcheck exit=0、blockers=0、warnings=0`。

**这是本轮唯一一次实测证明「重跑就能过」**（§9.34 只有推断）。

### 一个必须记录的判据冲突

`test/artifact-normalize-order.mjs` 的判据③ 原来是：

> ③ 成功分支不重复对 `$OutDir` 调规范化（改读上一次结果）

理由写着「跑两遍无害（幂等），但会掩盖逻辑」。

**这个前提被实测证伪了**：不跑那一遍，成功分支就没有自己的读数。
「跑两遍会掩盖逻辑」——它掩盖的正是这个 `$null` 缺陷。

因此判据③ 拆成两条，**比原来更严**：

| # | 新判据 |
|---|---|
| ③a | 成功分支**必须自己**调用一次 `fix-artifacts`（不许继承失败分支的 `null`） |
| ③b | 那次调用**必须读退出码并影响 `$fmtBad`**（不许假调用） |

原来的判据**无法区分**「不调用（读到 null）」与「调用了但不看结果」——
两者在原判据下都是「成功分支内无重复调用 ⇒ PASS」。
新判据两者都要红。

### 第 93 道闸门 `test/fmt-null-gate.mjs`

| # | 判据 |
|---|---|
| ① | 能定位成功分支起点；能定位读取点 `$fmtBad = $script:LastFmtBad`（**剔注释后**） |
| ①b | 成功分支在读取点**之前**初始化 `$script:LastFmtBad` |
| ② | 初始化与读取点**之间必须真的调用** `fix-artifacts.js`（防永真判据） |
| ③ | 剔注释后定位到的读取点必须落在真代码上（注释里的示例代码会冒充代码） |
| ④ | `run-all.ps1` **修改后**构建的产物里 `artifactsFormat` 不许是 `null`（历史豁免） |

判据④ 的分界锚在 **`run-all.ps1` 的 mtime**，不是 `pipeline3.js` ——
**缺陷在哪个文件，分界就锚在哪个文件**。我最初锚错了，导致把修复前的产物
判成修复后的违反，闸门永久红。

实测：262 个带 `_gates.independent.json` 的产物里，**109 个 `artifactsFormat=null` = 41.6%**，
全部是 `run-all.ps1` 修改前构建的（缺陷的历史规模）。

反向证明 4 处注入全部按预期。

### 一个教训：注释里的代码会冒充代码

写闸门时我用了 `/\$fmtBad\s*=\s*\$script:LastFmtBad/` 去找读取点，
结果**先命中了注释里的示例**（`# 成功分支直接读 L1370 \`$fmtBad = ...\``），
`readLine` 被钉在 21 行之前，判据① 假红。

这与 `test/drill-semantics.mjs` 判据① 踩过的坑是同一个
（`/dropRedundantDrill\(dir\)/` 同时匹配函数定义行，导致「只定义不调用」也判 true）。

**修法：扫描前剔掉注释行。** 本闸门现在剔，并把这个必要性写进输出。

### 这一轮改了什么、没改什么

**改了**：
- `run-all.ps1` 成功分支自己初始化 + 调用 `fix-artifacts`（修 `artifactsFormat=null`）
- `test/artifact-normalize-order.mjs` 判据③ → ③a + ③b（口径变更留痕）
- `test/fab-ok-rate.mjs` 加同名分组有效性核查（判据⑦）
- 新增闸门 `test/fmt-null-gate.mjs`

**没改**：`pipeline3.js` 一行未动；其余 10 个「旧代码·未测」设计未重跑。

### 客观状态

- `Crystal_RTC_Clock`：**实测可下单**（`run-all` exit 0、`fabcheck` exit 0、0 阻断 0 警告）
- 闸门 92 → 93；28 道全 PASS
- 109 个历史产物 `artifactsFormat=null`（修改前构建，已豁免但如实报出）
- **其余 10 个阻断设计仍未重跑**

### 复算

```powershell
node test/fmt-null-gate.mjs                   PASS
python out/_probe/prove-fmt-null.py           4 处注入全抓
node test/artifact-normalize-order.mjs        PASS（③a + ③b）
node cli/pcb.mjs eda-lock run --label x -- pwsh -NoProfile -File .\run-all.ps1 -Design designs\d11-crystal-rtc.json
node scripts/fabcheck.js out/Crystal_RTC_Clock-20261208-091815    # exit 0
```
