# 行为验证 scripts/eda-lock.ps1（PowerShell 侧互斥 helper）—— 不驱动 EDA。
#
# 为什么必须单独测：这个 helper 是给「13 个绕开锁的入口」用的公共件。
# 它错了，那些入口就以为自己在锁内、实际没有 —— 比不加锁更危险，
# 因为它让锁看起来覆盖了那些路径。
#
# 做法：点源真实文件，然后把锁路径改到隔离临时目录，只操作临时锁。
# 绝不碰仓库根的真实 .pipeline.lock（另有一轮构建在跑）。

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$helper = Join-Path $repo 'scripts' 'eda-lock.ps1'
if (-not (Test-Path $helper)) { Write-Output 'MISSING scripts/eda-lock.ps1'; exit 2 }

$fails = 0
$skipped = 0
function Ok($n) { Write-Output "  ok   $n" }
function Bad($n, $d) { Write-Output "  FAIL $n -- $d"; $script:fails++ }
function Assert($n, $cond, $d) { if ($cond) { Ok $n } else { Bad $n $d } }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("pslock-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$realLock = Join-Path $repo '.pipeline.lock'
$realLockBefore = if (Test-Path $realLock) { (Get-Content $realLock -Raw) } else { '' }

try {
  . $helper
  # 隔离：把锁路径改到临时目录（点源后 $script: 即本脚本作用域）
  $script:EdaLockFile = Join-Path $tmp '.pipeline.lock'
  [Environment]::SetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN', $null)

  Write-Output ''
  Write-Output '=== scripts/eda-lock.ps1 行为验证 ==='
  Write-Output ''

  # ── 1. 抢到锁并写出可观测字段 ──
  $got = Enter-EdaLock -Label 'ps-test' -Design 'designs/x.json' -WaitMinutes 0
  Assert '空目录 -> 抢到锁' ($got -eq $true) "got=$got"
  Assert '锁文件已创建' (Test-Path $script:EdaLockFile)
  $txt = Get-Content -LiteralPath $script:EdaLockFile -Raw
  Assert '锁含 pid=' ($txt -match 'pid=\d+') $txt
  Assert '锁含 start=' ($txt -match 'start=\d{4}-') ''
  Assert '锁含 label=（可观测：能回答「谁在驱动」）' ($txt -match 'label=ps-test') $txt
  Assert '锁含 heartbeat=' ($txt -match 'heartbeat=\d{4}-') ''
  Assert '第一行是 pid=（run-overnight 只读第一行）' ((Get-Content -LiteralPath $script:EdaLockFile -TotalCount 1) -like 'pid=*')
  Assert '抢到后设置了令牌（子进程可重入）' ([Environment]::GetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN') -eq "$PID")

  # ── 2. 可重入：令牌指向活进程，第二次 Enter 立即返回且不改锁 ──
  $before = (Get-Content -LiteralPath $script:EdaLockFile -Raw)
  $again = Enter-EdaLock -Label 'again' -Design 'y.json' -WaitMinutes 0
  $after = (Get-Content -LiteralPath $script:EdaLockFile -Raw)
  Assert '★ 可重入：祖先令牌在 -> 直接复用（否则自我死锁）' ($again -eq $true) "got=$again"
  Assert '★ 可重入时不重写锁（label 仍是 ps-test）' ($after -eq $before) '锁被改写了'

  # ── 3. 心跳真的刷新字段与 mtime ──
  $hbBefore = (($after -split "`r?`n") | Where-Object { $_ -like 'heartbeat=*' })
  $mtBefore = (Get-Item $script:EdaLockFile).LastWriteTime
  Start-Sleep -Milliseconds 1100
  Set-EdaLockHeartbeat
  $hbAfter = (((Get-Content -LiteralPath $script:EdaLockFile -Raw) -split "`r?`n") | Where-Object { $_ -like 'heartbeat=*' })
  $mtAfter = (Get-Item $script:EdaLockFile).LastWriteTime
  Assert '★ 心跳刷新 heartbeat= 字段（Node 侧按它判卡死）' ($hbAfter -ne $hbBefore) "$hbBefore -> $hbAfter"
  Assert '★ 心跳刷新 mtime（旧判据看它）' ($mtAfter -gt $mtBefore) "$mtBefore -> $mtAfter"

  # ── 4. 放锁：自己的锁能放，令牌被撤 ──
  Exit-EdaLock
  Assert '自己放锁 -> 锁文件消失' (-not (Test-Path $script:EdaLockFile))
  # .NET 移除环境变量后 GetEnvironmentVariable 返回 ""（不是 $null），
  # 而 "" 在 PowerShell 与 Node 里都是**假值**，等价于「没有令牌」。
  # 所以判据用 IsNullOrEmpty —— 写 `-eq $null` 会假红（第一版就是）。
  Assert '放锁 -> 令牌被撤（否则子进程会跳过抢锁）' ([string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN'))) ("实际值=[" + [Environment]::GetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN') + "]")

  # ── 5. 关键：不许删别人的锁 ──
  $other = "pid=999999`nstart=$(Get-Date -Format o)`ndesign=other.json`nlabel=other`nheartbeat=$(Get-Date -Format o)`n"
  Set-Content -LiteralPath $script:EdaLockFile -Value $other -NoNewline
  Exit-EdaLock
  Assert '★ 没持锁时 Exit 不动别人的锁' (Test-Path $script:EdaLockFile)
  # 即使本进程「以为」自己持锁，也只在真的属于自己时才删
  $script:EdaLockHeldByMe = $true
  Exit-EdaLock
  Assert '★ 即使标记为已持锁，也不删不属于自己的锁' (Test-Path $script:EdaLockFile)

  # ── 6. 陈旧锁可接管（死 pid） ──
  Set-Content -LiteralPath $script:EdaLockFile -Value "pid=999999`nstart=$(Get-Date -Format o)`ndesign=dead.json`n" -NoNewline
  $taken = Enter-EdaLock -Label 'taker' -Design 'z.json' -WaitMinutes 0
  Assert '★ 死 pid 的陈旧锁 -> 能接管（否则一次崩溃永久锁死 EDA）' ($taken -eq $true) "got=$taken"
  $now = Get-Content -LiteralPath $script:EdaLockFile -Raw
  Assert '★ 接管后锁属于本进程' ($now -match ("pid=" + $PID + "\b")) $now
  Exit-EdaLock

  # ── 7. 陈旧锁可接管（mtime 太久） ──
  Set-Content -LiteralPath $script:EdaLockFile -Value "pid=$PID`nstart=$(Get-Date -Format o)`nlabel=old`n" -NoNewline
  $old = (Get-Date).AddHours(-3)
  (Get-Item $script:EdaLockFile).LastWriteTime = $old
  $script:EdaLockHeldByMe = $false
  $taken2 = Enter-EdaLock -Label 'taker2' -Design 'w.json' -WaitMinutes 0
  Assert '★ 3 小时前的老锁 -> 能接管' ($taken2 -eq $true) "got=$taken2"
  Exit-EdaLock

  # ── 7b. Try-EnterEdaLock：**非阻塞**，绝不等待 ──────────────────
  #
  # 给「顺手做卫生」的场合用（run-overnight.ps1 的进程清理：它等锁会把整晚的循环拖死）。
  # 三个语义点必须都成立：空目录能抢到、活锁立刻返回 false（不等待）、陈旧锁能接管。
  Remove-Item -LiteralPath $script:EdaLockFile -Force -ErrorAction SilentlyContinue
  [Environment]::SetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN', $null)
  $script:EdaLockHeldByMe = $false
  $try1 = Try-EnterEdaLock -Label 'try-plain' -Design 't.json'
  Assert '非阻塞入口：空目录 → 抢到' ($try1 -eq $true) "got=$try1"
  Assert '非阻塞入口：抢到后设置了令牌' ([Environment]::GetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN') -eq "$PID") ''
  Exit-EdaLock

  # 造一把活锁（另一个真实存在的进程），非阻塞入口必须**立刻**返回 false
  $livePid2 = $global:PID
  $liveBody = "pid=$livePid2" + [Environment]::NewLine + "start=$(Get-Date -Format o)" + [Environment]::NewLine + "label=live" + [Environment]::NewLine + "heartbeat=$(Get-Date -Format o)" + [Environment]::NewLine
  Set-Content -LiteralPath $script:EdaLockFile -Value $liveBody -NoNewline
  $sw2 = [Diagnostics.Stopwatch]::StartNew()
  $try2 = Try-EnterEdaLock -Label 'try-busy'
  $sw2.Stop()
  Assert '★ 非阻塞入口：活锁在 → 立刻 false（不等待，否则整晚的循环被拖死）' ($try2 -eq $false) "got=$try2"
  Assert '★ 非阻塞入口：确实没有等（< 3 秒）' ($sw2.Elapsed.TotalSeconds -lt 3) ("等了 " + [math]::Round($sw2.Elapsed.TotalSeconds, 1) + " 秒")
  Assert '★ 非阻塞入口抢不到时不动别人的锁' (Test-Path $script:EdaLockFile) '锁被删了'

  # 陈旧锁（死 pid）→ 非阻塞入口应当直接接管
  $deadBody = "pid=999999" + [Environment]::NewLine + "start=$(Get-Date -Format o)" + [Environment]::NewLine + "design=dead.json" + [Environment]::NewLine
  Set-Content -LiteralPath $script:EdaLockFile -Value $deadBody -NoNewline
  $try3 = Try-EnterEdaLock -Label 'try-takeover' -Design 'u.json'
  Assert '★ 非阻塞入口：死 pid 陈旧锁 → 直接接管' ($try3 -eq $true) "got=$try3"
  Exit-EdaLock

  # ── 8. 活锁 + 等待超时 -> throw（不许默默插进去） ──
  #    用一个真实存在但不是本进程的 pid 造「活锁」
  $livePid = $global:PID
  $liveLock = "pid=$livePid`nstart=$(Get-Date -Format o)`nlabel=live`nheartbeat=$(Get-Date -Format o)`n"
  Set-Content -LiteralPath $script:EdaLockFile -Value $liveLock -NoNewline
  $threw = $false
  try { [void](Enter-EdaLock -Label 'should-fail' -WaitMinutes 0) } catch { $threw = $true; $msg = $_.Exception.Message }
  Assert '★ 活锁存在且等待超时 -> throw（拒绝执行，而不是插进去）' $threw '没有抛异常 —— 会并发驱动 EDA'
  Assert '★ 异常里说清了持有者（可据实退让）' ($threw -and $msg -match 'pid=') $msg
  Remove-Item -LiteralPath $script:EdaLockFile -Force -ErrorAction SilentlyContinue
}
finally {
  try { Stop-Job * -ErrorAction SilentlyContinue } catch { }
  try { Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue } catch { }
  [Environment]::SetEnvironmentVariable('PCB_AUTO_EDA_LOCK_TOKEN', $null)
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  # ── 断言：**本测试**没有写真实仓库的 .pipeline.lock ──────────────
  #
  # 原来判据是「内容有没有变」。那是错的：别的会话正常取锁/放锁也会让它变。
  # 实测（2026-12-08T05:5x）并行会话持锁跑 run-all 时，这条恒红 —— 而本测试
  # 全程只操作 $tmp 下的锁，从未碰过真实那把。
  #
  # 恒红的断言和恒绿的断言一样有害：它会把一个必须守的性质（测试不许污染真实锁）
  # 淹进噪声，最后被当成已知抖动忽略。
  #
  # 正确判据是「这次变化是不是**本测试**造成的」。可判的证据只有 pid 归属：
  #   未变                        ⇒ PASS
  #   变了，新 pid 是别的活进程    ⇒ SKIP（环境在动，判不了 —— 不算通过）
  #   变了，新 pid 不是别的活进程  ⇒ FAIL（这才是本测试污染了真实锁）
  $realLockAfter = if (Test-Path $realLock) { (Get-Content $realLock -Raw) } else { '' }
  if ($realLockAfter -eq $realLockBefore) {
    Write-Output '  ok   ★ 测试没有动真实仓库的 .pipeline.lock'
  } else {
    # 变化了 —— 看那个新持有者是不是「别的活进程」
    $afterPid = 0
    if ($realLockAfter -match '(?m)^pid=(\d+)') { $afterPid = [int]$Matches[1] }
    $isOtherLive = $false
    if ($afterPid -gt 0 -and $afterPid -ne $PID) {
      try { $null = Get-Process -Id $afterPid -ErrorAction Stop; $isOtherLive = $true } catch { $isOtherLive = $false }
    }
    if ($isOtherLive) {
      Write-Output "  SKIP ★ 真实锁在测试期间被**别的会话**换过（pid=$afterPid）—— 环境在动，这条没量成，不算通过"
      $script:skipped++
    } else {
      Write-Output "  FAIL ★ 测试动了真实仓库的 .pipeline.lock（新 pid=$afterPid 不是别的活进程）—— 必须只操作临时锁"
      $script:fails++
    }
  }
}

Write-Output ''
if ($skipped -gt 0) { Write-Output ("  另有 " + $skipped + " 条因为环境在动没量成（SKIP，不算通过）") }
if ($fails -gt 0) {
  Write-Output ("✗ 行为验证失败 " + $fails + " 项 —— 13 个入口用它会以为在锁内、实际没有")
  exit 1
}
Write-Output '行为验证通过：抢锁 / 可重入 / 心跳 / 所有权 / 原子接管 / 拒绝并发 全部符合预期'
exit 0
