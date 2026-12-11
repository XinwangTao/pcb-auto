r"""把产物规范化（fix-artifacts.js）从「自述通过」之后移到**失败分支之前**。

## 缺陷（实测证实，不是推断）

`run-all.ps1` 里 fix-artifacts 的调用在 L1343，而失败分支在 L1330 `continue`。
于是**任何 ok=false 的尝试，其产物从未被规范化** ——
交付出去的 PnP.csv 还是 EDA 原版：UTF-16LE + TAB + 坐标带 "mm" 后缀。
贴片机按逗号解析只读到 1 列，ERP 普遍只吃 UTF-8。

## 实测数据（分母 = 有 _run.json + PnP.csv 的 269 个产物，2026-12-08T06:4x）

| 流水线自述 | 样本 | 原始格式（UTF-16 / TAB / 带 mm） | 比例 |
|---|---|---|---|
| **ok=false** | 99 | **97** | **98.0%** |
| ok=true | 170 | 13 | 7.6% |

**98.0% vs 7.6%** —— 差异不是抽样噪声，是控制流决定的。

## 为什么这不是「反正失败了不该下单，无所谓」

三个理由：

1. **fabcheck 的警告被污染**。失败轮次的 `pnp.sep` / `pnp.encoding` 警告
   其实是「规范化没跑」，不是「产物真有缺陷」。混在一起会让人去修错的地方。
   （这正是本仓库反复记的「一条读数承载两种含义」。）
2. **失败轮次的产物是唯一可得的证据**。Mic_V3 至今每轮都 ok=false，
   要诊断它就必须看得懂它的产物。
3. **「能不能下单」的判定必须基于最终交付格式**。
   把规范化放在成功之后，等于只在已经成功时才知道格式对不对。

## 修法

把握手点提到 `if (自述失败) { ... continue }` **之前**。
规范化与「这一轮算不算通过」无关 —— 它只决定产物以什么格式落盘。
失败时仍要 `continue` 那套自愈逻辑，但产物格式必须先就位。

## 幂等

fix-artifacts 本身幂等（已规范化的文件再跑一次不产生 `[修正]`），
所以失败分支之后的成功分支再跑一次也无害。
"""
import hashlib
import io

P = 'run-all.ps1'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── ① 把规范化块从原位置摘出来 ──────────────────────────────────
OLD_BLOCK = """  # 流水线自述通过还不够 —— 立刻做独立产物校验。
  # 实测踩坑：板框 200x200 时流水线报 ok/DRC=0，但器件跨度 511x498 溢出板框、底层近乎零铜。
  # 只有产物级校验能发现这类"自述成功、实体失败"，所以让校验结果参与自愈判定。
  Log ("[$($plan.tag)] 流水线自述通过，开始独立校验") 'Green'
  # 产物格式规范化（放在独立校验之前，让校验针对**最终要交出去的文件**）。
  # 实测 EDA 自带导出有两处直接阻碍下单：
  #   TestPoints.csv 其实是 xlsx（文件头 50 4B 03 04），名字骗人，CSV 解析器和打样厂上传都会崩；
  #   PnP.csv 是 UTF-16LE + 制表符 + 坐标带 "mm" 后缀（21.935mm），贴片机解析不了。
  # 这两项不是"设计对不对"的问题，而是"能不能拿去生产"的问题，必须修。
  $fmtBad = $false
  $fxRaw = (& $nodeVerify (Join-Path $Root 'scripts\\fix-artifacts.js') $OutDir 2>&1 | Out-String)
  $fxCode = $LASTEXITCODE
  ($fxRaw -split "`n" | Where-Object { $_ -match '\\[修正\\]' }) | ForEach-Object { Log ("    " + $_.Trim()) 'DarkGray' }
  if ($fxCode -ne 0) {
    $fmtBad = $true
    Log ("[$($plan.tag)] 产物格式有问题（exit $fxCode）") 'Red'
    ($fxRaw -split "`n" | Where-Object { $_ -match '\\[问题\\]' } | Select-Object -First 8) | ForEach-Object { Log ("    " + $_.Trim()) 'DarkRed' }
  }
"""

