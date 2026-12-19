[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')]
    [string]$Version
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot "build/qmdj-android-$Version-release-unsigned.apk"
$tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$badging = & (Join-Path $tools 'aapt') dump badging $file
if ($LASTEXITCODE) { throw '无法读取 APK 元数据。' }
$major, $minor, $patch = [long[]]$Version.Split('.')
$code = 1 + 1000000 * $major + 1000 * $minor + $patch
if ($major -gt 2099 -or $minor -gt 999 -or $patch -gt 999 -or
    -not $badging[0].StartsWith("package: name='ink.lfen.qmdj' versionCode='$code' versionName='$Version'") -or
    ($badging -match '^application-debuggable') -or
    -not ($badging -match 'android[.]permission[.]REQUEST_INSTALL_PACKAGES')) {
    throw '安卓应用编号、版本、安装权限或调试标志不符合发布要求。'
}
Write-Host "已核对正式包 $Version，versionCode 为 $code。"
