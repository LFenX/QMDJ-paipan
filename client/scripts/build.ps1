[CmdletBinding()]
param(
    [string]$Version,
    [string]$AccountURL = '',
    [string]$LicensePublicKey = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$web = Join-Path $root 'web'
if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $web 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}
# 链接器按空格切分参数，不能让外部输入追加编译选项。
if ($Version -cnotmatch '\A[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}\z') {
    throw '版本号应以字母或数字开头，只允许字母、数字、点、加号、下划线和连字符，最长 64 位。'
}
if ($AccountURL) {
    $address = $null
    if ($AccountURL -match '[\s\\''"@?#]' -or
        -not [Uri]::TryCreate($AccountURL, [UriKind]::Absolute, [ref]$address) -or
        -not $address.Host -or $address.Port -le 0 -or
        ($address.Scheme -ne 'https' -and $AccountURL -notmatch '\Ahttp://127\.0\.0\.1(?::[0-9]+)?(?:/|\z)')) {
        throw '请使用 HTTPS 账号服务地址，本机联调可用 http://127.0.0.1 加端口。地址不能带凭据、查询参数或片段。'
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

Push-Location -LiteralPath $web
try {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败。' }
    pnpm run build
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
}
finally { Pop-Location }

$previousCGO = $env:CGO_ENABLED
Push-Location -LiteralPath $root
try {
    $env:CGO_ENABLED = '0'
    $flags = "-s -w -H windowsgui -X main.version=$Version -X main.accountURL=$AccountURL"
    $flags += " -X main.licenseMode=$licenseMode -X main.licensePublicKey=$LicensePublicKey"
    go build -trimpath -tags webui -ldflags $flags -o build/qmdj.exe ./cmd/qmdj
    if ($LASTEXITCODE -ne 0) { throw '客户端编译失败。' }
    & (Join-Path $PSScriptRoot 'set-icon.ps1') (Join-Path $root 'build\qmdj.exe') -Version $Version
    Write-Host "已生成 client\build\qmdj.exe（$Version）"
}
finally {
    $env:CGO_ENABLED = $previousCGO
    Pop-Location
}
