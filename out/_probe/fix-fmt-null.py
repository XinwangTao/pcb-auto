r"""修 run-all.ps1：成功分支读 `$script:LastFmtBad` 时它是 $null ⇒ exit 2。

## 缺陷（实测确证）

本轮重跑 `Crystal_RTC_Clock`，产物是**完美的**：

```
_run.json        ok=true   drcLeafCount=0
fabcheck         exit=0  blockers=0  warnings=4
Gerber.zip       39197 B，14 个文件 / 8 个必需层齐全
BOM.xlsx / PnP.csv / Netlist.json / TestPoints.xlsx / Board.pdf / Board.step 全在
```

但 `run-all` 报：

```
终判不通过：产物格式有硬伤或未检查
退出码 2 = 没能测量（这些闸门没有读数：产物格式）
```

`_gates.independent.json` 里六个闸门有五个是 `true`，只有：

```json
"artifactsFormat": null
```

## 根因（代码级）

```
L1247  if ($envList.Count -gt 0) {              ← 失败分支
L1261    if (Test-Path $logPath) {
L1347      $script:LastFmtBad = $false          ← 唯一初始化点
L1349      fix-artifacts.js 调用（失败分支内）
         }
       }
L1367  Log '流水线自述通过，开始独立校验'          ← 成功分支起点
L1370  $fmtBad = $script:LastFmtBad             ← 读到 $null（成功分支从未初始化它）
...
L1601  if ($vf2Code -eq 0 -and $vf2Fails.Count -eq 0) {
L1639    fix-artifacts.js 调用（重试分支内）
       }
```

⇒ **成功分支里 `$script:LastFmtBad` 永远是 `$null`**，
于是 `$fmtBad = $null` → `$bestFmtBad = $null` → `$gFmt = $null`
→ `gates.artifactsFormat = null` → 三态判成「没能测量」→ **exit 2**。

而 `L1639` 的 fix-artifacts 调用在 `L1370` **之后** —— 读取点比它早，
所以那次规范化对 `$fmtBad` 没有任何贡献。

## 这是一个「假阴性」缺陷

与仓库反复强调的「读不到输入却报通过」正好相反：
这里是**读得到输入（产物完好）却报「没读到」**，后果是
**一个通过的构建被判成「没能测量」**。

exit 2 的语义是「没能测量」，人会去查环境；而真相是产物好得很。
这与 §9.31「危险方向分歧」是同一类错误的镜像：
两者都让读数与事实脱钩，只是一个偏乐观、一个偏悲观。

## 修法（最小、不动任何判据语义）

在成功分支开头**显式初始化**，并**真的跑一次 fix-artifacts**：

```powershell
# 成功分支也要有自己的规范化读数 —— 不许继承失败分支的 $null
$script:LastFmtBad = $false
try {
  $fxRawOk = (& $nodeVerify (Join-Path $Root 'scripts\fix-artifacts.js') $OutDir 2>&1 | Out-String)
  $fxCodeOk = $LASTEXITCODE
  if ($fxCodeOk -ne 0) { $script:LastFmtBad = $true; ... }
} catch { $script:LastFmtBad = $true; ... }
```

为什么不直接写 `$script:LastFmtBad = $false` 了事：
那样 `artifactsFormat` 会恒为 `true` —— **一个永真的判据不是判据**（仓库硬规矩）。
必须真的调用规范化并读它的退出码。

## 为什么必须在 L1370 之前

`$fmtBad` 在 L1370 就被读走并沿用到 `$bestFmtBad`。
任何在 L1370 之后的调用都改不了这一轮的值。
"""
import hashlib
import io

P = 'run-all.ps1'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """  Log ("[$($plan.tag)] 流水线自述通过，开始独立校验") 'Green'
  # 【规范化已在上面（失败分支之前）执行过】这里只读它的结果，不再重复调用。
  # 原因见那段代码的注释：把规范化放在这里会让失败轮次的产物永远不被规范化。
  $fmtBad = $script:LastFmtBad"""

NEW = """  Log ("[$($plan.tag)] 流水线自述通过，开始独立校验") 'Green'
  # ★★ 成功分支必须**自己**跑一次规范化并初始化 $script:LastFmtBad。
  #
  #   实测缺陷（2026-12-08T09:05，Crystal_RTC_Clock 重跑）：
  #     产物完美（ok=true / drcLeafCount=0 / fabcheck exit=0 / 14 个 Gerber 文件 8 层齐全），
  #     但终判报「产物格式有硬伤或未检查」、退出码 2「没能测量（这些闸门没有读数：产物格式）」。
  #     _gates.independent.json 里其余五个闸门全是 true，只有 artifactsFormat = null。
  #
  #   根因：$script:LastFmtBad 的**唯一**初始化点（L1347）与唯一调用点（L1349）
  #   都在**失败分支**（ok=false，$envList.Count -gt 0）里。
  #   成功分支直接读 L1370 `$fmtBad = $script:LastFmtBad` ⇒ 拿到 $null
  #   ⇒ $bestFmtBad = $null ⇒ $gFmt = $null ⇒ 三态判成「没能测量」⇒ exit 2。
  #   （L1639 另一次 fix-artifacts 调用在读取点**之后**，改不了这一轮的值。）
  #
  #   为什么不能只写一句 `$script:LastFmtBad = $false` 了事：
  #   那样 artifactsFormat 会恒为 true —— **一个永真的判据不是判据**。
  #   必须真的调用规范化、读它的退出码。
  $script:LastFmtBad = $false
  try {
    $fxRawOk = (& $nodeVerify (Join-Path $Root 'scripts\\fix-artifacts.js') $OutDir 2>&1 | Out-String)
    $fxCodeOk = $LASTEXITCODE
    ($fxRawOk -split "`n" | Where-Object { $_ -match '\\[修正\\]' }) | ForEach-Object { Log ("    格式：" + $_.Trim()) 'DarkGray' }
    if ($fxCodeOk -ne 0) {
      $script:LastFmtBad = $true
      Log ("[$($plan.tag)] 产物格式有问题（exit $fxCodeOk）") 'DarkRed'
      ($fxRawOk -split "`n" | Where-Object { $_ -match '\\[问题\\]' } | Select-Object -First 6) | ForEach-Object { Log ("    " + $_.Trim()) 'DarkRed' }
    }
  } catch {
    $script:LastFmtBad = $true
    Log ("[$($plan.tag)] 产物规范化异常：" + $_.Exception.Message) 'DarkRed'
  }
  $fmtBad = $script:LastFmtBad"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 成功分支已自行初始化 + 调用 fix-artifacts')
