param(
  [Parameter(Mandatory=$true)][string]$Script,
  [string]$Json = '{}',
  [int]$TimeoutSec = 600,
  # 显式跳过锁 —— **只给「已经在锁内的人」用**（脚本内部转调）。默认必须持锁。
  [switch]$NoLock
)
# 通用 lceda-pro invoke 封装：跑脚本 + 打印 JSON
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tool-paths.ps1')

# ── EDA 单客户端互斥（2026-12-07 补）─────────────────────────────────
#
# 这个脚本是 docs/EDA-LOCK-AUDIT.md 判定表里**最危险的绕开入口**：
# 它把 `-Script` 指向的任意文件送进 EDA 执行（`--code-file`），
# 也就是说任何会话只要调它，就能在别人正在布线时插进另一个布线器。
#
# 以前它全文没有一处锁检查。现在默认必须持锁：
#   - 祖先已持锁（`PCB_AUTO_EDA_LOCK_TOKEN` 指向活进程）⇒ 直接复用，不重复抢
#     （否则 run-all → 本脚本 会自我死锁；实测白等过 900 秒）
#   - 没人在跑 ⇒ 自己抢、finally 放
#   - 别人在跑 ⇒ 等，等到超时就**拒绝执行**（不是「默默插进去」）
. (Join-Path $PSScriptRoot 'eda-lock.ps1')

$cli = Resolve-LcedaCli
$sidFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.session'
if (-not (Test-Path $sidFile)) { throw "no session file; run ensure-session first" }
$sid = (Get-Content $sidFile -Raw).Trim()

if ($NoLock) {
  # 用这个开关就是声明「调用方已在锁内」。若其实不在，就是调用方的错 —— 但要留下痕迹。
  if (-not (Test-EdaLockReentrant)) {
    Write-Warning '-NoLock 已指定，但当前既没有祖先令牌也没有本进程持锁。EDA 可能被并发驱动。'
  }
  $out = (& $cli invoke --session $sid --ext-uuid eda --code-file $Script --args $Json --timeout (($TimeoutSec+60)*1000) 2>&1 | Out-String)
  $out
  return
}

# 锁的标签要能回答「谁在驱动 EDA」，所以带上脚本名。
$lockLabel = 'run.ps1:' + (Split-Path -Leaf $Script)
[void](Enter-EdaLock -Label $lockLabel -Design $Script)
try {
  $out = (& $cli invoke --session $sid --ext-uuid eda --code-file $Script --args $Json --timeout (($TimeoutSec+60)*1000) 2>&1 | Out-String)
  $out
} finally {
  Exit-EdaLock
}
