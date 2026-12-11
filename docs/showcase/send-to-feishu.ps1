# 把 docs/showcase 下的成品发到飞书。
#
# 为什么要单独一个脚本：仓库自带的 video/mix-and-ship.ps1 要求先混流
# （BGM/封面/时长），而这三份成品已经做好了，只需要「上传 + 发消息」这一段。
# 凭据仍走环境变量 —— 本文件入库，硬编码 app_secret 等于把它发到 GitHub 上。
#
# 用法（PowerShell 7）：
#   $env:FEISHU_APP_ID     = 'cli_xxxxx'
#   $env:FEISHU_APP_SECRET = 'xxxxxxxx'
#   $env:FEISHU_CHAT_ID    = 'oc_xxxxx'
#   pwsh -File docs\showcase\send-to-feishu.ps1
#
# 只发图片：  ... -ImagesOnly
# 只发视频：  ... -VideoOnly
# 干跑：      ... -DryRun

[CmdletBinding()]
param(
  [switch]$ImagesOnly,
  [switch]$VideoOnly,
  [switch]$DryRun,
  [string]$AppId = $env:FEISHU_APP_ID,
  [string]$AppSecret = $env:FEISHU_APP_SECRET,
  [string]$ChatId = $env:FEISHU_CHAT_ID
)

$ErrorActionPreference = 'Stop'
$HERE = Split-Path -Parent $MyInvocation.MyCommand.Path

$missing = @(
  if (-not $AppId) { '$env:FEISHU_APP_ID' }
  if (-not $AppSecret) { '$env:FEISHU_APP_SECRET' }
  if (-not $ChatId) { '$env:FEISHU_CHAT_ID' }
) -join ', '

# ⚠ 凭据检查**不能**被 -DryRun 跳过。
#   第一版写成 `if ($missing -and -not $DryRun)`，于是空凭据跑 -DryRun
#   会打印「凭据检查通过」—— 一个没检查的东西被算进了通过。
#   干跑的语义是「不发请求」，不是「不校验」。
#   现在：缺凭据一律 exit 5；-DryRun 只影响「发不发」。
if ($missing) {
  Write-Host "飞书凭据缺失：$missing" -ForegroundColor Red
  Write-Host '本仓库不提供默认值 —— 硬编码的 app_secret 会随 git 历史一起泄露。'
  Write-Host ''
  Write-Host '在飞书开放平台建一个「自建应用」，开通 im:message 与 im:resource 权限，'
  Write-Host '把 app_id / app_secret 填进环境变量；ChatId 是目标群的 chat_id（oc_ 开头）。'
  Write-Host ''
  Write-Host '（-DryRun 只表示「不发请求」，凭据仍然是必须的 —— 缺了就无法验证它能不能用。）'
  exit 5
}

$IMAGES = @(
  (Join-Path $HERE '01-交付总览-usbc-port.png'),
  (Join-Path $HERE '02-同轴核对-osc-60m.png')
)
$VIDEO = Join-Path $HERE '03-外壳旋转-usbc-port.mp4'

# ── 前置检查：文件在、大小合规 ───────────────────────────────────
$need = @()
if (-not $ImagesOnly) { $need += $VIDEO }
if (-not $VideoOnly) { $need += $IMAGES }
foreach ($f in $need) {
  if (-not (Test-Path $f)) { Write-Host "缺文件：$f" -ForegroundColor Red; exit 2 }
}
foreach ($f in $need) {
  $mb = (Get-Item $f).Length / 1MB
  Write-Host ("  {0,-32} {1,8:N2} MB" -f (Split-Path $f -Leaf), $mb)
}
$vmb = (Get-Item $VIDEO).Length / 1MB
if (-not $ImagesOnly -and $vmb -gt 43.6) {
  Write-Host "视频 $([math]::Round($vmb,2)) MB 超过飞书单文件上限 43.6 MB，需要先压缩。" -ForegroundColor Red
  exit 2
}

