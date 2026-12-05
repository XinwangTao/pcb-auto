#Requires -Version 5.1
<#
pcb-auto one-shot installer for native Windows (Windows PowerShell 5.1 and PowerShell 7+).

  pwsh -File install\install.ps1                     install into %USERPROFILE%\.pcb-auto
  pwsh -File install\install.ps1 -Check              verify only; writes nothing
  pwsh -File install\install.ps1 -From dist          install from a local release dir or .tgz
  pwsh -File install\install.ps1 -AddToPath          add the install dir to the USER PATH (printed)
  pwsh -File install\install.ps1 -InstallDir <abs>   install elsewhere
  pwsh -File install\install.ps1 -Version 1.3.0      pin a release tag (v1.3.0 works too)

Order of operations, and why:
  1. fetch SHA256SUMS.txt
  2. hash the asset and compare byte-for-byte
  3. only then extract / replace the installed tree
A checksum or version mismatch exits 1 and touches NOTHING that is already installed.

Exit codes: 0 installed / 1 integrity or version mismatch / 2 environment or usage error.
Env vars: PCB_AUTO_INSTALL_DIR, PCB_AUTO_PRESERVE=1, PCB_AUTO_ADD_TO_PATH=1,
          PCB_AUTO_VERSION, PCB_AUTO_GITHUB_PROXY (mirror prefix; "{url}" supported),
          PCB_AUTO_NODE, GITHUB_TOKEN or GH_TOKEN (only for the GitHub API fallback).

