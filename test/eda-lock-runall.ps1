# 行为验证 run-all.ps1 改造后的锁函数 —— 不驱动 EDA。
#
# 做法：从 run-all.ps1 里**原样抽取**锁函数那段（心跳/接管/放锁/可重入），
# 在一个隔离的临时目录里跑，只操作临时锁文件，绝不碰仓库根的真实 .pipeline.lock。
#
# 为什么必须这么测：改的是「两个会话不同时驱动 EDA」这条不变式的实现，
# 只做语法检查是不够的 —— 语法对而语义错的锁，比没有锁更危险（它会让人以为有保护）。

$ErrorActionPreference = 'Stop'
# 仓库根由「本脚本所在目录的上一级」推出 —— 不写死作者机器路径（dev-path-scan 会红）。
$repo = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$src = Get-Content -LiteralPath (Join-Path $repo 'run-all.ps1') -Raw

# 抽出锁函数区（从 $script:LockOwnerPid 到 Release-Lock 函数结束）
$startMark = '$script:LockOwnerPid = $null'
$i = $src.IndexOf($startMark)
if ($i -lt 0) { Write-Output 'EXTRACT_FAIL 找不到锁函数区起点'; exit 1 }
$endMark = '跳过放锁：锁已属于'
$j = $src.IndexOf($endMark)
if ($j -lt 0) { Write-Output 'EXTRACT_FAIL 找不到 Release-Lock 收尾'; exit 1 }
$close = $src.IndexOf("`n}", $j)
if ($close -lt 0) { Write-Output 'EXTRACT_FAIL 找不到函数收尾大括号'; exit 1 }
$block = $src.Substring($i, $close - $i + 2)

# 测试夹具需要的最小依赖
$fails = 0
function Ok($n) { Write-Output "  ok   $n" }
function Bad($n, $d) { Write-Output "  FAIL $n -- $d"; $script:fails++ }
function Assert($n, $cond, $d) { if ($cond) { Ok $n } else { Bad $n $d } }

