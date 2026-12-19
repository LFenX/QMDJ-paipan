[CmdletBinding()]
param(
    [string]$Version,
    [string]$AccountURL = '',
    [string]$CompilerPath,
    [string]$LicensePublicKey = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $CompilerPath) {
    $command = Get-Command ISCC.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $CompilerPath = $command.Source }
    else { $CompilerPath = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe' }
}
if (-not (Test-Path -LiteralPath $CompilerPath -PathType Leaf)) {
    throw '找不到 Inno Setup 6，请用 -CompilerPath 指定 ISCC.exe。'
}
$CompilerPath = (Resolve-Path -LiteralPath $CompilerPath).Path
if (-not $Version) {
    $Version = (Get-Content (Join-Path $root 'web\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}

# 每次重新编译，避免把上一轮联调地址或版本带进安装包。
if (-not $LicensePublicKey) {
    Write-Warning '未启用激活限制，安装包仅供本机开发测试。'
}
& (Join-Path $PSScriptRoot 'build.ps1') -Version $Version -AccountURL $AccountURL -LicensePublicKey $LicensePublicKey
$payload = Join-Path $root 'build\qmdj.exe'
$info = (go version -m $payload) -join ' '
if ($LASTEXITCODE -ne 0 -or $info -notmatch 'GOOS=windows' -or $info -notmatch 'GOARCH=amd64' -or
    $info -notmatch 'CGO_ENABLED=0' -or $info -notmatch '-tags=webui') {
    throw '安装包需要嵌入网页的 Windows x64 无 cgo 客户端。'
}
& (Join-Path $PSScriptRoot 'installer-art.ps1')
& $CompilerPath /Q "/DAppVersion=$Version" (Join-Path $PSScriptRoot 'qmdj.iss')
if ($LASTEXITCODE -ne 0) { throw '安装包编译失败。' }
$front = Join-Path $root "build\qmdj-setup-$Version.exe"
$engine = Join-Path $root 'build\engine.exe'
try {
    & (Join-Path $PSScriptRoot 'wrap-installer.ps1') -Engine $engine -Version $Version -OutputFile $front
}
finally {
    Remove-Item -LiteralPath $engine
}
Write-Host "已生成 client\build\qmdj-setup-$Version.exe"
