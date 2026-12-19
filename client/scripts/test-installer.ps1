[CmdletBinding()]
param(
    [string]$CompilerPath = (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$payload = Join-Path $root 'build\qmdj.exe'
$hash = (Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
$testRoot = Join-Path $root ('build\setup-test-' + [guid]::NewGuid().ToString('N'))
$program = Join-Path $testRoot 'Programs\QMDJ-paipan'
$installed = Join-Path $program 'qmdj.exe'
$shortcut = Join-Path $testRoot 'Menu\温氏奇门遁甲排盘.lnk'
$profile = Join-Path $testRoot 'QMDJ-paipan'
$marker = Join-Path $profile 'window.json'
$uninstaller = Join-Path $program 'unins000.exe'

function Invoke-QmdjTestPackage([string]$Path) {
    $p = Start-Process -FilePath $Path -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -WindowStyle Hidden -PassThru -Wait
    if ($p.ExitCode -ne 0) { throw "安装或卸载测试失败，退出码 $($p.ExitCode)。" }
}

# 用单独的目录代替开始菜单和用户目录，避免触碰现有安装、卸载登记和用户数据。
[void][IO.Directory]::CreateDirectory($profile)
[IO.File]::WriteAllText($marker, '{"width":987}')
& $CompilerPath /Q /DAppVersion=test "/DTestRoot=$testRoot" (Join-Path $PSScriptRoot 'qmdj.iss')
if ($LASTEXITCODE -ne 0) { throw '隔离安装包构建失败。' }
$setup = Join-Path $testRoot 'setup-test.exe'
foreach ($round in 1..2) {
    Invoke-QmdjTestPackage $setup
    if ((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne $hash) { throw '安装文件与原程序不一致。' }
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw '未创建开始菜单快捷方式。' }
    if ([IO.File]::ReadAllText($marker) -ne '{"width":987}') { throw '安装改动了原有设置。' }
    Write-Host "第 $round 次安装通过。"
}

Invoke-QmdjTestPackage $uninstaller
foreach ($file in @($installed, (Join-Path $program 'qmdj.ico'), $uninstaller, $shortcut)) {
    if (Test-Path -LiteralPath $file) { throw '卸载后仍有程序文件或快捷方式。' }
}
if ([IO.File]::ReadAllText($marker) -ne '{"width":987}') { throw '卸载改动了原有设置。' }
Write-Host '卸载通过，已保留用户数据。'
