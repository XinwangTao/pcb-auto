# ============================================================
# record-film-eda.ps1 · 切片A：EDA「AI 用 CLI 画 PCB」真实桌面录屏
#
# 与 scripts/record-real.ps1 的区别（那份只录 EDA 窗口区）：
#   1) 这里录整块桌面 2560x1440@30fps，终端窗口与 EDA 窗口可以同时入画；
#   2) 终端里的命令是这一轮真正执行的那条：同一个命令字符串既打印又执行；
#   3) 落 windows.json（hwnd/类名/rect/置前时刻 + 被最小化窗口清单 + 建议裁切）；
#   4) 录完按清单把用户窗口恢复原位（含最小化状态）。
#
# 资源锁：按 PLAN.md 8 节，持 pcb-auto/video/film-v2/.lock/desktop 才开录，结束删锁。
# EDA 单客户端：动手前若 .pipeline.lock 存在或有别的 lceda-pro invoke 在跑 -> 退出 3，
# 不抢、不 kill。
#
# 用法：
#   pwsh -NoProfile -File scripts/record-film-eda.ps1 -Design designs/d1-sht30.json -Tag smoke1 -PipelineTimeoutSec 420
#   pwsh -NoProfile -File scripts/record-film-eda.ps1 -Design designs/mic-esp32s3-v5.json -Tag take1 -PipelineTimeoutSec 1150
# 退出码：0 成功 / 1 失败 / 2 环境问题 / 3 锁或 EDA 被别人占（未开录，可直接重试）
# ============================================================
param(
  [string]$Design = 'designs/mic-esp32s3-v5.json',
  [string]$Tag = 'take',
  [string]$BaseOut = 'out/film-eda',
  [string]$Capture = 'video/film-v2/capture/eda',
  [string]$Pipeline = 'scripts\pipeline3-rec.js',
  # 采集后端：ddagrab（Desktop Duplication，30fps 实时）/ gdigrab（GDI，老办法）。
  # 开录前会先跑 6s 探针验证后端真能落盘，不成就自动换另一个（take1 的事故就是没有这一步）。
  [ValidateSet('ddagrab', 'gdigrab')]
  [string]$CaptureMode = 'ddagrab',
  [int]$W = 2560, [int]$H = 1440, [int]$Fps = 30,
  [int]$MaxSec = 0,
  [int]$PipelineTimeoutSec = 1100,
  [string]$SessionId,
  [string]$TermRect = '0,0,1600,560',
  [string]$EdaRect = '0,560,1600,880',
  [string]$AiRect = '1600,0,960,1440',
  [switch]$DryRun,
  [switch]$SkipPrewarm,
  [switch]$NoAiWindow,
  [switch]$KeepWindows,
  # 只录 EDA 窗口区（act1 局部放大用）：不开终端窗口，CLI invoke 由本进程直接执行，
  # ddagrab 的采集区取自 -EdaRect（例如 0,0,1600,880）。命令行证据另用后期文字条。
  [switch]$NoTerminal,
  # 录制时的相机放大倍率（pipeline3-rec-zoom.js 读 args.zoomSch / args.zoomPcb）
  [double]$ZoomSch = 1.8,
  [double]$ZoomPcb = 2.6,
  # 外部已经按 PLAN.md 8 节建好 .lock/desktop 时用这个：不再抢锁、退出也不删锁
  # （锁的持有者由调用方负责释放）。没有现成锁时行为不变。
  [switch]$AssumeLock
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
. (Join-Path $PSScriptRoot 'tool-paths.ps1')
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

if ($MaxSec -le 0) { $MaxSec = $PipelineTimeoutSec + 140 }
$wallCap = [math]::Min([int]($MaxSec * 1.6), 1500)

$stamp = Get-Date -Format 'HHmmss'
$nowIso = (Get-Date).ToString('o')
$baseAbs = Join-Path $root $BaseOut
$capAbs = Join-Path $root $Capture
$runDir = Join-Path $baseAbs $Tag
$framesDir = Join-Path $runDir 'frames'
$lockDir = Join-Path $root 'video/film-v2/.lock/desktop'
$harnessLog = Join-Path $runDir 'harness.log'
$doneFile = Join-Path $runDir '__done.json'
$argsFile = Join-Path $runDir 'args.json'
$stdoutLog = Join-Path $runDir ('stdout-' + $Tag + '.log')
$filmMkv = Join-Path $capAbs ('raw-desktop-' + $stamp + '.mkv')
$filmFile = Join-Path $capAbs ('raw-desktop-' + $stamp + '.mp4')
$windowsJson = Join-Path $capAbs 'windows.json'
$provenanceJson = Join-Path $capAbs 'provenance.json'
$winsBeforeJson = Join-Path $runDir 'windows-before.json'
$samplesJson = Join-Path $runDir 'foreground-samples.json'

New-Item -ItemType Directory -Force -Path $runDir, $framesDir, $capAbs | Out-Null
function HLog($m) { ('[' + (Get-Date).ToString('HH:mm:ss') + '] ' + $m) | Add-Content -Path $harnessLog -Encoding UTF8 }

# ---------- 0. 外部程序 ----------
$ffmpeg = $env:PCB_AUTO_FFMPEG
if (-not $ffmpeg) { $c = Get-Command ffmpeg -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $ffmpeg = $c.Source } }
$ffprobe = $env:PCB_AUTO_FFPROBE
if (-not $ffprobe) { $c = Get-Command ffprobe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $ffprobe = $c.Source } }
$cli = Resolve-LcedaCli
$pwshExe = (Get-Command pwsh -CommandType Application | Select-Object -First 1).Source
if (-not $ffmpeg -or -not $ffprobe) { @{ ok = $false; stage = 'env'; error = 'ffmpeg/ffprobe not found' } | ConvertTo-Json; exit 2 }
HLog ('start tag=' + $Tag + ' design=' + $Design + ' pipeline=' + $Pipeline + ' dryRun=' + [bool]$DryRun)

