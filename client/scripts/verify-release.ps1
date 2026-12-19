param([Parameter(Mandatory)][string]$Version)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$build = Join-Path (Split-Path -Parent $PSScriptRoot) 'build'
$app = Join-Path $build 'qmdj.exe'
$setup = Join-Path $build "qmdj-setup-$Version.exe"
foreach ($file in @($app,$setup)) {
    $info = (Get-Item -LiteralPath $file).VersionInfo
    if ($info.ProductVersion -cne $Version -or $info.ProductName -cne '奇门遁甲排盘') { throw '产品名或版本号不正确。' }
}
$bytes = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($app))
if ($bytes -match 'http://(?:localhost|127\.0\.0\.1):[0-9]+' -or $bytes -match 'QMDJ_TEST_INSTALL_DIR|bad\.fixture') {
    throw '程序中发现本机联调配置。'
}
$p = Start-Process -FilePath $app -ArgumentList '--verify-release' -WindowStyle Hidden -Wait -PassThru
if ($p.ExitCode -ne 0) { throw '请检查正式账号服务地址、激活限制与许可公钥。' }
Write-Host '版本、产品名、正式账号地址和激活配置已核对。'
