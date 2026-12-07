# eda-lock.ps1 —— PowerShell 侧的 EDA 单客户端互斥（点源使用）
#
#   . (Join-Path $PSScriptRoot 'eda-lock.ps1')
#   [void](Enter-EdaLock -Label 'my-diag' -Design 'designs/x.json')   # 会等，抢不到就 throw
#   try { ... 驱动 EDA ... } finally { Exit-EdaLock }
#
#   # 顺手做卫生的场合（绝不能排队等，否则把整晚的循环拖死）：
#   if (Try-EnterEdaLock -Label 'overnight-cleanup') { try { ... } finally { Exit-EdaLock } }
#
# ── 为什么需要这个文件 ────────────────────────────────────────────
#
# EDA 专业版是**单客户端**程序：两个进程同时驱动它 → 导出挂死 + EDA 未响应
# （仓库里记过「一夜 28 个 lceda-pro 进程把端点打挂」）。
#
# `run-all.ps1` 早就持锁，但审计（docs/EDA-LOCK-AUDIT.md）确认另有 13 个入口
# 能直接 `lceda-pro invoke` 而完全不参与锁。本文件让那些入口用**同一把锁**、
# 同一套判据，而不必各自再写一遍取锁逻辑 ——
# **同一个问题两个答案，是这类基础设施最常见的腐坏方式。**
# （`run-overnight.ps1` 原来就有一份自己的实现：放锁不校验所有权、判旧缺 mtime 口径。）
#
# ── 判据与 core/eda-lock.mjs / run-all.ps1 保持一致 ─────────────────
#   陈旧阈值 90 分钟；心跳每 60s；接管先 Move-Item 再删；放锁只删自己的。
# ── 可重入 ────────────────────────────────────────────────────────
#   环境变量 `PCB_AUTO_EDA_LOCK_TOKEN` 指向持有者 pid。祖先已持锁时直接复用，
#   否则会出现「包装进程持锁 → 子脚本再抢同一把锁」的自我死锁 —— 实测白等过 900 秒，
#   而报错是「别的会话在跑同一仓库」这句看起来完全合理的话。

$script:EdaLockFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.pipeline.lock'
$script:EdaLockJob = $null
$script:EdaLockHeldByMe = $false
# 与 core/eda-lock.mjs 的 DEFAULT_STALE_MS 同一个数（90 分钟）。
# 两处硬编码同一个数字是有意的：这个文件是「另一个语言里的同一套判据」，
# 由 test/eda-lock-gate.mjs 断言两边一致，改一边不改另一边会红。
$script:EdaLockStaleMinutes = 90

function Get-EdaLockTokenEnv { 'PCB_AUTO_EDA_LOCK_TOKEN' }

# 令牌指向的进程是否还活着（活 = 祖先仍在锁内，可重入）。
function Test-EdaLockReentrant {
  $tok = [Environment]::GetEnvironmentVariable((Get-EdaLockTokenEnv))
  if (-not $tok) { return $false }
  $tokPid = 0
  if (-not [int]::TryParse($tok, [ref]$tokPid)) { return $false }
  if ($tokPid -le 0) { return $false }
  # 令牌指向的就是本进程 ⇒ 已经持锁
  if ($tokPid -eq $PID) { return $true }
  return [bool](Get-Process -Id $tokPid -ErrorAction SilentlyContinue)
}

function Test-EdaLockIsMine {
  if (-not (Test-Path $script:EdaLockFile)) { return $false }
  try {
    $first = (Get-Content $script:EdaLockFile -TotalCount 1 -ErrorAction Stop) -replace 'pid=', ''
    return ([int]$first -eq $PID)
  } catch { return $false }
}

