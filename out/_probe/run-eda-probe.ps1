# 在 EDA 锁内跑一个探针脚本，把结果落盘。
# 复刻 run-all.ps1 L908-913 的 invoke 调用方式。
#
# 关键：--args 必须是一个**单行合法 JSON**。之前从 pwsh 传中文/引号会被改写，
# 所以这里从**文件**读 args，并用 -Raw 保证不转义。
param(
  [Parameter(Mandatory = $true)][string]$Script,
  [Parameter(Mandatory = $true)][string]$ArgsFile,
  [Parameter(Mandatory = $true)][string]$OutFile,
  [int]$TimeoutMs = 180000
)

$ErrorActionPreference = 'Continue'
$CLI = 'E:\APP\lceda-pro\lceda-pro.exe'

$sessionPath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..')) '.session'
if (-not (Test-Path $sessionPath)) { Write-Error "no .session at $sessionPath"; exit 2 }
$sid = (Get-Content -Path $sessionPath -Raw).Trim()
Write-Output "  session=$sid"

$argsRaw = (Get-Content -Path $ArgsFile -Raw).Trim()
# 去掉可能的 BOM / 换行，确保是单行 JSON
$argsRaw = $argsRaw -replace "[`r`n]+", ''
Write-Output "  args=$argsRaw"
# 先自验一次 JSON 合法性（PowerShell 侧）
try { $null = $argsRaw | ConvertFrom-Json } catch {
  Write-Error "args 不是合法 JSON: $($_.Exception.Message)"
  exit 2
}

$errFile = Join-Path ([IO.Path]::GetTempPath()) ('probe-{0}.err' -f [Guid]::NewGuid().ToString('N'))
$prevOut = [Console]::OutputEncoding
$out = $null
try {
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
  $out = (& $CLI invoke --session $sid --ext-uuid eda --code-file $Script `
      --args $argsRaw --timeout $TimeoutMs 2> $errFile | Out-String)
} finally { [Console]::OutputEncoding = $prevOut }

$errText = ''
if (Test-Path $errFile) {
  try { $errText = [IO.File]::ReadAllText($errFile, [Text.Encoding]::UTF8) } catch { }
  Remove-Item $errFile -Force -ErrorAction SilentlyContinue
}

if ($out) { $out | Out-File -FilePath $OutFile -Encoding utf8 }
Write-Output "  stdout 长度: $(if ($out) { $out.Length } else { 0 })"
if ($errText) { Write-Output "  stderr: $($errText.Substring(0, [Math]::Min(400, $errText.Length)))" }
if (-not $out) { Write-Output '  (无 stdout)'; exit 1 }
exit 0
