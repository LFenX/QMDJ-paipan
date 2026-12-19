[CmdletBinding()]
param([string]$Version)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $root 'web/package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}
if ($Version -cnotmatch '\A[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}\z') {
    throw '版本号格式有误。'
}
$previousCGO = $env:CGO_ENABLED
try {
    $env:CGO_ENABLED = '0'
    go -C $root build -trimpath -ldflags "-s -w -X main.version=$Version" -o build/qmdj-api.exe ./cmd/qmdj-api
    if ($LASTEXITCODE -ne 0) { throw '官方 API 编译失败。' }
    Write-Host "已生成 client\build\qmdj-api.exe（$Version）"
}
finally {
    $env:CGO_ENABLED = $previousCGO
}