if ($DryRun) {
  Write-Host ''
  Write-Host '[dry] 凭据检查通过、文件齐备、大小合规。未发任何请求。'
  exit 0
}

# ── 1. 取 tenant_access_token ────────────────────────────────────
try {
  $tok = Invoke-RestMethod -Uri 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal' `
    -Method Post -ContentType 'application/json' `
    -Body (@{ app_id = $AppId; app_secret = $AppSecret } | ConvertTo-Json) -TimeoutSec 60
} catch {
  Write-Host "拿 token 时网络失败：$($_.Exception.Message)" -ForegroundColor Red
  exit 2
}
if ($tok.code -ne 0 -or -not $tok.tenant_access_token) {
  Write-Host "拿 tenant_access_token 失败：code=$($tok.code) msg=$($tok.msg)" -ForegroundColor Red
  Write-Host '常见原因：app_id/app_secret 不对，或应用没开 im:message 权限。'
  exit 1
}
$headers = @{ Authorization = "Bearer $($tok.tenant_access_token)" }
Write-Host '✓ tenant_access_token 取得' -ForegroundColor Green

function Send-Image([string]$path, [string]$caption) {
  $up = Invoke-RestMethod -Uri 'https://open.feishu.cn/open-apis/im/v1/images' -Method Post `
    -Headers $headers -Form @{ image_type = 'message'; image = Get-Item -LiteralPath $path } -TimeoutSec 120
  if ($up.code -ne 0 -or -not $up.data.image_key) {
    Write-Host "上传图片失败 $([System.IO.Path]::GetFileName($path)): code=$($up.code) msg=$($up.msg)" -ForegroundColor Red
    return $false
  }
  $body = @{
    receive_id = $ChatId
    msg_type   = 'image'
    content    = (@{ image_key = $up.data.image_key } | ConvertTo-Json -Compress)
  } | ConvertTo-Json -Compress
  $r = Invoke-RestMethod -Uri 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id' `
    -Method Post -Headers ($headers + @{ 'Content-Type' = 'application/json; charset=utf-8' }) `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60
  if ($r.code -ne 0) { Write-Host "发消息失败: code=$($r.code) msg=$($r.msg)" -ForegroundColor Red; return $false }
  Write-Host "✓ 已发图片 $([System.IO.Path]::GetFileName($path))" -ForegroundColor Green
  return $true
}

function Send-Video([string]$path) {
  $up = Invoke-RestMethod -Uri 'https://open.feishu.cn/open-apis/im/v1/files' -Method Post `
    -Headers $headers -Form @{ file_type = 'mp4'; file_name = (Split-Path $path -Leaf); file = Get-Item -LiteralPath $path } -TimeoutSec 300
  if ($up.code -ne 0 -or -not $up.data.file_key) {
    Write-Host "上传视频失败: code=$($up.code) msg=$($up.msg)" -ForegroundColor Red
    return $false
  }
  $body = @{
    receive_id = $ChatId
    msg_type   = 'media'
    content    = (@{ file_key = $up.data.file_key } | ConvertTo-Json -Compress)
  } | ConvertTo-Json -Compress
  $r = Invoke-RestMethod -Uri 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id' `
    -Method Post -Headers ($headers + @{ 'Content-Type' = 'application/json; charset=utf-8' }) `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60
  if ($r.code -ne 0) { Write-Host "发消息失败: code=$($r.code) msg=$($r.msg)" -ForegroundColor Red; return $false }
  Write-Host "✓ 已发视频 $(Split-Path $path -Leaf)" -ForegroundColor Green
  return $true
}

$ok = $true
if (-not $VideoOnly) { foreach ($f in $IMAGES) { if (-not (Send-Image $f)) { $ok = $false } } }
if (-not $ImagesOnly) { if (-not (Send-Video $VIDEO)) { $ok = $false } }

if (-not $ok) { Write-Host '有失败项，见上。' -ForegroundColor Red; exit 1 }
Write-Host '全部发送成功。' -ForegroundColor Green
exit 0