# 这把锁现在是不是**可安全接管**的（持有者已死，或 mtime 早于 90 分钟）。
# 与 core/eda-lock.mjs 的 assess() 同序：先判 pid 存活，再判 mtime 兜底。
function Test-EdaLockStale {
  if (-not (Test-Path $script:EdaLockFile)) { return $false }
  try {
    $first = (Get-Content $script:EdaLockFile -TotalCount 1 -ErrorAction Stop) -replace 'pid=', ''
    $holderPid = [int]$first
    <#
     * **只有「本进程确实持有着」才不判陈旧。**
     *
     * 第一版写的是 `if ($holderPid -eq $PID) { return $false }` —— 判错了对象：
     * 锁文件里写着自己的 pid，不等于自己持有它（PID 会被回收复用，
     * 也可能是上一次运行留下的同 pid 文件）。
     * 后果实测：一条「自己 pid + mtime 3 小时前的老锁应能接管」的断言变成
     * 永远不可接管，`Enter-EdaLock` 按默认 90 分钟一直等 —— 测试**挂住**而不是失败。
     #>
    if ($holderPid -eq $PID -and $script:EdaLockHeldByMe) { return $false }
    if (-not (Get-Process -Id $holderPid -ErrorAction SilentlyContinue)) { return $true }
  } catch {
    # 读不动 = 文件坏了/正在被写。不判陈旧（宁可多等，也不要在半个文件上做决定）。
    return $false
  }
  try {
    $age = (Get-Date) - (Get-Item $script:EdaLockFile).LastWriteTime
    if ($age.TotalMinutes -gt $script:EdaLockStaleMinutes) { return $true }
  } catch { }
  return $false
}

function Set-EdaLockHeartbeat {
  try {
    if (-not (Test-Path $script:EdaLockFile)) { return }
    if (-not (Test-EdaLockIsMine)) { return }   # 不是自己的锁就不续命
    $now = (Get-Date -Format o)
    $lines = @(Get-Content -LiteralPath $script:EdaLockFile -ErrorAction Stop)
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -like 'heartbeat=*') { $lines[$i] = "heartbeat=$now"; break }
    }
    Set-Content -LiteralPath $script:EdaLockFile -Value ($lines -join [Environment]::NewLine) -NoNewline -ErrorAction Stop
    (Get-Item $script:EdaLockFile).LastWriteTime = Get-Date
  } catch { }
}

function Start-EdaLockHeartbeat {
  if ($script:EdaLockJob) { return }
  $lock = $script:EdaLockFile
  $me = $PID
  # 独立 job 做心跳：主线程在等 invoke，没法自己定时。
  # 心跳失败不许让抢锁失败（退回 mtime 判据即可，那是改造前的行为）。
  try {
    $script:EdaLockJob = Start-Job -ScriptBlock {
      param($f, $ownerPid)
      while ($true) {
        try {
          if (-not (Test-Path $f)) { break }
          $first = (Get-Content $f -TotalCount 1 -ErrorAction SilentlyContinue) -replace 'pid=', ''
          if ([int]$first -ne $ownerPid) { break }   # 锁被接管了，停止续命
          $now = (Get-Date -Format o)
          $lines = @(Get-Content $f -ErrorAction SilentlyContinue)
          for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -like 'heartbeat=*') { $lines[$i] = "heartbeat=$now"; break }
          }
          Set-Content -LiteralPath $f -Value ($lines -join [Environment]::NewLine) -NoNewline -ErrorAction SilentlyContinue
          (Get-Item $f).LastWriteTime = Get-Date
        } catch { }
        Start-Sleep -Seconds 60
      }
    } -ArgumentList $lock, $me
  } catch { $script:EdaLockJob = $null }
}

function Stop-EdaLockHeartbeat {
  if ($script:EdaLockJob) {
    try { Stop-Job $script:EdaLockJob -ErrorAction SilentlyContinue } catch { }
    try { Remove-Job $script:EdaLockJob -Force -ErrorAction SilentlyContinue } catch { }
    $script:EdaLockJob = $null
  }
}

# 抢到之后的收尾（建文件已在外面完成）：记状态、广播令牌、起心跳。
function Complete-EdaLockAcquire {
  $script:EdaLockHeldByMe = $true
  [Environment]::SetEnvironmentVariable((Get-EdaLockTokenEnv), "$PID")
  Start-EdaLockHeartbeat
}

# 原子创建锁文件。成功返回 $true；已存在返回 $false（不抛）。
function New-EdaLockFile {
  param([string]$Label, [string]$Design)
  try {
    $fs = [IO.File]::Open($script:EdaLockFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
      $w = New-Object IO.StreamWriter($fs)
      try {
        $w.WriteLine("pid=$PID")
        $w.WriteLine("start=$(Get-Date -Format o)")
        $w.WriteLine("design=$Design")
        $w.WriteLine("host=$env:COMPUTERNAME")
        $w.WriteLine("label=$Label")
        $w.WriteLine("cmd=$Label")
        $w.WriteLine("heartbeat=$(Get-Date -Format o)")
        $w.Flush()
      } finally { $w.Close() }
    } finally { $fs.Close() }
    return $true
  } catch {
    return $false
  }
}

