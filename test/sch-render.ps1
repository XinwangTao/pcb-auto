# test/sch-render.ps1 · 一条命令跑完离线渲染两步（布局 JSON → PNG）
#
#   pwsh -File test/sch-render.ps1                    # 默认 mic-esp32s3-v5
#   pwsh -File test/sch-render.ps1 --design mic-esp32s3-v6a-usb
#
# 两步的退出码契约（与 test/ 下其他闸门一致，别让一个码兼职）：
#   0 = 成功（v5 那种「全在图框内」）
#   1 = 排版有器件跑出图框/排不下（JSON 与 PNG 照写，红色虚线框会画出来）
#   2 = 环境问题（node/python 缺失、读不到 designs 或 symbol-geometry、Pillow 没装）
# node 步骤返回 2 时不再跑 Python（没有 JSON 可读，跑了也只会再报一次 2）；
# node 返回 0/1 时 Python 必须继续跑 —— 溢出图更要看。

$ErrorActionPreference = 'Stop'

# 中文版 Windows 的控制台默认是 936；node/python 输出的是 UTF-8。
# 不切的话，下面的中文提示在 GBK 控制台上就是乱码（见 test/console-encoding-gate.mjs）。
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$env:PYTHONIOENCODING = 'utf-8'

$root = Split-Path -Parent $PSScriptRoot

# Python：默认用 DSH 运行时的解释器（Pillow 已装）。路径按本机 DSH 目录拼，
# 允许用 $env:SCHRENDER_PYTHON 覆盖；找不到就报 2，绝不悄悄换一个没装 Pillow 的 python。
$py = $env:SCHRENDER_PYTHON
if (-not $py) {
    $py = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
}
if (-not (Test-Path -LiteralPath $py)) {
    Write-Output "SCHRENDER=ENVSKIP  找不到 Python: $py（可用 `$env:SCHRENDER_PYTHON 覆盖）"
    exit 2
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Output 'SCHRENDER=ENVSKIP  node 不在 PATH'
    exit 2
}

Push-Location -LiteralPath $root
try {
    & node test/sch-render.mjs @args
    $nodeCode = $LASTEXITCODE
    if ($nodeCode -eq 2) {
        Write-Output 'SCHRENDER=ENVSKIP  node 步骤环境问题（没有写出 layout.json）'
        exit 2
    }
    if ($nodeCode -ne 0 -and $nodeCode -ne 1) {
        exit $nodeCode
    }

    & $py test/sch-render.py
    $pyCode = $LASTEXITCODE
    if ($pyCode -ne 0) {
        exit $pyCode
    }

    exit $nodeCode
}
finally {
    Pop-Location
}