# run-all 里的 Log 是彩色输出，这里给个哑实现
function Log($msg, $color) { }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("lockfix-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  $LockFile = Join-Path $tmp '.pipeline.lock'
  $Design = 'designs/test.json'
  $Idea = ''
  # $PID 是 PowerShell 内置只读变量（当前进程 id），正是 run-all 用的那个，不要覆盖。

  # 把抽出来的函数块 dot-source 进当前作用域
  . ([ScriptBlock]::Create($block))

  Write-Output ''
  Write-Output '=== run-all.ps1 锁函数行为验证 ==='
  Write-Output ''

  # ── 1. 空目录能抢到锁，并写出预期的键 ──
  $got = Acquire-Lock
  Assert '空目录 -> 抢到锁' ($got -eq $true) "got=$got"
  Assert '锁文件已创建' (Test-Path $LockFile)
  $txt = Get-Content -LiteralPath $LockFile -Raw
  Assert '锁含 pid=' ($txt -match 'pid=\d+') $txt
  Assert '锁含 start=' ($txt -match 'start=\d{4}-\d{2}-\d{2}T') $txt
  Assert '锁含 design=' ($txt -match 'design=') $txt
  Assert '锁含 heartbeat=（新增，供 Node 侧判据）' ($txt -match 'heartbeat=') $txt
  Assert '锁含 label=run-all（可观测）' ($txt -match 'label=run-all') $txt
  $firstLine = (Get-Content -LiteralPath $LockFile -TotalCount 1)
  Assert '第一行是 pid=（run-overnight 只读第一行）' ($firstLine -like 'pid=*') $firstLine

  # ── 2. 可重入令牌：设置了 token 就复用，不再抢 ──
  $env:PCB_AUTO_EDA_LOCK_TOKEN = "$PID"
  $re = Acquire-Lock
  Assert '★ 有祖先令牌 -> 直接复用（避免与子脚本自我死锁）' ($re -eq $true) "got=$re"

  # ── 3. 心跳：Start-LockHeartbeat 真的会刷新 mtime ──
  Start-LockHeartbeat
  $before = (Get-Item $LockFile).LastWriteTime
  # job 是 60s 一轮，等一次循环不够快；这里直接验证 Set-LockHeartbeat 这条同步路径
  Start-Sleep -Milliseconds 1100
  # 心跳前记下 heartbeat= 字段的值
  $hbBefore = ((Get-Content -LiteralPath $LockFile -ErrorAction SilentlyContinue) | Where-Object { $_ -like 'heartbeat=*' } | Select-Object -First 1)
  $pidBefore = ((Get-Content -LiteralPath $LockFile -TotalCount 1) -replace 'pid=', '')
  Set-LockHeartbeat
  $after = (Get-Item $LockFile).LastWriteTime
  Assert '★ Set-LockHeartbeat 刷新了 mtime（活锁不会被判死）' ($after -gt $before) "$before -> $after"

  # ★ 字段也必须刷新，否则 Node 侧（按 heartbeat 字段判卡死）会把在跑的构建判死。
  #   实测事故：2026-12-07T22:56+08:00 起的 run-all（pid=36008）持有 5 分钟时
  #   `eda-lock status` 报「心跳 320s 前」，而它明明活着 —— 因为第一版只 touch mtime。
  $hbAfter = ((Get-Content -LiteralPath $LockFile -ErrorAction SilentlyContinue) | Where-Object { $_ -like 'heartbeat=*' } | Select-Object -First 1)
  Assert '★ Set-LockHeartbeat 刷新了 heartbeat= 字段（Node 侧按它判卡死）' ($hbAfter -ne $hbBefore) "$hbBefore -> $hbAfter"
  # 其它字段不许被动过：pid 必须还是原来那个（重写整份文件的风险就在这里）
  $pidAfter = ((Get-Content -LiteralPath $LockFile -TotalCount 1) -replace 'pid=', '')
  Assert '★ 心跳没有改坏 pid=（只换 heartbeat 那一行）' ($pidAfter -eq $pidBefore) "$pidBefore -> $pidAfter"
  Assert '★ 心跳后仍含 start=（5 个消费方都读它）' (((Get-Content -LiteralPath $LockFile -Raw)) -match 'start=\d{4}-') ''
  Assert '★ 心跳后仍含 design=' (((Get-Content -LiteralPath $LockFile -Raw)) -match 'design=') ''
  Stop-LockHeartbeat

  # ── 4. 放锁：自己的锁能放掉 ──
  Release-Lock
  Assert '自己放锁 -> 锁文件消失' (-not (Test-Path $LockFile))

  # ── 5. 关键：不许删别人的锁 ──
  # 造一把「别人的」锁（pid 指向一个确实存在但不是本进程的进程）
  $otherPid = (Get-Process -Id $global:PID).Id  # 本进程；用一个不同的值来模拟
  $fake = "pid=999999`nstart=$(Get-Date -Format o)`ndesign=designs/other.json`n"
  Set-Content -LiteralPath $LockFile -Value $fake -NoNewline
  Release-Lock
  Assert '★ 放别人的锁 -> 锁仍在（不删别人的锁）' (Test-Path $LockFile)

  # ── 6. 关键：陈旧锁（死 pid）能被原子接管 ──
  $staleLock = "pid=999999`nstart=$(Get-Date -Format o)`ndesign=designs/dead.json`n"
  Set-Content -LiteralPath $LockFile -Value $staleLock -NoNewline
  $env:PCB_AUTO_EDA_LOCK_TOKEN = ''   # 清掉令牌，走真实抢锁路径
  Remove-Item Env:\PCB_AUTO_EDA_LOCK_TOKEN -ErrorAction SilentlyContinue
  $re2 = Acquire-Lock
  Assert '★ 死 pid 的陈旧锁 -> 能接管（否则一次崩溃永久锁死 EDA）' ($re2 -eq $true) "got=$re2"
  $now = Get-Content -LiteralPath $LockFile -Raw
  Assert '★ 接管后锁属于本进程' ($now -match ("pid=" + $PID + "\b")) $now
  Stop-LockHeartbeat
  Remove-Item Env:\PCB_AUTO_EDA_LOCK_TOKEN -ErrorAction SilentlyContinue

  # ── 7. 接管不会留下 .stale.* 垃圾 ──
  $left = @(Get-ChildItem -LiteralPath $tmp -Filter '*.stale.*' -ErrorAction SilentlyContinue)
  Assert '接管后没有留 .stale.* 残留' ($left.Count -eq 0) ("残留 " + $left.Count + " 个")
}
finally {
  try { Stop-Job * -ErrorAction SilentlyContinue } catch { }
  try { Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue } catch { }
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output ''
if ($fails -gt 0) {
  Write-Output ("✗ 行为验证失败 " + $fails + " 项 —— run-all.ps1 的锁保证不了互斥")
  exit 1
}
Write-Output '行为验证通过：抢锁 / 可重入 / 心跳 / 所有权 / 原子接管 / 无残留 全部符合预期'
exit 0