# 原子接管一把已判陈旧的锁。
# 先 rename 抢占：rename 只有一个进程能成功，谁成功谁负责删 ——
# 「先判后删」会让两个等待者都判陈旧、都删、都建 ⇒ 两个持有者。
function Invoke-EdaLockTakeover {
  $quar = "$($script:EdaLockFile).stale.$PID"
  try {
    Move-Item -LiteralPath $script:EdaLockFile -Destination $quar -ErrorAction Stop
  } catch {
    return $false   # 别人先抢到了（ENOENT/EPERM），回到循环重读
  }
  Remove-Item -LiteralPath $quar -Force -ErrorAction SilentlyContinue
  return $true
}

<#
单次尝试，**绝不等待**：抢到返回 $true，否则 $false。
给「顺手做卫生」这种绝不能排队的场合用（`run-overnight.ps1` 的进程清理：
这个函数等锁会把整晚的循环拖死）。
#>
function Try-EnterEdaLock {
  param([string]$Label = 'ps-try', [string]$Design = '')

  if (Test-EdaLockReentrant) { return $true }   # 祖先已在锁内

  if (-not (Test-Path $script:EdaLockFile)) {
    if (New-EdaLockFile -Label $Label -Design $Design) {
      Complete-EdaLockAcquire
      return $true
    }
    # CreateNew 失败但文件又不见了（竞争者建了又删）—— 再来一次，仍不等待
    if (New-EdaLockFile -Label $Label -Design $Design) {
      Complete-EdaLockAcquire
      return $true
    }
    return $false
  }

  if (Test-EdaLockStale) {
    if (Invoke-EdaLockTakeover) {
      if (New-EdaLockFile -Label $Label -Design $Design) {
        Complete-EdaLockAcquire
        return $true
      }
    }
  }
  return $false
}

<#
抢锁，**会等**（默认最多 90 分钟）。可重入：祖先已持锁时立即返回 $true 且不做任何写操作。
失败会 throw —— 抢不到锁时**不要**继续驱动 EDA。

返回 $true = 你现在可以驱动 EDA（自己持锁，或继承祖先的锁）。
#>
function Enter-EdaLock {
  param(
    [string]$Label = 'ps-entry',
    [string]$Design = '',
    [int]$WaitMinutes = 90
  )

  if (Test-EdaLockReentrant) { return $true }   # 祖先已在锁内

  <#
   * **至少尝试一次，再决定要不要继续等。**
   *
   * 第一版是 `while ((Get-Date) -lt $deadline)`，于是 `-WaitMinutes 0` 时
   * deadline 就是「现在」，而下一行取时间已经晚于它 ⇒ 循环体一次都不进 ⇒
   * 直接 throw。本该是「不等待、试一次」，实际变成「不尝试、直接失败」。
   * 行为测试第一条用例立刻从 PASS 变 throw，就是它抓到的。
   #>
  $deadline = (Get-Date).AddMinutes($WaitMinutes)
  while ($true) {
    if (Try-EnterEdaLock -Label $Label -Design $Design) { return $true }
    if ((Get-Date) -ge $deadline) { break }
    Start-Sleep -Seconds 5
  }

  $holder = ''
  try { $holder = ((Get-Content $script:EdaLockFile -Raw) -replace "`r?`n", ' ').Trim() } catch { }
  throw "等 EDA 锁超时（$WaitMinutes 分钟）。别人正在驱动 EDA：$holder。不要继续驱动 EDA。"
}

# 放锁。**只删自己的**；不是自己的就跳过（静默不删会让人以为释放失败，
# 而不校验所有权地删会删掉接管者的锁 ⇒ 第三个进程又能抢到）。
function Exit-EdaLock {
  Stop-EdaLockHeartbeat
  if (-not $script:EdaLockHeldByMe) { return }
  $script:EdaLockHeldByMe = $false
  if (Test-EdaLockIsMine) {
    Remove-Item -LiteralPath $script:EdaLockFile -Force -ErrorAction SilentlyContinue
    if ([Environment]::GetEnvironmentVariable((Get-EdaLockTokenEnv)) -eq "$PID") {
      [Environment]::SetEnvironmentVariable((Get-EdaLockTokenEnv), $null)
    }
  }
}
