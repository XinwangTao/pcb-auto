$ErrorActionPreference = 'Continue'
Set-Location D:\dsh\ws\pcb-auto
$tests = @(
  @{n='board-class-gate'; p='test\board-class-gate.mjs'; a=@()},
  @{n='monotonic-ladder-gate'; p='test\monotonic-ladder-gate.mjs'; a=@()},
  @{n='monotonic-ladder-gate-selftest'; p='test\monotonic-ladder-gate.mjs'; a=@('--selftest')},
  @{n='determinism-probe-selftest'; p='test\determinism-probe.mjs'; a=@('--selftest')},
  @{n='determinism-probe-main'; p='test\determinism-probe.mjs'; a=@('--no-write','--json')},
  @{n='judgment-recall'; p='test\judgment-recall.mjs'; a=@()},
  @{n='judgment-recall-selftest'; p='test\judgment-recall.mjs'; a=@('--selftest')},
  @{n='cost-tier'; p='test\cost-tier.mjs'; a=@('--no-write')}
)
foreach($t in $tests){
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  # 10 分钟硬上限，避免某条把整轮拖死
  $p = Start-Process -FilePath node -ArgumentList (@($t.p) + $t.a) -WorkingDirectory 'D:\dsh\ws\pcb-auto' -NoNewWindow -PassThru -RedirectStandardOutput "out\_probe\integration\_out-$($t.n).txt" -RedirectStandardError "out\_probe\integration\_err-$($t.n).txt"
  if(-not $p.WaitForExit(600000)){ try { $p.Kill() } catch {} ; $code = 'TIMEOUT' } else { $code = $p.ExitCode }
  $sw.Stop()
  "MEASURE {0}`texit={1}`tsec={2:N2}" -f $t.n, $code, $sw.Elapsed.TotalSeconds | Tee-Object -FilePath out\_probe\integration\timing.txt -Append
}