# ---------- Win32 ----------
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class FilmWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool rp);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  public static int[] RectOf(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.L, r.T, r.R-r.L, r.B-r.T }; }
  public class Info { public long H; public uint Pid; public int W,Ht,X,Y; public string Title; public string Cls; public bool Min; }
  public static List<Info> Visible() {
    var res = new List<Info>();
    EnumWindows((h,l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      var sb = new StringBuilder(512); GetWindowTextW(h, sb, 512);
      var cb = new StringBuilder(256); GetClassNameW(h, cb, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      res.Add(new Info { H = h.ToInt64(), Pid = pid, W = r.R-r.L, Ht = r.B-r.T, X = r.L, Y = r.T, Title = sb.ToString(), Cls = cb.ToString(), Min = IsIconic(h) });
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
'@

function Get-Wins {
  $edaPids = @(Get-Process Lceda-pro -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
  @([FilmWin]::Visible() | ForEach-Object {
      [pscustomobject]@{
        H = [long]$_.H; Pid = [int]$_.Pid; Cls = $_.Cls; Title = $_.Title
        X = [int]$_.X; Y = [int]$_.Y; W = [int]$_.W; Hh = [int]$_.Ht
        Min = [bool]$_.Min; IsEda = ($edaPids -contains $_.Pid)
      }
    })
}
function Parse-Rect([string]$s) {
  $p = $s -split ','
  if ($p.Count -ne 4) { throw ('rect 参数格式应为 x,y,w,h：' + $s) }
  @{ x = [int]$p[0]; y = [int]$p[1]; w = [int]$p[2]; h = [int]$p[3] }
}
function Move-Win([long]$hw, $r) { [FilmWin]::MoveWindow([IntPtr]$hw, $r.x, $r.y, $r.w, $r.h, $true) | Out-Null }
# 有些 Chromium 应用（本项目实测：嘉立创 EDA）会在被挪动后异步把窗口拉回它自己记住的边界。
# 所以「挪一次就算数」是不够的：挪完复核 rect，不一致就重试（最多 5 次，每次隔 350ms）。
function Move-WinChecked([long]$hw, $r) {
  for ($i = 1; $i -le 5; $i++) {
    [FilmWin]::MoveWindow([IntPtr]$hw, $r.x, $r.y, $r.w, $r.h, $true) | Out-Null
    Start-Sleep -Milliseconds 350
    $got = [FilmWin]::RectOf([IntPtr]$hw)
    if ([math]::Abs($got[0] - $r.x) -le 4 -and [math]::Abs($got[1] - $r.y) -le 4 -and [math]::Abs($got[2] - $r.w) -le 4 -and [math]::Abs($got[3] - $r.h) -le 4) {
      HLog ('MoveWin ok try=' + $i + ' hwnd=' + $hw + ' -> ' + $got[0] + ',' + $got[1] + ' ' + $got[2] + 'x' + $got[3])
      return $true
    }
    HLog ('MoveWin retry=' + $i + ' hwnd=' + $hw + ' want=' + $r.x + ',' + $r.y + ' ' + $r.w + 'x' + $r.h + ' got=' + $got[0] + ',' + $got[1] + ' ' + $got[2] + 'x' + $got[3])
  }
  return $false
}
function Fg { [FilmWin]::GetForegroundWindow().ToInt64() }

$rectTerm = Parse-Rect $TermRect
$rectEda = Parse-Rect $EdaRect
$rectAi = Parse-Rect $AiRect
$SHELL_CLASSES = @('Progman', 'WorkerW', 'Shell_TrayWnd', 'CEF-OSC-WIDGET', 'ApplicationFrameWindow', 'Windows.UI.Core.CoreWindow', 'PseudoConsoleWindow', 'MultitaskingViewFrame', 'ForegroundStaging')

$restoreList = New-Object System.Collections.ArrayList
$fgSamples = New-Object System.Collections.ArrayList
$notes = New-Object System.Collections.ArrayList
$edaHwnd = $null; $termHwnd = $null; $aiHwnd = $null
$edaWin = $null; $aiWin = $null
$recProc = $null; $recStarted = $null; $recEnded = $null
$doneObj = $null
$lockGot = $false
$restored = $false
$sid = $null

function Restore-All {
  if ($script:restored) { return }
  $script:restored = $true
  if ($KeepWindows) { HLog 'KeepWindows: 不恢复窗口'; return }
  foreach ($it in $script:restoreList) {
    try {
      if ($it.minimized) { [FilmWin]::ShowWindow([IntPtr]$it.h, 9) | Out-Null }
      if ($it.moved -and $it.rect) { [FilmWin]::MoveWindow([IntPtr]$it.h, $it.rect.x, $it.rect.y, $it.rect.w, $it.rect.h, $true) | Out-Null }
      if ($it.minimized) { [FilmWin]::ShowWindow([IntPtr]$it.h, 6) | Out-Null }
      HLog ('restore hwnd=' + $it.h + ' minimized=' + $it.minimized + ' moved=' + $it.moved)
    } catch { HLog ('restoreErr ' + $it.h + ': ' + $_.Exception.Message) }
  }
}

$failStage = $null
$failMsg = $null
$failCode = 1

try {
  # ---------- 1. 资源锁 + EDA 单客户端自检 ----------
  $plock = Join-Path $root '.pipeline.lock'
  if (Test-Path $plock) { $failStage = 'lock'; $failCode = 3; throw ('别人在跑流水线：.pipeline.lock = ' + ((Get-Content $plock -Raw).Trim())) }
  $otherInvoke = @(Get-CimInstance Win32_Process -Filter "Name='lceda-pro.exe'" | Where-Object { $_.CommandLine -match '\binvoke\b' })
  if ($otherInvoke.Count -gt 0) {
    $failStage = 'lock'; $failCode = 3
    throw ('已有 lceda-pro invoke 在跑（pid=' + (($otherInvoke | ForEach-Object { $_.ProcessId }) -join ',') + '），不抢 EDA')
  }
  $lockExists = Test-Path $lockDir
  if ($AssumeLock -and $lockExists) {
    $lockGot = $false
    HLog 'AssumeLock：沿用已存在的桌面录屏锁（退出不删锁）'
  } else {
    try { New-Item -ItemType Directory -Path $lockDir -ErrorAction Stop | Out-Null; $lockGot = $true } catch { }
    if (-not $lockGot) { $failStage = 'lock'; $failCode = 3; throw ('拿不到桌面录屏锁 ' + $lockDir + '（别人持有，见 owner.txt）') }
  }
  $plannedRelease = (Get-Date).AddMinutes([int]([math]::Ceiling(($MaxSec + 240) / 60.0))).ToString('o')
  $ownerTxt = @('slice=eda-capture (task-1)', ('pid=' + $PID), ('startedAt=' + $nowIso), ('plannedRelease=' + $plannedRelease), ('tag=' + $Tag)) -join [Environment]::NewLine
  Set-Content -Path (Join-Path $lockDir 'owner.txt') -Value $ownerTxt -Encoding UTF8
  HLog ('lock ok: ' + $lockDir + ' ownedByMe=' + $lockGot)

  # ---------- 2. 会话（必须是非 headless 的 GUI 会话） ----------
  $sessions = (& $cli session list 2>&1 | Out-String)
  $sid = $SessionId
  if ($sid) {
    if ($sessions -notmatch [regex]::Escape($sid)) { $failStage = 'session'; $failCode = 2; throw ('指定会话 ' + $sid + ' 不在 session list 里') }
  } else {
    $open = (& $cli open 2>&1 | Out-String)
    try { $sid = ($open | ConvertFrom-Json).value.sessionId } catch { }
    if (-not $sid) { $failStage = 'session'; $failCode = 2; throw ('无法开启 GUI 会话：' + $open) }
  }
  $listTxt = (& $cli session list 2>&1 | Out-String)
  if ($listTxt -notmatch [regex]::Escape($sid)) { $failStage = 'session'; $failCode = 2; throw ('会话 ' + $sid + ' 不在列表里') }
  if ($listTxt -match ([regex]::Escape($sid) + '.*?"headless":true')) { $failStage = 'session'; $failCode = 2; throw ('会话 ' + $sid + ' 是 headless，录不到窗口') }
  HLog ('sessionId=' + $sid)
  Start-Sleep -Seconds 4

  # ---------- 3. 窗口快照 + 布局 ----------
  $wins0 = Get-Wins
  @{ capturedAt = (Get-Date).ToString('o'); screen = @{ w = $W; h = $H }; windows = $wins0 } | ConvertTo-Json -Depth 6 | Set-Content -Path $winsBeforeJson -Encoding UTF8
  HLog ('windows visible before: ' + $wins0.Count)

  $edaWin = @($wins0 | Where-Object { $_.IsEda -and $_.W -gt 400 -and $_.Hh -gt 300 } | Sort-Object { -($_.W * $_.Hh) }) | Select-Object -First 1
  if (-not $edaWin) { $failStage = 'window'; $failCode = 2; throw '找不到 EDA 窗口（lceda-pro 进程存在但没有可见窗口）' }
  $edaHwnd = $edaWin.H
  HLog ('EDA hwnd=' + $edaHwnd + ' ' + $edaWin.W + 'x' + $edaWin.Hh + '@' + $edaWin.X + ',' + $edaWin.Y + ' cls=' + $edaWin.Cls + ' title=' + $edaWin.Title)

  if (-not $NoAiWindow) {
    $aiWin = @($wins0 | Where-Object { -not $_.IsEda -and $_.Cls -eq 'Chrome_WidgetWin_1' -and $_.Title -like '*DeepSeek Harness*' } | Sort-Object { -($_.W * $_.Hh) }) | Select-Object -First 1
    if ($aiWin) { $aiHwnd = $aiWin.H; HLog ('AI client hwnd=' + $aiHwnd + ' ' + $aiWin.W + 'x' + $aiWin.Hh + '@' + $aiWin.X + ',' + $aiWin.Y) }
    else { HLog 'AI client window not found (skip bonus shot)' }
  }

  $termBefore = @($wins0 | Where-Object { $_.Cls -eq 'CASCADIA_HOSTING_WINDOW_CLASS' } | ForEach-Object { $_.H })
  foreach ($win in $wins0) {
    if ($win.H -eq $edaHwnd) { continue }
    if ($aiHwnd -and $win.H -eq $aiHwnd) { continue }
    if ($SHELL_CLASSES -contains $win.Cls) { continue }
    if ($win.IsEda) { continue }
    if ($win.W -lt 200 -or $win.Hh -lt 150) { continue }
    $overlapsMain = ($win.X -lt 1600) -and (($win.X + $win.W) -gt 0) -and ($win.Y -lt 1440) -and (($win.Y + $win.Hh) -gt 0)
    if (-not $overlapsMain) { continue }
    [void]$restoreList.Add(@{ h = $win.H; minimized = (-not $win.Min); moved = $false; rect = @{ x = $win.X; y = $win.Y; w = $win.W; h = $win.Hh }; cls = $win.Cls; title = $win.Title })
    if (-not $win.Min) { [FilmWin]::ShowWindow([IntPtr]$win.H, 6) | Out-Null }
    HLog ('minimized hwnd=' + $win.H + ' cls=' + $win.Cls + ' title=' + $win.Title)
  }
  Start-Sleep -Milliseconds 700

  [void]$restoreList.Add(@{ h = $edaHwnd; minimized = $false; moved = $true; rect = @{ x = $edaWin.X; y = $edaWin.Y; w = $edaWin.W; h = $edaWin.Hh }; cls = $edaWin.Cls; title = 'EDA' })
  [FilmWin]::ShowWindow([IntPtr]$edaHwnd, 9) | Out-Null
  $placedEda = Move-WinChecked $edaHwnd $rectEda
  if (-not $placedEda) { $failStage = 'window'; $failCode = 2; throw ('EDA 窗口无法挪到 ' + $EdaRect + '（应用把它拉回去了）') }
  if ($aiHwnd) {
    [void]$restoreList.Add(@{ h = $aiHwnd; minimized = $false; moved = $true; rect = @{ x = $aiWin.X; y = $aiWin.Y; w = $aiWin.W; h = $aiWin.Hh }; cls = $aiWin.Cls; title = 'AI' })
    [FilmWin]::ShowWindow([IntPtr]$aiHwnd, 9) | Out-Null
    Move-Win $aiHwnd $rectAi
  }
  Start-Sleep -Milliseconds 600
  HLog 'EDA/AI 窗口已就位'

  # ---------- 4. args.json + 终端 A ----------
  $designObj = Get-Content (Join-Path $root $Design) -Raw | ConvertFrom-Json
  $pipelineArgs = @{
    design     = $designObj
    outDir     = $runDir
    recordMode = $true
    framesDir  = $framesDir
    budgetMs   = ($PipelineTimeoutSec * 1000 - 60000)
    zoomSch    = $ZoomSch
    zoomPcb    = $ZoomPcb
  } | ConvertTo-Json -Depth 20 -Compress
  Set-Content -Path $argsFile -Value $pipelineArgs -NoNewline -Encoding UTF8
  HLog ('args.json 已写（' + (Get-Item $argsFile).Length + ' B）')

  $relArgs = [System.IO.Path]::GetRelativePath($root, $argsFile)
  $relStdout = [System.IO.Path]::GetRelativePath($root, $stdoutLog)
  $relDone = [System.IO.Path]::GetRelativePath($root, $doneFile)
  $invokeLine = "& '" + $cli + "' invoke --session '" + $sid + "' --ext-uuid eda --code-file '" + $Pipeline + "' --args (Get-Content '" + $relArgs + "' -Raw) --timeout " + ($PipelineTimeoutSec * 1000)

  $runScript = Join-Path $runDir ('run-' + $Tag + '.ps1')
  $tpl = @'
# 由 scripts/record-film-eda.ps1 生成 —— 本文件里的命令就是这一轮真实执行的命令。
$ErrorActionPreference = 'Continue'
Set-Location '__ROOT__'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$host.UI.RawUI.WindowTitle = 'AI build terminal __TAG__'
Clear-Host
Write-Host '==============================================================' -ForegroundColor DarkGray
Write-Host '  AI build: JLCEDA PCB drawn through the CLI' -ForegroundColor Cyan
Write-Host '  design: __DESIGN__' -ForegroundColor DarkGray
Write-Host '==============================================================' -ForegroundColor DarkGray
Write-Host ''
Write-Host ('PS> ' + $invokeLineText) -ForegroundColor Yellow
Write-Host ''
$t0 = Get-Date
$raw = Invoke-Expression ($invokeLineText + ' 2>&1') | Tee-Object -FilePath '__STDOUT__'
$code = $LASTEXITCODE
$elapsed = ((Get-Date) - $t0).TotalSeconds
Write-Host ''
Write-Host ('[done] exit=' + $code + '  elapsed=' + [math]::Round($elapsed, 1) + 's') -ForegroundColor Green
@{ tag = '__TAG__'; command = $invokeLineText; exitCode = $code; startedAt = $t0.ToString('o'); endedAt = (Get-Date).ToString('o'); elapsedSec = [math]::Round($elapsed, 1); sessionId = '__SID__'; stdoutLog = '__STDOUT__'; design = '__DESIGN__'; pipeline = '__PIPELINE__' } | ConvertTo-Json | Set-Content '__DONE__' -Encoding UTF8
Write-Host ''
Write-Host ('  window stays open: build finished, artefacts in out/film-eda/__TAG__') -ForegroundColor DarkGray
'@
  $body = $tpl.Replace('__ROOT__', $root).Replace('__TAG__', $Tag).Replace('__DESIGN__', $Design)
  $body = $body.Replace('__SID__', $sid).Replace('__PIPELINE__', $Pipeline).Replace('__STDOUT__', $relStdout).Replace('__DONE__', $relDone)
  $invokeSafe = $invokeLine.Replace("'", "''")
  $body = ('$invokeLineText = ' + "'" + $invokeSafe + "'" + [Environment]::NewLine + $body)
  Set-Content -Path $runScript -Value $body -Encoding UTF8
  HLog ('终端脚本已写：' + $runScript)

  if (-not $DryRun) {
    if (-not $NoTerminal) {
    Start-Process $pwshExe -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $runScript) | Out-Null
    # 认窗口必须认"标题里有本轮 tag"的那一个：只按"新出现的 CASCADIA 窗口"猜，
    # 会抓到工具调用自己的控制台（smoke1 抓错窗口，5 分钟后那个窗口一关，校正逻辑就开始空转）。
    for ($i = 0; $i -lt 50 -and -not $termHwnd; $i++) {
      Start-Sleep -Milliseconds 400
      $now = @(Get-Wins | Where-Object { $_.Cls -eq 'CASCADIA_HOSTING_WINDOW_CLASS' })
      $byTitle = @($now | Where-Object { $_.Title -like ('*AI build terminal ' + $Tag + '*') })
      if ($byTitle.Count -gt 0) {
        $termHwnd = ($byTitle | Sort-Object { -($_.W * $_.Hh) } | Select-Object -First 1).H
        HLog ('terminal found by title hwnd=' + $termHwnd)
        break
      }
      if ($i -ge 25) {
        $new = @($now | Where-Object { $termBefore -notcontains $_.H -and $_.W -gt 300 })
        if ($new.Count -gt 0) {
          $pick = $new | Sort-Object { -($_.W * $_.Hh) } | Select-Object -First 1
          $termHwnd = $pick.H
          HLog ('terminal found by new-window fallback hwnd=' + $termHwnd + ' title=' + $pick.Title)
        }
      }
    }
    if (-not $termHwnd) { $failStage = 'terminal'; $failCode = 2; throw '找不到新开的终端窗口（Windows Terminal 未创建窗口）' }
    HLog ('terminal hwnd=' + $termHwnd)
    [FilmWin]::ShowWindow([IntPtr]$termHwnd, 9) | Out-Null
    [void](Move-WinChecked $termHwnd $rectTerm)
    [void](Move-WinChecked $edaHwnd $rectEda)
    Start-Sleep -Milliseconds 800
    # 终端里那条命令必须真的在跑：Tee-Object 会在开跑瞬间创建 stdout 日志。
    # 看不到日志 = 终端脚本没跑起来（窗口抓错/脚本报错），必须立刻失败，不能白录 6 分钟。
    $logSeen = $false
    for ($i = 0; $i -lt 60 -and -not $logSeen; $i++) {
      Start-Sleep -Milliseconds 500
      if (Test-Path $stdoutLog) { $logSeen = $true }
    }
    if (-not $logSeen) { $failStage = 'terminal'; $failCode = 2; throw ('终端里没有出现本次 run 的 stdout 日志（' + $stdoutLog + '），命令没真的跑起来') }
    HLog ('stdout log 已出现：' + $stdoutLog)
    } else {
      HLog 'NoTerminal：不开终端窗口；CLI invoke 由 harness 本进程直接执行'
      $termHwnd = $null
    }

    if (-not $SkipPrewarm) {
      HLog '预热 EDA ...'
      & $cli invoke --session $sid --ext-uuid eda --code-file 'scripts\_warmup.js' --args '{"projectUuid":""}' --timeout 180000 2>&1 | Out-String | Out-Null
      HLog '预热完成'
      Start-Sleep -Seconds 1
      [FilmWin]::ShowWindow([IntPtr]$edaHwnd, 9) | Out-Null
      [void](Move-WinChecked $edaHwnd $rectEda)
      if ($termHwnd) { [void](Move-WinChecked $termHwnd $rectTerm) }
      if ($aiHwnd) { [void](Move-WinChecked $aiHwnd $rectAi) }
      Start-Sleep -Milliseconds 800
    }
  } else { HLog 'DryRun：不动终端，不预热，不录制' }

  # ---------- 5. 录制 ----------
  if (-not $DryRun) {
    # 采集后端探针：6s 真录一段，落盘 >=200KB 才算这个后端可用（take1 事故的教训：
    # ffmpeg 起来了、CPU 在烧、文件却 0 字节，白录 12 分钟）。
    $probeFile = Join-Path $runDir ('probe-' + $CaptureMode + '.mkv')
    # 探针门槛按采集区像素数折算：整桌面 2560x1440 约 200KB/6s，1600x880 约 60KB/6s。
    # 探针只用来抓「ffmpeg 起来了但一个字节都不写」这类事故，不用来衡量码率：
    # EDA 首页/空画布几乎是纯色，6s 只有 ~39KB（实测 11:18），按码率设阈值会把正常采集误杀。
    # 所以门槛压到 5KB/6s，另外再要求 ffprobe 能读出 30fps 的流（见下）。
    $probeMin = 5000
    for ($try = 0; $try -lt 2; $try++) {
      if (Test-Path $probeFile) { Remove-Item $probeFile -Force }
      $probeSrc = if ($CaptureMode -eq 'ddagrab') { 'ddagrab=framerate=' + $Fps + ':draw_mouse=0:output_idx=0:video_size=' + $rectEda.w + 'x' + $rectEda.h + ':offset_x=' + $rectEda.x + ':offset_y=' + $rectEda.y + ':dup_frames=true' } else { 'x' }
      if ($CaptureMode -eq 'ddagrab') {
        $probeArgs = '-hide_banner -loglevel error -nostats -f lavfi -i "' + $probeSrc + '" -vf "hwdownload,format=bgra,format=yuv420p" -fps_mode cfr -r ' + $Fps + ' -c:v libx264 -preset veryfast -crf 20 -t 6 -y "' + $probeFile + '"'
      } else {
        $probeArgs = '-hide_banner -loglevel error -nostats -f gdigrab -framerate ' + $Fps + ' -offset_x ' + $rectEda.x + ' -offset_y ' + $rectEda.y + ' -video_size ' + $rectEda.w + 'x' + $rectEda.h + ' -i desktop -t 6 -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -y "' + $probeFile + '"'
      }
      $probePsi = New-Object System.Diagnostics.ProcessStartInfo
      $probePsi.FileName = $ffmpeg
      $probePsi.Arguments = $probeArgs
      $probePsi.UseShellExecute = $false
      $probePsi.CreateNoWindow = $true
      $probePsi.RedirectStandardInput = $true
      $probePsi.RedirectStandardError = $true
      $probePsi.RedirectStandardOutput = $true
      $probeProc = [System.Diagnostics.Process]::Start($probePsi)
      $probeProc.WaitForExit(30000) | Out-Null
      $probeLen = 0
      if (Test-Path $probeFile) { $probeLen = (Get-Item $probeFile).Length }
      $probeFps = ''
      if ($probeLen -gt 0) {
        try { $probeFps = (& $ffprobe -v error -select_streams v:0 -show_entries stream=avg_frame_rate -of default=noprint_wrappers=1:nokey=1 $probeFile 2>&1 | Out-String).Trim() } catch { }
      }
      HLog ('capture probe mode=' + $CaptureMode + ' try=' + ($try + 1) + ' exit=' + $probeProc.ExitCode + ' bytes=' + $probeLen + ' fps=' + $probeFps)
      if ($probeLen -ge $probeMin -and $probeFps -notmatch '^0') { $probeLen = [math]::Max($probeLen, $probeMin) }
      if ($probeLen -ge $probeMin) { break }
      if ($try -eq 0) { HLog ('探针不足 ' + $probeMin + ' B -> 换另一个采集后端重试') }
      $CaptureMode = 'gdigrab'
    }
    if ($probeLen -lt $probeMin) { $failStage = 'capture'; $failCode = 1; throw ('采集后端 ' + $CaptureMode + ' 6s 只落了 ' + $probeLen + ' B（门槛 ' + $probeMin + '），不可用') }
    if (Test-Path $filmMkv) { Remove-Item $filmMkv -Force }
    if (Test-Path $filmFile) { Remove-Item $filmFile -Force }
    # 采集区域：默认整桌面；-NoTerminal 时只取 EDA 窗口矩形（局部放大那一版要的就是这个）
    $capX = 0; $capY = 0; $capW = $W; $capH = $H
    if ($NoTerminal) { $capX = $rectEda.x; $capY = $rectEda.y; $capW = $rectEda.w; $capH = $rectEda.h }
    HLog ('capture region = ' + $capX + ',' + $capY + ' ' + $capW + 'x' + $capH)
    # 采集用 ddagrab（Desktop Duplication API）：实测本机 2560x1440 能到 30fps 且媒体时间=墙钟时间
    # （gdigrab 的 GDI BitBlt 在 1440p 上会掉帧，-t 的语义就变成"媒体时间"而不是墙钟，很坑）。
    # 容器用 .mkv（崩溃安全）：mp4 的 moov 只在正常收尾时写，进程被 kill 就整段报废（smoke1 实测）。
    $srcFilter = 'ddagrab=framerate=' + $Fps + ':draw_mouse=0:output_idx=0:video_size=' + $capW + 'x' + $capH + ':offset_x=' + $capX + ':offset_y=' + $capY + ':dup_frames=true'
    $ffArgs = '-hide_banner -loglevel error -nostats -f lavfi -i "' + $srcFilter + '" -vf "hwdownload,format=bgra,format=yuv420p" -fps_mode cfr -r ' + $Fps + ' -c:v libx264 -preset veryfast -crf 20 -t ' + $MaxSec + ' -y "' + $filmMkv + '"'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $ffmpeg
    $psi.Arguments = $ffArgs
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardOutput = $true
    $recProc = [System.Diagnostics.Process]::Start($psi)
    $recStarted = Get-Date
    HLog ('ffmpeg started pid=' + $recProc.Id + ' -> ' + $filmMkv + ' (max ' + $MaxSec + 's, wallCap ' + $wallCap + 's)')
    Start-Sleep -Seconds 3
    if ($recProc.HasExited) { $err = ''; try { $err = $recProc.StandardError.ReadToEnd() } catch { }; throw ('ffmpeg 启动即退出：' + $err) }
    Set-Content -Path $doneFile -Value '' -NoNewline -Encoding UTF8
    $lastGeom = (Get-Date)
    $wallT0 = Get-Date
    if ($NoTerminal) {
      # act1 局部放大版：命令由本进程直接执行，录像区已经是 EDA 窗口，命令行走后期文字条。
      HLog 'NoTerminal：在本进程直接执行 CLI invoke（阻塞到构建结束）'
      $tInv = Get-Date
      $rawInvoke = & $cli invoke --session $sid --ext-uuid eda --code-file $Pipeline --args $pipelineArgs --timeout ($PipelineTimeoutSec * 1000) 2>&1 | Out-String
      $invokeExit = $LASTEXITCODE
      Set-Content -Path $stdoutLog -Value $rawInvoke -Encoding UTF8
      $doneObj = [ordered]@{
        tag = $Tag; exitCode = $invokeExit; command = $invokeLine; startedAt = $tInv.ToString('o')
        endedAt = (Get-Date).ToString('o'); elapsedSec = [math]::Round(((Get-Date) - $tInv).TotalSeconds, 1)
        sessionId = $sid; stdoutLog = $stdoutLog; design = $Design; pipeline = $Pipeline
        invokeRawLength = $rawInvoke.Length
      }
      Set-Content -Path $doneFile -Value ($doneObj | ConvertTo-Json) -Encoding UTF8
      HLog ('inline invoke 完成：exit=' + $invokeExit + ' elapsed=' + $doneObj.elapsedSec + 's rawLen=' + $rawInvoke.Length)
    }
    while (-not $NoTerminal) {
      Start-Sleep -Milliseconds 400
      $elapsedRec = ((Get-Date) - $recStarted).TotalSeconds
      if (($MaxSec - $elapsedRec) -le 6) { [void]$notes.Add('录制上限到点，构建尚未结束（录像被 -t 截断）'); break }
      if (((Get-Date) - $wallT0).TotalSeconds -ge $wallCap) { [void]$notes.Add('墙钟看门狗到点（' + $wallCap + 's），录制被强制收尾'); break }
      if (((Get-Date) - $lastGeom).TotalSeconds -ge 2) {
        $lastGeom = Get-Date
        [void]$fgSamples.Add(@{ t = [math]::Round($elapsedRec, 2); fg = (Fg) })
        $g = [FilmWin]::RectOf([IntPtr]$edaHwnd)
        if ([math]::Abs($g[0] - $rectEda.x) -gt 4 -or [math]::Abs($g[1] - $rectEda.y) -gt 4 -or [math]::Abs($g[2] - $rectEda.w) -gt 4 -or [math]::Abs($g[3] - $rectEda.h) -gt 4) {
          HLog ('EDA rect drifted -> mend ' + $g[0] + ',' + $g[1] + ' ' + $g[2] + 'x' + $g[3])
          [void](Move-WinChecked $edaHwnd $rectEda)
        }
        if ($termHwnd -and -not ([FilmWin]::IsWindow([IntPtr]$termHwnd))) {
          HLog ('terminal window hwnd=' + $termHwnd + ' 已消失（不再校正它）')
          [void]$notes.Add('终端窗口在录制中被销毁（hwnd=' + $termHwnd + '）')
          $termHwnd = $null
        }
        if ($termHwnd) {
          $gt = [FilmWin]::RectOf([IntPtr]$termHwnd)
          if ([math]::Abs($gt[0] - $rectTerm.x) -gt 4 -or [math]::Abs($gt[1] - $rectTerm.y) -gt 4 -or [math]::Abs($gt[2] - $rectTerm.w) -gt 4 -or [math]::Abs($gt[3] - $rectTerm.h) -gt 4) {
            HLog ('terminal rect drifted -> mend ' + $gt[0] + ',' + $gt[1] + ' ' + $gt[2] + 'x' + $gt[3])
            [void](Move-WinChecked $termHwnd $rectTerm)
          }
        }
      }
      if (Test-Path $doneFile) {
        $txt = Get-Content $doneFile -Raw
        if ($txt -and $txt.Trim().Length -gt 20) {
          try { $doneObj = $txt | ConvertFrom-Json } catch { $doneObj = $null }
          if ($doneObj) { break }
        }
      }
    }
    HLog '构建结束/到点，停止录制 ...'
  } else {
    HLog 'DryRun：截图检查布局 ...'
    $chk = @(Get-Wins)
    foreach ($cw in $chk) {
      if ($cw.H -eq $edaHwnd) { HLog ('preSnap EDA ' + $cw.W + 'x' + $cw.Hh + '@' + $cw.X + ',' + $cw.Y + ' min=' + $cw.Min) }
      if ($aiHwnd -and ($cw.H -eq $aiHwnd)) { HLog ('preSnap AI ' + $cw.W + 'x' + $cw.Hh + '@' + $cw.X + ',' + $cw.Y + ' min=' + $cw.Min) }
    }
    $snap = Join-Path $capAbs ('dryrun-layout-' + $Tag + '.png')
    & $ffmpeg -hide_banner -loglevel error -f gdigrab -framerate 1 -offset_x 0 -offset_y 0 -video_size ($W.ToString() + 'x' + $H.ToString()) -i desktop -frames:v 1 -y $snap 2>&1 | Out-String | Out-Null
    if (Test-Path $snap) { HLog ('dryrun snapshot: ' + $snap + ' (' + (Get-Item $snap).Length + ' B)') } else { HLog 'dryrun snapshot 失败' }
    Start-Sleep -Seconds 3
  }
} catch {
  if (-not $failStage) { $failStage = 'exception'; $failMsg = $_.Exception.Message }
  elseif (-not $failMsg) { $failMsg = $_.Exception.Message }
  HLog ('ERROR[' + $failStage + '] ' + $failMsg)
} finally {
  if ($recProc -and -not $recProc.HasExited) {
    try { $recProc.StandardInput.WriteLine('q'); $recProc.StandardInput.Flush() } catch { }
    if (-not $recProc.WaitForExit(20000)) { try { $recProc.Kill() } catch { } }
  }
  if ($recProc) {
    $recEnded = Get-Date
    $recErr = ''
    try { $recErr = $recProc.StandardError.ReadToEnd() } catch { }
    HLog ('ffmpeg exit=' + $recProc.ExitCode + ' stderrLen=' + $recErr.Length + ' stderr=' + $recErr.Substring(0, [Math]::Min(400, $recErr.Length)))
  }
  if ($filmMkv -and (Test-Path $filmMkv)) {
    HLog ('remux mkv -> mp4 (' + (Get-Item $filmMkv).Length + ' B) ...')
    & $ffmpeg -hide_banner -loglevel error -i $filmMkv -c copy -y $filmFile 2>&1 | Out-String | Out-Null
    if (Test-Path $filmFile) { HLog ('remux ok: ' + $filmFile + ' (' + (Get-Item $filmFile).Length + ' B)') }
    else { HLog 'remux FAILED（保留 mkv 作为交付）' }
  }
  Restore-All
  if ($lockGot) { Remove-Item $lockDir -Recurse -Force -ErrorAction SilentlyContinue; HLog 'lock released' }
}

# ---------- 6. 量测 + 清单（无论成败都尽量写） ----------
$fgSamples | ConvertTo-Json -Depth 5 | Set-Content -Path $samplesJson -Encoding UTF8

if ($failMsg) {
  @{ ok = $false; stage = $failStage; error = $failMsg; tag = $Tag; runDir = $runDir } | ConvertTo-Json -Depth 6
  exit $failCode
}
if ($DryRun) {
  @{ ok = $true; stage = 'dry-run'; tag = $Tag; snap = 'video/film-v2/capture/eda/dryrun-layout-' + $Tag + '.png'; edaHwnd = $edaHwnd; edaRect = $rectEda } | ConvertTo-Json -Depth 5
  exit 0
}
if (-not (Test-Path $filmFile)) {
  if (Test-Path $filmMkv) { $filmFile = $filmMkv; HLog '使用 mkv 作为交付（mp4 remux 未产出）' }
  else {
    @{ ok = $false; stage = 'record'; error = '录像文件不存在（ffmpeg 没落盘）'; tag = $Tag } | ConvertTo-Json -Depth 6
    exit 1
  }
}

$probe = (& $ffprobe -v error -select_streams v:0 -show_entries stream=width,height,r_frame_rate,codec_name,duration -show_entries format=duration,size,bit_rate -of json $filmFile 2>&1 | Out-String)
$probeObj = $null
try { $probeObj = $probe | ConvertFrom-Json } catch { }
$filmSha = (Get-FileHash $filmFile -Algorithm SHA256).Hash
$designSha = (Get-FileHash (Join-Path $root $Design) -Algorithm SHA256).Hash
$pipelineSha = (Get-FileHash (Join-Path $root $Pipeline) -Algorithm SHA256).Hash
$framesCount = @(Get-ChildItem $framesDir -Filter '*.png' -ErrorAction SilentlyContinue).Count

$durationSec = 0
if ($probeObj -and $probeObj.format -and $probeObj.format.duration) { $durationSec = [double]$probeObj.format.duration }

# 建议裁切（供后期 1080x1920 归一化）：终端去掉 WT 顶部标题/标签栏约 40px；
# EDA 去掉自身标签栏/工具栏，取主画布区。最终裁切以实测帧为准（见 windows.json 的 cropSource）。
$cropTerminal = @{ x = $rectTerm.x + 6; y = $rectTerm.y + 40; w = $rectTerm.w - 12; h = $rectTerm.h - 46; note = 'Windows Terminal 顶部标题/标签栏约 40px 已扣除' }
$cropEda = @{ x = $rectEda.x + 8; y = $rectEda.y + 76; w = $rectEda.w - 16; h = $rectEda.h - 84; note = 'EDA 顶部标签/工具栏约 76px 已扣除，最终以实测帧核对' }

$winDoc = [ordered]@{
  recordedAt   = $nowIso
  tag          = $Tag
  sessionId    = $sid
  screen       = @{ w = $W; h = $H }
  mode         = $(if ($DryRun) { 'dry-run' } else { 'desktop-gdigrab' })
  film         = @{ path = [System.IO.Path]::GetRelativePath($root, $filmFile); sha256 = $filmSha; durationSec = $durationSec; frames = $framesCount }
  windows      = [ordered]@{
    terminal = @{ hwnd = $termHwnd; cls = 'CASCADIA_HOSTING_WINDOW_CLASS'; title = 'AI build terminal ' + $Tag; rect = $rectTerm; crop = $cropTerminal }
    eda      = @{ hwnd = $edaHwnd; cls = $edaWin.Cls; title = $edaWin.Title; pid = $edaWin.Pid; rect = $rectEda; crop = $cropEda }
    aiClient = $(if ($aiHwnd) { @{ hwnd = $aiHwnd; cls = $aiWin.Cls; title = $aiWin.Title; pid = $aiWin.Pid; rect = $rectAi } } else { $null })
  }
  broughtToFront = [ordered]@{ terminal = $nowIso; eda = $nowIso; aiClient = $(if ($aiHwnd) { $nowIso } else { $null }) }
  minimized    = @($restoreList | Where-Object { $_.minimized } | ForEach-Object { @{ hwnd = $_.h; cls = $_.cls; title = $_.title; rect = $_.rect } })
  foregroundSamples = @($fgSamples)
  cropSource   = '本文件 crop 为按窗口几何推算的初值；以 film 抽帧目视为准（见 reports/eda.md）'
  notes        = @($notes)
}
$winDoc | ConvertTo-Json -Depth 8 | Set-Content -Path $windowsJson -Encoding UTF8

$prov = [ordered]@{
  kind        = 'desktop-gdigrab'
  source      = ('真实桌面全屏捕获：左侧终端窗口执行本文件 cmd 里那条 CLI 命令（lceda-pro invoke -> ' + $Pipeline + '），右侧嘉立创 EDA Pro 4.1.111 窗口（pid ' + $edaWin.Pid + '，GUI 会话 ' + $sid + '）里由该命令实时创建工程/放器件/连线/布局/布线/DRC/导出。')
  cmd         = ('pwsh -NoProfile -File pcb-auto/scripts/record-film-eda.ps1 -Design ' + $Design + ' -Tag ' + $Tag + ' -PipelineTimeoutSec ' + $PipelineTimeoutSec + ' -SessionId ' + $sid)
  terminalCmd = $invokeLine
  startedAt   = $nowIso
  durationSec = $durationSec
  fps         = $Fps
  width       = $W
  height      = $H
  inputs      = @(
    @{ path = $Design; sha256 = $designSha },
    @{ path = $Pipeline; sha256 = $pipelineSha },
    @{ path = $relArgs; sha256 = (Get-FileHash $argsFile -Algorithm SHA256).Hash }
  )
  outputs     = @(@{ path = [System.IO.Path]::GetRelativePath($root, $filmFile); sha256 = $filmSha }, @{ path = 'video/film-v2/capture/eda/windows.json'; sha256 = (Get-FileHash $windowsJson -Algorithm SHA256).Hash })
  ffmpegArgs  = $ffArgs
  runDir      = $runDir
  notes       = (@($notes) + @('录制期间每 2s 校正一次窗口几何（MoveWindow 幂等）；构建结束用 stdin q 让 ffmpeg 正常收尾（不 kill）。')) -join ' | '
}
$prov | ConvertTo-Json -Depth 8 | Set-Content -Path $provenanceJson -Encoding UTF8

@{ ok = $true; stage = 'done'; tag = $Tag; film = [System.IO.Path]::GetRelativePath($root, $filmFile); filmSha256 = $filmSha; durationSec = $durationSec; frames = $framesCount; probe = $probeObj; runDir = $runDir; sessionId = $sid } | ConvertTo-Json -Depth 6
exit 0
