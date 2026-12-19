# Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# 临时编译器只安装在 GitHub 托管的临时运行器，不能更改开发者已有的工具或卸载登记。
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:QMDJ_RUNNER -ne 'github-hosted') {
    throw '请在本机使用已安装的 Inno Setup。'
}
$pin = '6.7.4'
$expected = 'a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c'
$setup = Join-Path $env:RUNNER_TEMP "innosetup-$pin.exe"
$dir = Join-Path $env:RUNNER_TEMP 'qmdj-inno'
Invoke-WebRequest -Uri "https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-$pin.exe" -OutFile $setup
if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $expected) { throw 'Inno Setup 校验失败。' }
$signature = Get-AuthenticodeSignature -LiteralPath $setup
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -ne 'Pyrsys B.V.') {
    throw 'Inno Setup 数字签名不正确。'
}
$arguments = @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/CURRENTUSER','/PORTABLE=0','/TASKS=','/NOICONS',('/DIR="' + $dir + '"'))
$p = Start-Process -FilePath $setup -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
$compiler = Join-Path $dir 'ISCC.exe'
if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw '安装临时编译器失败。' }
Write-Output $compiler
