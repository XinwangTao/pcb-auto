# eda-lock.ps1 —— PowerShell 侧的 EDA 单客户端互斥（点源使用）
#
#   . (Join-Path $PSScriptRoot 'eda-lock.ps1')
#   Enter-EdaLock -Label 'my-diag' -Design 'designs/x.json'   # reentrant
#   try { ... 驱动 EDA ... } finally { Exit-EdaLock }
#
# ── 为什么需要这个文件 ────────────────────────────────────────────
#
# EDA 专业版是**单客户端**程序：两个进程同时驱动它 → 导出挂死 + EDA 未响应
# （仓库里记过「一夜 28 个 lceda-pro 进程把端点打挂」）。
#
# `run-all.ps1` 早就持锁，但审计（docs/EDA-LOCK-AUDIT.md）确认另有 **13 个入口**
# 能直接 `lceda-pro invoke` 而完全不参与锁 —— 其中 `scripts/run.ps1` 最危险，
# 因为它可以把**任意脚本**送进 EDA。
#
# 本文件让这些入口用**同一把锁**、同一套判据，而不必各自再写一遍取锁逻辑
# （同一个问题两个答案，是这类基础设施最常见的腐坏方式）。
#
# ── 判据与 core/eda-lock.mjs / run-all.ps1 保持一致 ─────────────────
#   陈旧阈值 90 分钟；心跳每 60s；接管先 Move-Item 再删；放锁只删自己的。
# ── 可重入 ────────────────────────────────────────────────────────
#   环境变量 `PCB_AUTO_EDA_LOCK_TOKEN` 指向持有者 pid。祖先已持锁时直接复用，
#   否则会出现「包装进程持锁 → 子脚本再抢同一把锁」的自我死锁 —— 实测白等过 900 秒。

$script:EdaLockFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.pipeline.lock'
$script:EdaLockJob = $null
$script:EdaLockHeldByMe = $false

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

<#
抢锁。可重入：祖先已持锁时立即返回 $true 且不做任何写操作。

返回 $true = 你现在可以驱动 EDA（自己持锁，或继承祖先的锁）。
失败会 throw —— 抢不到锁时**不要**继续驱动 EDA。
#>
function Enter-EdaLock {
  param(
    [string]$Label = 'ps-entry',
    [string]$Design = '',
    [int]$WaitMinutes = 90
  )

  if (Test-EdaLockReentrant) { return $true }   # 祖先已在锁内

  $deadline = (Get-Date).AddMinutes($WaitMinutes)
  while ((Get-Date) -lt $deadline) {
    if (-not (Test-Path $script:EdaLockFile)) {
      try {
        $fs = [IO.File]::Open($script:EdaLockFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $w = New-Object IO.StreamWriter($fs)
        $w.WriteLine("pid=$PID")
        $w.WriteLine("start=$(Get-Date -Format o)")
        $w.WriteLine("design=$Design")
        $w.WriteLine("host=$env:COMPUTERNAME")
        $w.WriteLine("label=$Label")
        $w.WriteLine("heartbeat=$(Get-Date -Format o)")
        $w.Flush(); $w.Close(); $fs.Close()
        $script:EdaLockHeldByMe = $true
        [Environment]::SetEnvironmentVariable((Get-EdaLockTokenEnv), "$PID")
        Start-EdaLockHeartbeat
        return $true
      } catch {
        Start-Sleep -Seconds 5
        continue
      }
    }

    # 陈旧判据：pid 不在，或 mtime > 90 分钟（心跳会让活锁的 mtime 一直新鲜）
    $stale = $false
    try {
      $first = (Get-Content $script:EdaLockFile -TotalCount 1) -replace 'pid=', ''
      $holderPid = [int]$first
      if (-not (Get-Process -Id $holderPid -ErrorAction SilentlyContinue)) { $stale = $true }
    } catch { $stale = $true }
    if (Test-Path $script:EdaLockFile) {
      if (((Get-Date) - (Get-Item $script:EdaLockFile).LastWriteTime).TotalMinutes -gt 90) { $stale = $true }
    }
    if ($stale) {
      # 原子接管：先 rename 抢占，谁成功谁负责删（避免两个等待者都建出持有者）
      $quar = "$($script:EdaLockFile).stale.$PID"
      try {
        Move-Item -LiteralPath $script:EdaLockFile -Destination $quar -ErrorAction Stop
        Remove-Item -LiteralPath $quar -Force -ErrorAction SilentlyContinue
      } catch { }
      continue
    }
    Start-Sleep -Seconds 5
  }

  $holder = ''
  try { $holder = ((Get-Content $script:EdaLockFile -Raw) -replace "`r?`n", ' ').Trim() } catch { }
  throw "等 EDA 锁超时（$WaitMinutes 分钟）。别人正在驱动 EDA：$holder。不要继续驱动 EDA。"
}

# 放锁。只删自己的；不是自己的就说明并跳过（静默不删会让人以为释放失败）。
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