NEW_SUCCESS = """  # 流水线自述通过还不够 —— 立刻做独立产物校验。
  # 实测踩坑：板框 200x200 时流水线报 ok/DRC=0，但器件跨度 511x498 溢出板框、底层近乎零铜。
  # 只有产物级校验能发现这类"自述成功、实体失败"，所以让校验结果参与自愈判定。
  Log ("[$($plan.tag)] 流水线自述通过，开始独立校验") 'Green'
  # 【规范化已在上面（失败分支之前）执行过】这里只读它的结果，不再重复调用。
  # 原因见那段代码的注释：把规范化放在这里会让失败轮次的产物永远不被规范化。
  $fmtBad = $script:LastFmtBad
"""

assert s.count(OLD_BLOCK) == 1, '规范化块锚点 %d' % s.count(OLD_BLOCK)
s = s.replace(OLD_BLOCK, NEW_SUCCESS)

# ── ② 在失败分支的 continue 之前插入规范化 ──────────────────────
OLD_CONT = """    continue
  }

  # 流水线自述通过还不够 —— 立刻做独立产物校验。"""
NEW_CONT = """    # ★★ 产物格式规范化必须在**这里**（失败分支的 continue 之前）执行，
    #    不能放在「自述通过」之后。
    #
    #    实测（分母 = 有 _run.json + PnP.csv 的 269 个产物，2026-12-08T06:4x）：
    #      ok=false  99 个，其中 97 个 PnP 是原始格式 = 98.0%
    #      ok=true  170 个，其中 13 个原始格式       =  7.6%
    #    差异不是抽样噪声，是控制流决定的：fix-artifacts 原来在 L1343，
    #    而这里 continue 在 L1330 —— 失败轮次永远到不了。
    #
    #    后果不只是「反正失败了不该下单」：
    #      · fabcheck 的 pnp.sep / pnp.encoding 警告其实是「规范化没跑」，
    #        不是「产物真有缺陷」—— 一条读数承载两种含义会让人去修错的地方；
    #      · 失败轮次的产物是唯一可得的诊断证据，看不懂就没法诊断
    #        （Mic_V3 至今每轮 ok=false，正是靠它的产物查问题）。
    #
    #    规范化与「这轮算不算通过」无关，只决定产物以什么格式落盘。
    #    fix-artifacts 幂等，成功分支再跑一次也无害。
    $script:LastFmtBad = $false
    try {
      $fxRaw0 = (& $nodeVerify (Join-Path $Root 'scripts\\fix-artifacts.js') $OutDir 2>&1 | Out-String)
      $fxCode0 = $LASTEXITCODE
      ($fxRaw0 -split "`n" | Where-Object { $_ -match '\\[修正\\]' }) | ForEach-Object { Log ("    格式：" + $_.Trim()) 'DarkGray' }
      if ($fxCode0 -ne 0) {
        $script:LastFmtBad = $true
        Log ("[$($plan.tag)] 产物格式有问题（exit $fxCode0）") 'DarkRed'
        ($fxRaw0 -split "`n" | Where-Object { $_ -match '\\[问题\\]' } | Select-Object -First 6) | ForEach-Object { Log ("    " + $_.Trim()) 'DarkRed' }
      }
    } catch {
      $script:LastFmtBad = $true
      Log ("[$($plan.tag)] 产物规范化异常：" + $_.Exception.Message) 'DarkRed'
    }
    continue
  }

  # 流水线自述通过还不够 —— 立刻做独立产物校验。"""

assert s.count(OLD_CONT) == 1, 'continue 锚点 %d' % s.count(OLD_CONT)
s = s.replace(OLD_CONT, NEW_CONT)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

back = io.open(P, encoding='utf-8').read()
assert back.count('fix-artifacts.js') == 2, 'fix-artifacts 调用数应为 2（失败分支 + 紧凑方案），实际 %d' % back.count('fix-artifacts.js')
assert '$script:LastFmtBad = $script:LastFmtBad' not in back
print('  ✓ 规范化已移到失败分支之前；成功分支改为读 $script:LastFmtBad')
