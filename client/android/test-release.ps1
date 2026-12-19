$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot 'signing-inputs.ps1')
$names = 'QMDJ_ANDROID_KEYSTORE_BASE64','QMDJ_ANDROID_KEY_ALIAS','QMDJ_ANDROID_STORE_PASSWORD','QMDJ_ANDROID_KEY_PASSWORD'
foreach ($absent in $names) {
    $inputs = @{}
    foreach ($name in $names) { if ($name -ne $absent) { $inputs[$name] = 'test' } }
    try {
        Assert-AndroidSigningInputs -Values $inputs
        throw '意外接受了不完整的签名配置。'
    } catch {
        if ($_.Exception.Message -notlike "缺少 $absent*") { throw }
    }
}
$inputs[$absent] = 'test'
Assert-AndroidSigningInputs -Values $inputs
$inputs['QMDJ_ANDROID_KEY_ALIAS'] = 'androiddebugkey'
try {
    Assert-AndroidSigningInputs -Values $inputs
    throw '意外接受了调试签名。'
} catch {
    if ($_.Exception.Message -notlike '调试签名不能*') { throw }
}

$root = Join-Path $PSScriptRoot 'build'
$case = Join-Path $root ('manifest-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $case -Force | Out-Null
$manifest = Join-Path $PSScriptRoot 'release-files.ps1'
$win = Join-Path $case 'qmdj-setup-1.2.3.exe'
$apk = Join-Path $case 'qmdj-android-1.2.3.apk'
$sums = Join-Path $case 'SHA256SUMS'
try {
    [IO.File]::WriteAllText($win, 'win')
    & $manifest -Dist $case -Version '1.2.3'
    $first = (Get-FileHash $win -Algorithm SHA256).Hash.ToLowerInvariant() + "  qmdj-setup-1.2.3.exe`n"
    if ([IO.File]::ReadAllText($sums) -cne $first -or [IO.File]::ReadAllBytes($sums)[0] -eq 239) {
        throw '仅 Windows 发布的校验清单有误。'
    }
    try {
        & $manifest -Dist $case -Version '1.2.3' -IncludeAndroid
        throw '缺失 APK 时不应继续。'
    } catch {
        if ($_.Exception.Message -notlike '安装包缺失*') { throw }
    }
    [IO.File]::WriteAllText($apk, 'apk')
    & $manifest -Dist $case -Version '1.2.3' -IncludeAndroid
    $second = (Get-FileHash $apk -Algorithm SHA256).Hash.ToLowerInvariant() + "  qmdj-android-1.2.3.apk`n"
    if ([IO.File]::ReadAllText($sums) -cne ($first + $second)) { throw '双平台校验清单有误。' }
} finally {
    foreach ($item in $win, $apk, $sums) {
        if (Test-Path -LiteralPath $item -PathType Leaf) { Remove-Item -LiteralPath $item }
    }
    [IO.Directory]::Delete($case)
}
Write-Host '签名配置和两种发布清单验证通过。'