This file is intentionally pure ASCII with no BOM: Windows PowerShell 5.1 decodes a
BOM-less .ps1 using the system ANSI codepage, so UTF-8 text would turn into mojibake.
#>
[CmdletBinding()]
param(
    [switch]$Check,
    [string]$InstallDir = '',
    [string]$From = '',
    [switch]$AddToPath,
    [string]$Version = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:Repo = 'XinwangTao/pcb-auto'
$script:TempRoot = ''
$script:Preserve = $false   # resolved from PCB_AUTO_PRESERVE after the helpers are defined

# ---------------------------------------------------------------- output helpers
function Write-Step {
    param([string]$Message)
    Write-Host '[pcb-auto] ' -ForegroundColor Cyan -NoNewline
    Write-Host $Message
}
function Write-Ok {
    param([string]$Message)
    Write-Host '  OK  ' -ForegroundColor Green -NoNewline
    Write-Host " $Message"
}
function Write-Warn {
    param([string]$Message)
    Write-Host '  !!  ' -ForegroundColor Yellow -NoNewline
    Write-Host " $Message"
}
function Write-Detail {
    param([string]$Message)
    Write-Host "      $Message"
}
function Remove-TempRoot {
    if ($script:TempRoot -and (Test-Path -LiteralPath $script:TempRoot)) {
        Remove-Item -LiteralPath $script:TempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
    $script:TempRoot = ''
}
function Fail {
    param([int]$Code, [string]$Message)
    Write-Host ''
    Write-Host '[pcb-auto] FAILED: ' -ForegroundColor Red -NoNewline
    Write-Host $Message
    Remove-TempRoot
    exit $Code
}

# ---------------------------------------------------------------- generic helpers
function Get-EnvValue {
    param([string]$Name)
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ($null -eq $value) { return '' }
    return $value.Trim()
}
function Get-HomeDir {
    $homeDir = Get-EnvValue 'USERPROFILE'
    if (-not $homeDir) { $homeDir = Get-EnvValue 'HOME' }
    if (-not $homeDir) { Fail 2 'Neither USERPROFILE nor HOME is set; pass -InstallDir <abs path>' }
    return $homeDir.TrimEnd('\', '/')
}
function Resolve-UserPath {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
    $expanded = [Environment]::ExpandEnvironmentVariables($Path)
    if ([IO.Path]::IsPathRooted($expanded)) { return [IO.Path]::GetFullPath($expanded) }
    return [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $expanded))
}
function Get-Sha256 {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($Path)
        try {
            $bytes = $sha.ComputeHash($stream)
        } finally {
            $stream.Dispose()
        }
    } finally {
        $sha.Dispose()
    }
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}
function Invoke-Native {
    param(
        [string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = ''
    )
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $raw = @()
    $code = -1
    try {
        if ($WorkingDirectory) { Push-Location -LiteralPath $WorkingDirectory }
        try {
            $raw = @(& $FilePath @Arguments 2>&1)
            $code = $LASTEXITCODE
        } finally {
            if ($WorkingDirectory) { Pop-Location }
        }
    } catch {
        $raw = @($_.Exception.Message)
        $code = -1
    } finally {
        $ErrorActionPreference = $previous
    }
    $lines = @()
    foreach ($item in $raw) {
        if ($item -is [System.Management.Automation.ErrorRecord]) { $lines += [string]$item.Exception.Message }
        else { $lines += [string]$item }
    }
    return [pscustomobject]@{ ExitCode = $code; Output = (($lines -join "`n").Trim()) }
}
# One HTTP GET that reports the status code instead of throwing, so failures can explain
# themselves (network down vs 404 vs a token problem are different fixes).
function Invoke-HttpGet {
    param(
        [string]$Uri,
        [string]$OutFile = '',
        [hashtable]$Headers = @{},
        [int]$TimeoutSec = 120
    )
    $parameters = @{ Uri = $Uri; TimeoutSec = $TimeoutSec; ErrorAction = 'Stop' }
    if ($PSVersionTable.PSVersion.Major -le 5) { $parameters['UseBasicParsing'] = $true }
    if ($OutFile) { $parameters['OutFile'] = $OutFile }
    if ($Headers.Count -gt 0) { $parameters['Headers'] = $Headers }
    try {
        $response = Invoke-WebRequest @parameters
        $status = 200
        $final = $Uri
        $body = ''
        if ($null -ne $response) {
            if ($response.PSObject.Properties['StatusCode'] -and $null -ne $response.StatusCode) {
                $status = [int]$response.StatusCode
            }
            if (-not $OutFile -and $response.PSObject.Properties['Content']) { $body = [string]$response.Content }
            $base = $null
            if ($response.PSObject.Properties['BaseResponse']) { $base = $response.BaseResponse }
            if ($null -ne $base) {
                if ($base.PSObject.Properties['RequestMessage'] -and $null -ne $base.RequestMessage -and
                    $null -ne $base.RequestMessage.RequestUri) {
                    $final = [string]$base.RequestMessage.RequestUri.AbsoluteUri
                } elseif ($base.PSObject.Properties['ResponseUri'] -and $null -ne $base.ResponseUri) {
                    $final = [string]$base.ResponseUri.AbsoluteUri
                }
            }
        }
        return [pscustomobject]@{ Ok = $true; Status = $status; Body = $body; FinalUri = $final; Error = '' }
    } catch {
        $status = 0
        $exception = $_.Exception
        if ($null -ne $exception -and $exception.PSObject.Properties['Response'] -and
            $null -ne $exception.Response) {
            try { $status = [int]$exception.Response.StatusCode } catch { $status = 0 }
        }
        if ($OutFile -and (Test-Path -LiteralPath $OutFile)) {
            Remove-Item -LiteralPath $OutFile -Force -ErrorAction SilentlyContinue
        }
        $message = ''
        if ($null -ne $exception) { $message = [string]$exception.Message }
        return [pscustomobject]@{ Ok = $false; Status = $status; Body = ''; FinalUri = ''; Error = $message }
    }
}
function Test-PathContains {
    param([string]$PathValue, [string]$Directory)
    if (-not $PathValue) { return $false }
    $wanted = $Directory.TrimEnd('\', '/')
    foreach ($entry in ($PathValue -split ';')) {
        if ($entry -and $entry.Trim().TrimEnd('\', '/') -eq $wanted) { return $true }
    }
    return $false
}

# ---------------------------------------------------------------- SHA256SUMS.txt
function Read-SumsFile {
    param([string]$Path)
    $result = [pscustomobject]@{
        Version = ''
        Entries = @{}
        Errors = @()
    }
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        $text = $line.Trim()
        if (-not $text) { continue }
        if ($text.StartsWith('#')) {
            $meta = [regex]::Match($text, '^#\s*version:\s*([0-9]+\.[0-9]+\.[0-9]+[^\s]*)\s*$')
            if ($meta.Success) { $result.Version = $meta.Groups[1].Value }
            continue
        }
        $match = [regex]::Match($text, '^([0-9a-fA-F]{64})\s+\*?(\S+)$')
        if (-not $match.Success) {
            $result.Errors += $text
            continue
        }
        $name = $match.Groups[2].Value
        $hash = $match.Groups[1].Value.ToLowerInvariant()
        if ($result.Entries.ContainsKey($name)) {
            $result.Entries[$name] = ''   # duplicate -> invalid on use
        } else {
            $result.Entries[$name] = $hash
        }
    }
    return $result
}
function Get-LatestTag {
    # Prefer the public release redirect: api.github.com allows only 60 requests/hour
    # per IP unauthenticated, and a shared/NAT address burns through that fast.
    $redirect = Invoke-HttpGet -Uri "https://github.com/$($script:Repo)/releases/latest" -TimeoutSec 60
    if ($redirect.Ok) {
        $match = [regex]::Match($redirect.FinalUri, '/releases/tag/(v?[0-9]+\.[0-9]+\.[0-9]+[^/]*)$')
        if ($match.Success) { return $match.Groups[1].Value }
    }
    $token = Get-EnvValue 'GITHUB_TOKEN'
    if (-not $token) { $token = Get-EnvValue 'GH_TOKEN' }
    $headers = @{ Accept = 'application/vnd.github+json' }
    if ($token) { $headers['Authorization'] = "Bearer $token" }
    $api = Invoke-HttpGet -Uri "https://api.github.com/repos/$($script:Repo)/releases/latest" `
        -Headers $headers -TimeoutSec 60
    if ($api.Ok) {
        try {
            $tag = [string](ConvertFrom-Json $api.Body).tag_name
        } catch {
            $tag = ''
        }
        if ($tag) { return $tag }
    }
    if ($api.Status -eq 404) { Fail 2 "No 'latest' release for $($script:Repo) (HTTP 404). Pick a tag from https://github.com/$($script:Repo)/releases and pass -Version <tag>." }
    Fail 2 ("Could not resolve the latest release (redirect: " + $(if ($redirect.Ok) { 'no tag' } else { "HTTP $($redirect.Status) $($redirect.Error)" }) + '; API: ' + $(if ($api.Status -eq 0) { $api.Error } else { "HTTP $($api.Status)" }) + "). Pass -Version <tag> or -From <local release dir>.")
}
function Save-ReleaseAsset {
    param([string]$Uri, [string]$Destination, [string]$DisplayName)
    $result = Invoke-HttpGet -Uri $Uri -OutFile $Destination -TimeoutSec 300
    if ($result.Ok -and (Test-Path -LiteralPath $Destination)) { return $true }
    return $false
}
function Get-ReleaseAsset {
    param([string]$Name, [string]$Destination, [string]$BaseUrl)
    $primary = "$BaseUrl/$Name"
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        if (Save-ReleaseAsset -Uri $primary -Destination $Destination -DisplayName $Name) { return $primary }
        Write-Warn "download attempt $attempt/3 failed for $Name"
    }
    # A third-party transport is trusted only for availability; the expected digest
    # already came directly from the release's SHA256SUMS.txt and is checked below.
    $proxy = Get-EnvValue 'PCB_AUTO_GITHUB_PROXY'
    if (-not $proxy -or $proxy -match '^(?i)(off|none|0)$') {
        Fail 2 ("download failed: $primary" + "`n" +
            '  Retry, or set PCB_AUTO_GITHUB_PROXY to a mirror prefix (e.g. https://gh-proxy.com/),' + "`n" +
            '  or point -From at a local release directory / .tgz.')
    }
    if ($proxy -like '*{url}*') { $mirror = $proxy.Replace('{url}', $primary) }
    else { $mirror = $proxy.TrimEnd('/') + '/' + $primary }
    Write-Warn "GitHub failed; trying mirror for $Name (checksum still verified)"
    if (-not (Save-ReleaseAsset -Uri $mirror -Destination $Destination -DisplayName $Name)) {
        Fail 2 "GitHub and mirror downloads both failed for $Name"
    }
    return $mirror
}

# ================================================================ main
try {
    # ---------------------------------------------------------- options / env
    if (-not $InstallDir) { $InstallDir = Get-EnvValue 'PCB_AUTO_INSTALL_DIR' }
    if (-not $Version) { $Version = Get-EnvValue 'PCB_AUTO_VERSION' }
    if ((Get-EnvValue 'PCB_AUTO_ADD_TO_PATH') -eq '1') { $AddToPath = $true }
    $script:Preserve = ((Get-EnvValue 'PCB_AUTO_PRESERVE') -eq '1')
    if (-not $InstallDir) { $InstallDir = Join-Path (Get-HomeDir) '.pcb-auto' }
    $InstallDir = $InstallDir.TrimEnd('\', '/')
    if (-not ([IO.Path]::IsPathRooted($InstallDir))) {
        Fail 2 "-InstallDir must be an absolute path: $InstallDir"
    }
    $InstallDir = [IO.Path]::GetFullPath($InstallDir)

    $requestedVersion = ''
    if ($Version) {
        $requestedVersion = ($Version -replace '^[vV]', '').Trim()
        if ($requestedVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+') {
            Fail 2 "invalid -Version '$Version' (expected e.g. 1.3.0 or v1.3.0)"
        }
    }

    $isCheck = $Check.IsPresent
    Write-Step ("pcb-auto installer" + $(if ($isCheck) { ' (check mode: nothing will be written)' } else { '' }))
    Write-Detail "target install dir: $InstallDir"
    Write-Detail "preserve mode: $(if ($script:Preserve) { 'ON (existing files are kept)' } else { 'off (replaced)' })"

    # ---------------------------------------------------------- resolve the source
    $assetPath = ''
    $sumsPath = ''
    $sourceKind = ''
    $downloadBase = ''
    $sumsVersion = ''

    if ($From) {
        $fromPath = Resolve-UserPath $From
        if (Test-Path -LiteralPath $fromPath -PathType Container) {
            $sumsPath = Join-Path $fromPath 'SHA256SUMS.txt'
            if (-not (Test-Path -LiteralPath $sumsPath)) {
                Fail 1 "SHA256SUMS.txt not found in $fromPath. Refusing to install unverified files."
            }
            $sourceKind = $fromPath
        } elseif (Test-Path -LiteralPath $fromPath -PathType Leaf) {
            $assetPath = $fromPath
            $sumsPath = Join-Path (Split-Path -Parent $fromPath) 'SHA256SUMS.txt'
            if (-not (Test-Path -LiteralPath $sumsPath)) {
                Fail 1 "SHA256SUMS.txt not found next to $fromPath. Refusing to install an unverified tarball."
            }
            $sourceKind = Split-Path -Parent $fromPath
        } else {
            Fail 2 "-From path does not exist: $fromPath"
        }
    } else {
        if ($requestedVersion) {
            $tag = "v$requestedVersion"
            Write-Step "Resolving the release from GitHub (pinned: $tag)"
        } else {
            Write-Step 'Resolving the latest release from GitHub'
            $tag = Get-LatestTag
            if ($tag -match '^v') { $requestedVersion = $tag.Substring(1) } else { $requestedVersion = $tag }
            Write-Step "Latest release: $tag"
        }
        $downloadBase = "https://github.com/$($script:Repo)/releases/download/$tag"
        $sourceKind = $downloadBase
        $script:TempRoot = Join-Path ([IO.Path]::GetTempPath()) ('pcb-auto-install-' + [Guid]::NewGuid().ToString('N'))
        [void](New-Item -ItemType Directory -Path $script:TempRoot -Force)
        $sumsPath = Join-Path $script:TempRoot 'SHA256SUMS.txt'
        # Checksums must come from the primary host only; the mirror is an availability
        # fallback for assets, never the source of truth for a digest.
        $sumsResponse = Invoke-HttpGet -Uri "$downloadBase/SHA256SUMS.txt" -OutFile $sumsPath -TimeoutSec 120
        if (-not $sumsResponse.Ok) {
            if ($sumsResponse.Status -eq 404) {
                Fail 1 "Release $tag has no SHA256SUMS.txt. Refusing to install without integrity data."
            }
            if ($sumsResponse.Status -eq 0) {
                Fail 2 ("Could not download SHA256SUMS.txt ($($sumsResponse.Error))." + "`n" +
                    '  Retry, or pass -From <local release dir> / PCB_AUTO_GITHUB_PROXY for assets.')
            }
            Fail 2 "SHA256SUMS.txt returned HTTP $($sumsResponse.Status); nothing installed."
        }
        Write-Ok 'SHA256SUMS.txt downloaded from the release'
    }

    # ---------------------------------------------------------- read + pick the asset
    $sums = Read-SumsFile -Path $sumsPath
    if ($sums.Errors.Count -gt 0) {
        Fail 1 ("SHA256SUMS.txt has unparsable lines:" + "`n  " + (($sums.Errors | Select-Object -First 5) -join "`n  "))
    }
    if ($sums.Version) { $sumsVersion = $sums.Version }

    if (-not $assetPath) {
        $expectedName = ''
        if ($requestedVersion) { $expectedName = "pcb-auto-$requestedVersion.tgz" }
        if ($expectedName -and $sums.Entries.ContainsKey($expectedName)) {
            $assetName = $expectedName
        } else {
            $candidates = @($sums.Entries.Keys | Where-Object { $_ -match '^pcb-auto-([0-9]+\.[0-9]+\.[0-9]+[^/]*)\.tgz$' })
            if ($candidates.Count -eq 0) {
                Fail 1 "SHA256SUMS.txt lists no pcb-auto-<version>.tgz asset (found: $((@($sums.Entries.Keys)) -join ', '))"
            }
            if ($candidates.Count -gt 1) {
                if ($requestedVersion) {
                    Fail 1 "SHA256SUMS.txt has several pcb-auto tarballs and none for $requestedVersion; refusing to guess."
                }
                Fail 1 ("SHA256SUMS.txt has several pcb-auto tarballs ($($candidates -join ', ')); pass -Version to pick one.")
            }
            $assetName = $candidates[0]
        }
        $assetVersion = [regex]::Match($assetName, '^pcb-auto-([0-9]+\.[0-9]+\.[0-9]+[^/]*)\.tgz$').Groups[1].Value
        if ($requestedVersion -and $assetVersion -ne $requestedVersion) {
            Fail 1 "requested version $requestedVersion but SHA256SUMS.txt only offers $assetVersion"
        }
        if ($sumsVersion -and $sumsVersion -ne $assetVersion) {
            Fail 1 "SHA256SUMS.txt is internally inconsistent: version line says $sumsVersion, asset name says $assetVersion"
        }
        if ($downloadBase) {
            $assetPath = Join-Path $script:TempRoot $assetName
            Write-Step "Downloading $assetName"
            [void](Get-ReleaseAsset -Name $assetName -Destination $assetPath -BaseUrl $downloadBase)
        } else {
            $assetPath = Join-Path $sourceKind $assetName
            if (-not (Test-Path -LiteralPath $assetPath)) {
                Fail 1 "asset listed in SHA256SUMS.txt does not exist: $assetPath"
            }
        }
    } else {
        $assetName = Split-Path -Leaf $assetPath
        $nameMatch = [regex]::Match($assetName, '^pcb-auto-([0-9]+\.[0-9]+\.[0-9]+[^/]*)\.tgz$')
        if (-not $nameMatch.Success) {
            Fail 2 "cannot infer the version from '$assetName' (expected pcb-auto-<version>.tgz); rename it or pass -Version"
        }
        $assetVersion = $nameMatch.Groups[1].Value
        if ($requestedVersion -and $assetVersion -ne $requestedVersion) {
            Fail 1 "requested version $requestedVersion but the tarball is $assetVersion"
        }
        if ($sumsVersion -and $sumsVersion -ne $assetVersion) {
            Fail 1 "SHA256SUMS.txt is internally inconsistent: version line says $sumsVersion, tarball is $assetVersion"
        }
        if (-not $sums.Entries.ContainsKey($assetName)) {
            Fail 1 "no checksum for $assetName in SHA256SUMS.txt; refusing to install"
        }
    }
    $expectedVersion = $assetVersion

    # Commit to the version now: everything below cross-checks against it.
    Write-Step "Release: pcb-auto $expectedVersion  (asset: $assetName)"

    # ---------------------------------------------------------- SHA256 gate
    $expectedHash = $sums.Entries[$assetName]
    if (-not $expectedHash) {
        Fail 1 "missing/duplicate/invalid checksum for $assetName; nothing installed"
    }
    $assetBytes = (Get-Item -LiteralPath $assetPath).Length
    Write-Step "Verifying SHA256 of $assetName ($assetBytes bytes)"
    $actualHash = Get-Sha256 -Path $assetPath
    if ($actualHash -ne $expectedHash) {
        Write-Host "      expected $expectedHash" -ForegroundColor Red
        Write-Host "      actual   $actualHash" -ForegroundColor Red
        Fail 1 "checksum mismatch for $assetName; nothing installed"
    }
    Write-Ok "sha256 verified: $assetName"

    # ---------------------------------------------------------- archive shape
    $sysRoot = Get-EnvValue 'SystemRoot'
    $tarExe = ''
    if ($sysRoot) {
        $candidateTar = Join-Path (Join-Path $sysRoot 'System32') 'tar.exe'
        if (Test-Path -LiteralPath $candidateTar) { $tarExe = $candidateTar }
    }
    if (-not $tarExe) {
        $found = Get-Command -Name 'tar.exe' -CommandType Application -ErrorAction SilentlyContinue
        if ($null -ne $found) { $tarExe = (@($found)[0]).Source }
    }
    if (-not $tarExe) {
        Fail 2 'tar.exe not found (it ships with Windows 10 1803+). Update Windows, or extract the tarball manually.'
    }

    $listing = Invoke-Native -FilePath $tarExe -Arguments @('-tzf', $assetPath)
    if ($listing.ExitCode -ne 0) {
        Fail 1 "the tarball cannot be read by tar (exit $($listing.ExitCode)); nothing installed.`n$($listing.Output)"
    }
    $listedEntries = @($listing.Output -split "`n" | ForEach-Object { $_.TrimEnd('/') } | Where-Object { $_ })
    if ($listedEntries -notcontains 'package.json') {
        Fail 1 'the tarball has no package.json at its root (not a pcb-auto release); nothing installed'
    }
    if ($listedEntries -notcontains 'cli/pcb.mjs') {
        Fail 1 'the tarball has no cli/pcb.mjs; nothing installed'
    }
    # Read package.json out of the archive without extracting anything (tar -O).
    $pkgProbe = Invoke-Native -FilePath $tarExe -Arguments @('-xzf', $assetPath, '-O', 'package.json')
    if ($pkgProbe.ExitCode -ne 0) {
        Fail 1 "cannot read package.json inside the tarball (exit $($pkgProbe.ExitCode)); nothing installed"
    }
    try {
        $archivePackage = ConvertFrom-Json $pkgProbe.Output
    } catch {
        Fail 1 "package.json inside the tarball is not valid JSON; nothing installed"
    }
    $archiveVersion = [string]$archivePackage.version
    if ($archiveVersion -ne $expectedVersion) {
        Fail 1 ("version mismatch: archive package.json says $archiveVersion, SHA256SUMS.txt says $expectedVersion; nothing installed")
    }
    Write-Ok "archive is pcb-auto $archiveVersion with $($listedEntries.Count) entries"

    # ---------------------------------------------------------- node / environment
    $nodeExe = Get-EnvValue 'PCB_AUTO_NODE'
    if (-not $nodeExe) {
        $found = Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue
        if ($null -ne $found) { $nodeExe = (@($found)[0]).Source }
    }
    if (-not $nodeExe -or -not (Test-Path -LiteralPath $nodeExe)) {
        Fail 2 'node was not found. Install Node.js >= 18.17 (https://nodejs.org), then re-run.'
    }
    $nodeProbe = Invoke-Native -FilePath $nodeExe -Arguments @('--version')
    if ($nodeProbe.ExitCode -ne 0) {
        Fail 2 "node found at $nodeExe but it does not run: $($nodeProbe.Output)"
    }
    $nodeVersionMatch = [regex]::Match($nodeProbe.Output, '(\d+)\.(\d+)\.(\d+)')
    if (-not $nodeVersionMatch.Success) { Fail 2 "cannot parse the node version: $($nodeProbe.Output)" }
    $nodeMajor = [int]$nodeVersionMatch.Groups[1].Value
    $nodeMinor = [int]$nodeVersionMatch.Groups[2].Value
    if ($nodeMajor -lt 18 -or ($nodeMajor -eq 18 -and $nodeMinor -lt 17)) {
        Fail 2 ("node $($nodeVersionMatch.Value) is too old; pcb-auto needs >= 18.17 (core/ops.mjs uses AbortSignal.any)")
    }
    Write-Ok "node $($nodeVersionMatch.Value) at $nodeExe"

    $existingVersion = ''
    $installedPkg = Join-Path $InstallDir 'package.json'
    if (Test-Path -LiteralPath $installedPkg) {
        try { $existingVersion = [string]((ConvertFrom-Json ([IO.File]::ReadAllText($installedPkg))).version) } catch { $existingVersion = '' }
    }

    if ($isCheck) {
        Write-Step 'Check summary'
        Write-Detail "target install dir : $InstallDir"
        Write-Detail "  currently installed: $(if ($existingVersion) { "pcb-auto $existingVersion" } else { 'nothing' })"
        Write-Detail "source             : $(if ($From) { $sourceKind } else { $downloadBase })"
        Write-Detail "release            : pcb-auto $expectedVersion (from SHA256SUMS.txt)"
        Write-Detail "asset              : $assetName ($assetBytes bytes)"
        Write-Detail "sha256             : $actualHash == expected  OK"
        Write-Detail "archive            : $($listedEntries.Count) entries, package.json $archiveVersion, cli/pcb.mjs present"
        Write-Detail "node               : $($nodeVersionMatch.Value)"
        Write-Detail "tar                : $tarExe"
        Write-Detail "preserve mode      : $(if ($script:Preserve) { 'ON' } else { 'off' })"
        Write-Host ''
        Write-Ok 'check passed - nothing was written'
        Remove-TempRoot
        exit 0
    }

    # ---------------------------------------------------------- extract to staging
    $parentDir = Split-Path -Parent $InstallDir
    if (-not (Test-Path -LiteralPath $parentDir)) {
        [void](New-Item -ItemType Directory -Path $parentDir -Force)
    }
    # Stage on the destination volume so the final rename is atomic (Move-Item cannot
    # rename a directory across drives).
    $stageDir = Join-Path $parentDir ('.pcb-auto-stage.' + [Guid]::NewGuid().ToString('N'))
    Write-Step "Extracting to a staging directory: $stageDir"
    [void](New-Item -ItemType Directory -Path $stageDir -Force)
    try {
        $extract = Invoke-Native -FilePath $tarExe -Arguments @('-xzf', $assetPath, '-C', $stageDir)
        if ($extract.ExitCode -ne 0) {
            Fail 1 "tar failed to extract the release (exit $($extract.ExitCode)); nothing installed.`n$($extract.Output)"
        }
        $stagePkg = Join-Path $stageDir 'package.json'
        if (-not (Test-Path -LiteralPath $stagePkg)) {
            Fail 1 'extracted archive has no package.json at its root; nothing installed'
        }
        $stageVersion = [string]((ConvertFrom-Json ([IO.File]::ReadAllText($stagePkg))).version)
        if ($stageVersion -ne $expectedVersion) {
            Fail 1 "version reconciliation failed before install: staged package.json=$stageVersion, release=$expectedVersion"
        }
        if (-not (Test-Path -LiteralPath (Join-Path $stageDir 'cli\pcb.mjs'))) {
            Fail 1 'extracted archive has no cli/pcb.mjs; nothing installed'
        }

        # ------------------------------------------------------ replace / merge
        if ($script:Preserve -and (Test-Path -LiteralPath $InstallDir)) {
            Write-Step 'Merging into the existing install (preserve mode: existing files are kept)'
            $kept = 0
            foreach ($file in @(Get-ChildItem -LiteralPath $stageDir -Recurse -File -Force)) {
                $relative = $file.FullName.Substring($stageDir.Length).TrimStart('\', '/').Replace('\', '/')
                $destination = Join-Path $InstallDir ($relative.Replace('/', '\'))
                # package.json is release metadata, not local config: keeping the old one
                # would make the version reconciliation below lie about what is installed.
                $overwrite = ($relative -eq 'package.json')
                if (-not $overwrite -and (Test-Path -LiteralPath $destination)) { $kept++; continue }
                $destinationDir = Split-Path -Parent $destination
                if (-not (Test-Path -LiteralPath $destinationDir)) {
                    [void](New-Item -ItemType Directory -Path $destinationDir -Force)
                }
                Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
            }
            Write-Ok "merged; $kept existing local file(s) were kept (package.json is always refreshed)"
        } else {
            $backupDir = ''
            if (Test-Path -LiteralPath $InstallDir) {
                $backupDir = "$InstallDir.previous-" + (Get-Date -Format 'yyyyMMddHHmmss')
                Write-Step "Moving the previous install aside: $backupDir"
                try {
                    Move-Item -LiteralPath $InstallDir -Destination $backupDir -Force
                } catch {
                    Fail 2 "could not move the existing install aside ($($_.Exception.Message)). Close anything using it and re-run."
                }
            }
            try {
                Move-Item -LiteralPath $stageDir -Destination $InstallDir -Force
            } catch {
                if ($backupDir -and (Test-Path -LiteralPath $backupDir)) {
                    try { Move-Item -LiteralPath $backupDir -Destination $InstallDir -Force } catch { }
                }
                Fail 2 "could not move the new tree into place ($($_.Exception.Message)); the previous install was restored"
            }
            if ($backupDir -and (Test-Path -LiteralPath $backupDir)) {
                Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
            }
            Write-Ok "installed -> $InstallDir"
        }
    } finally {
        if (Test-Path -LiteralPath $stageDir) {
            Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # ------------------------------------------------------ version reconciliation
    Write-Step 'Version reconciliation and smoke test'
    $installedPkg = Join-Path $InstallDir 'package.json'
    try {
        $installedVersion = [string]((ConvertFrom-Json ([IO.File]::ReadAllText($installedPkg))).version)
    } catch {
        Fail 1 "installed package.json is unreadable after install; the install is NOT complete: $($_.Exception.Message)"
    }
    if ($installedVersion -ne $expectedVersion) {
        Fail 1 ("version reconciliation failed: installed package.json=$installedVersion, SHA256SUMS.txt=$expectedVersion. The install is NOT complete.")
    }
    Write-Ok "package.json version = $installedVersion (matches SHA256SUMS.txt)"

    $cliPath = Join-Path $InstallDir 'cli\pcb.mjs'
    $cliProbe = Invoke-Native -FilePath $nodeExe -Arguments @($cliPath, 'list') -WorkingDirectory $InstallDir
    if ($cliProbe.ExitCode -ne 0) {
        Fail 1 ("the installed CLI does not run: node cli/pcb.mjs list exited $($cliProbe.ExitCode)" + "`n" + $cliProbe.Output)
    }
    if ($cliProbe.Output -notmatch '"ok"\s*:\s*true') {
        Fail 1 ("the installed CLI printed no ok:true JSON envelope; the install is NOT complete." + "`n" + $cliProbe.Output)
    }
    Write-Ok 'node cli/pcb.mjs list -> ok:true'

    # ------------------------------------------------------ PATH (user scope only)
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    if (-not (Test-PathContains $userPath $InstallDir) -and -not (Test-PathContains $machinePath $InstallDir)) {
        if ($AddToPath) {
            $current = ''
            if ($null -ne $userPath) { $current = [string]$userPath }
            $updated = $current.TrimEnd(';')
            if ($updated) { $updated = "$updated;$InstallDir" } else { $updated = $InstallDir }
            [Environment]::SetEnvironmentVariable('Path', $updated, 'User')
            $env:Path = "$env:Path;$InstallDir"
            Write-Ok "added to the USER PATH: $InstallDir"
            Write-Detail 'open a new terminal for other programs to see it'
            Write-Detail ("undo: [Environment]::SetEnvironmentVariable('Path', '{0}', 'User')" -f $current)
        } else {
            Write-Warn "$InstallDir is not in your user PATH (the machine PATH was never touched)"
            Write-Detail 'Add it yourself if you want a bare "pcb" command:'
            Write-Detail ("  [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';{0}', 'User')" -f $InstallDir)
            Write-Detail 'or re-run this installer with -AddToPath. Nothing was changed without asking.'
        }
    } else {
        Write-Ok "$InstallDir is already in PATH"
    }

    # ------------------------------------------------------ next steps
    Write-Host ''
    Write-Ok "pcb-auto $installedVersion installed -> $InstallDir"
    Write-Host ''
    Write-Host 'Next steps:'
    Write-Host '  1. Use it right away (no PATH change needed):'
    Write-Host "       node `"$InstallDir\cli\pcb.mjs`" list"
    Write-Host "       node `"$InstallDir\cli\pcb.mjs`" fabcheck examples/d1"
    Write-Host ''
    Write-Host '  2. Connect an AI client (19 clients, prints config; --write only edits the repo):'
    Write-Host "       node `"$InstallDir\install\install.mjs`" --list"
    Write-Host "       node `"$InstallDir\install\install.mjs`""
    Write-Host ''
    Write-Host '  3. MCP server (any MCP client):'
    Write-Host "       node `"$InstallDir\mcp\server.mjs`"   (stdio; set PCB_AUTO_ROOT=$InstallDir)"
    Write-Host ''
    Write-Warn 'Installed and runnable is NOT the same as "can draw a board".'
    Write-Detail 'build needs Windows + PowerShell 7 + LCEDA Pro 4.1.111 (lceda-pro.exe --owner).'
    Write-Detail 'idea-to-design / fabcheck / census / verify / doctor are the cross-platform ops.'
    Write-Detail 'Optional: run npm install in the install dir to enable the acorn/eslint-scope check in doctor (they are dev deps, not shipped).'
    Write-Host ''
    Write-Host "Docs: https://github.com/$($script:Repo)  (install/README.md explains checksums and boundaries)"
    Remove-TempRoot
    exit 0
} catch {
    Fail 2 ("unexpected error: " + $_.Exception.Message + "`n" + $_.ScriptStackTrace)
}
