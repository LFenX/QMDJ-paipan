[CmdletBinding(DefaultParameterSetName="Local")]
param(
    [Parameter(ParameterSetName="Local")]
    [string]$LocalFile = (Join-Path $PSScriptRoot "builtin.local.json"),
    [Parameter(Mandatory, ParameterSetName="Public")]
    [switch]$Bundle,
    [Parameter(ParameterSetName="Public")]
    [switch]$NoLogin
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
    Write-Host "正在检查独立构建环境…"
    if (-not (Test-Path -LiteralPath $python)) {
        if (-not (Get-Command py.exe -ErrorAction SilentlyContinue)) {
            throw "请安装带有 py 启动器的 64 位 Python 3.12。"
        }
        py -3.12 -I -m venv $venv
        if ($LASTEXITCODE -ne 0) { throw "创建构建环境失败，请检查 64 位 Python 3.12 是否可用。" }
    }
    & $python -I -m pip install --disable-pip-version-check --no-input --quiet -r (Join-Path $PSScriptRoot "requirements-build.txt")
    if ($LASTEXITCODE -ne 0) { throw "安装构建依赖失败，pip 退出码 $LASTEXITCODE。" }
    if ($Bundle) {
        Write-Host "正在生成公开下载包…"
        $options = @()
        if ($NoLogin) { $options += "--no-login" }
        & $python -I -X utf8 (Join-Path $PSScriptRoot "bundle.py") @options
    } else {
        Write-Host "正在生成单文件版和目录版…"
        & $python -I -X utf8 (Join-Path $PSScriptRoot "prepare_build.py") $LocalFile
    }
    if ($LASTEXITCODE -ne 0) { throw "打包失败，退出码 $LASTEXITCODE。" }
} finally {
    $env:TEMP, $env:TMP, $env:PIP_CACHE_DIR = $oldTemp, $oldTmp, $oldCache
}
