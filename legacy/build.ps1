[CmdletBinding()]
param(
    [string]$LocalFile = (Join-Path $PSScriptRoot "builtin.local.json")
)
$ErrorActionPreference = "Stop"
$build = Join-Path $PSScriptRoot "build"
$venv = Join-Path $build "pack-env"
$python = Join-Path $venv "Scripts\python.exe"
$oldTemp, $oldTmp, $oldCache = $env:TEMP, $env:TMP, $env:PIP_CACHE_DIR
try {
    New-Item -ItemType Directory -Path $build -Force | Out-Null
    $env:TEMP = $env:TMP = $build
    $env:PIP_CACHE_DIR = Join-Path $build "pip-cache"
    if (-not (Test-Path -LiteralPath $python)) {
        py -3.12 -I -m venv $venv
        if ($LASTEXITCODE -ne 0) { throw "Python 3.12 x64" }
    }
    & $python -I -m pip install --disable-pip-version-check --no-input --quiet -r (Join-Path $PSScriptRoot "requirements-build.txt")
    if ($LASTEXITCODE -ne 0) { throw "pip $LASTEXITCODE" }
    & $python -I -X utf8 (Join-Path $PSScriptRoot "prepare_build.py") $LocalFile
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller $LASTEXITCODE" }
} finally {
    $env:TEMP, $env:TMP, $env:PIP_CACHE_DIR = $oldTemp, $oldTmp, $oldCache
}
