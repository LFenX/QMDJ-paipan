[CmdletBinding()]
param(
    [string]$Version,
    [string]$AccountURL = '',
    [string]$LicensePublicKey = '',
    [string]$Gradle = 'gradle',
    [switch]$Offline,
    [switch]$UnsignedRelease
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$web = Join-Path $root 'web'
$android = Join-Path $root 'android'
$staging = Join-Path $android 'build/ui'
$dist = Join-Path $root 'cmd/qmdj-engine/dist'
if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $web 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}
# 链接器会按空白切分参数，不能让外部输入追加选项。
if ($Version -cnotmatch '\A[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}\z') {
    throw '版本号格式错误。'
}
if ($AccountURL) {
    $address = $null
    if ($AccountURL -match '[\s\\''"@?#]' -or
        -not [Uri]::TryCreate($AccountURL, [UriKind]::Absolute, [ref]$address) -or
        -not $address.Host -or $address.Port -le 0 -or
        ($address.Scheme -ne 'https' -and $AccountURL -notmatch '\Ahttp://127\.0\.0\.1(?::[0-9]+)?(?:/|\z)')) {
        throw '账号服务须使用 HTTPS 或本机回环地址，不可带凭据、查询参数或片段。'
    }
}

$licenseMode = 'off'
if ($LicensePublicKey) {
    if ($LicensePublicKey -cnotmatch '\A[A-Za-z0-9+/]{43}=\z' -or
        [Convert]::ToBase64String([Convert]::FromBase64String($LicensePublicKey)) -cne $LicensePublicKey) {
        throw '激活公钥必须是以标准 Base64 编码的 32 字节公钥。'
    }
    $licenseMode = 'enforce'
}

$channel = 'debug'
if ($UnsignedRelease) {
    if ($Version -cnotmatch '\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z') {
        throw '发布版本号必须是三段数字。'
    }
    if ($licenseMode -ne 'enforce' -or $AccountURL -cne 'https://qmdj-auth.lfen.ink') {
        throw '正式包必须使用正式账号服务并启用许可校验。'
    }
    $channel = 'release'
}

function Invoke-AndroidBuildStep {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program 执行失败，退出码为 $LASTEXITCODE。" }
}

$previous = @($env:GOOS, $env:GOARCH, $env:CGO_ENABLED)
Push-Location -LiteralPath $root
try {
    # 安卓构建的浏览器目标不同，隔离编译输出，避免覆盖桌面版的 dist。
    New-Item -Path $staging -ItemType Directory -Force | Out-Null
    foreach ($item in @('src', 'public', 'dev', 'index.html', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'vite.config.ts')) {
        Copy-Item -LiteralPath (Join-Path $web $item) -Destination $staging -Recurse -Force
    }
    Set-Location -LiteralPath $staging
    $install = @('install', '--frozen-lockfile')
    $target = if ($UnsignedRelease) { ':app:assembleRelease' } else { ':app:assembleDebug' }
    $assemble = @('--no-daemon', $target, "-PqmdjVersion=$Version")
    if ($Offline) { $install += '--offline'; $assemble += '--offline' }
    Invoke-AndroidBuildStep 'pnpm' $install
    Invoke-AndroidBuildStep 'pnpm' @('exec', 'vite', 'build', '--target', 'chrome69', '--outDir', $dist, '--emptyOutDir')
    # 只在 APK 内嵌的资源中提供旧 WebView 所需的兼容处理。
    $css = [IO.File]::ReadAllText((Join-Path $android 'webview/compat.css'))
    $sheet = Get-ChildItem -LiteralPath (Join-Path $dist 'assets') -Filter 'index-*.css' | Select-Object -First 1
    [IO.File]::AppendAllText($sheet.FullName, [Environment]::NewLine + $css, [Text.UTF8Encoding]::new($false))
    $boot = Join-Path $dist 'boot.js'
    $shim = [IO.File]::ReadAllText((Join-Path $android 'webview/compat.js'))
    [IO.File]::WriteAllText($boot, $shim + [Environment]::NewLine + [IO.File]::ReadAllText($boot), [Text.UTF8Encoding]::new($false))

    Set-Location -LiteralPath $root
    # android/amd64 的外部链接需要 cgo，两种 ABI 统一使用无动态依赖的 Linux 可执行文件。
    $env:CGO_ENABLED = '0'
    $env:GOOS = 'linux'
    $flags = "-s -w -X main.version=$Version -X main.accountURL=$AccountURL"
    $flags += " -X main.channel=$channel -X main.licenseMode=$licenseMode -X main.licensePublicKey=$LicensePublicKey"
    foreach ($arch in @('arm64','amd64')) {
        $env:GOARCH = $arch
        $abi = if ($arch -eq 'arm64') { 'arm64-v8a' } else { 'x86_64' }
        $out = Join-Path $android "app/build/engine/$channel/$abi/libqmdj.so"
        Invoke-AndroidBuildStep 'go' @('build', '-tags', 'qmdj_mobile,webui', '-trimpath', '-ldflags', $flags, '-o', $out, './cmd/qmdj-engine')
    }

    Set-Location -LiteralPath $android
    Invoke-AndroidBuildStep $Gradle $assemble
    $variant = if ($UnsignedRelease) { 'release-unsigned' } else { 'debug' }
    $file = "app/build/outputs/apk/$channel/app-$variant.apk"
    $output = Join-Path $android "build/qmdj-android-$Version-$variant.apk"
    Copy-Item -LiteralPath $file -Destination $output -Force
    Get-Item -LiteralPath $output
} finally {
    $env:GOOS, $env:GOARCH, $env:CGO_ENABLED = $previous
    Pop-Location
}
