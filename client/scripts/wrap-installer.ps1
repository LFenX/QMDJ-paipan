[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Engine,
    [Parameter(Mandatory)][ValidatePattern('\A[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}\z')][string]$Version,
    [Parameter(Mandatory)][string]$OutputFile,
    [ValidatePattern('^[0-9a-f]{32}$')][string]$FixtureID,
    [ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$LaunchHash
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tags = 'setuppayload'
$flags = "-s -w -H windowsgui -X main.version=$Version"
if ($FixtureID) {
    $tags += ',setupfixture'
    $flags += " -X main.fixtureID=$FixtureID -X main.launchHash=$LaunchHash"
}
$payload = Join-Path $root 'cmd\qmdj-setup\payload'
$previousCGO = $env:CGO_ENABLED
# 并发构建不能共用同一份嵌入文件，尤其不能把测试安装包混进正式版本。
New-Item -ItemType Directory -Path $payload -ErrorAction Stop | Out-Null
try {
    $env:CGO_ENABLED = '0'
    Copy-Item -LiteralPath $Engine -Destination (Join-Path $payload 'engine.exe')
    Copy-Item -LiteralPath (Join-Path (Split-Path $root -Parent) 'assets\qmdj.png') -Destination (Join-Path $payload 'icon.png')
    go -C $root build -trimpath -tags $tags -ldflags $flags -o $OutputFile ./cmd/qmdj-setup
    if ($LASTEXITCODE -ne 0) { throw '安装窗口编译失败。' }
    & (Join-Path $PSScriptRoot 'set-icon.ps1') -Path $OutputFile -Version $Version -Setup
}
finally {
    $env:CGO_ENABLED = $previousCGO
    foreach ($name in @('engine.exe','icon.png')) {
        $file = Join-Path $payload $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    [IO.Directory]::Delete($payload, $false)
}
