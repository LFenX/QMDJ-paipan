[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^emulator-[0-9]+$')]
    [string]$Serial,
    [string]$Adb = 'adb'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Invoke-GoldenDevice {
    & $Adb -s $Serial @args
    if ($LASTEXITCODE -ne 0) { throw "模拟器 $Serial 上的黄金样本验证失败。" }
}

if ((Invoke-GoldenDevice shell getprop ro.kernel.qemu) -ne '1') { throw '请选择测试模拟器。' }
$abi = (Invoke-GoldenDevice shell getprop ro.product.cpu.abi).Trim()
$arch = switch ($abi) {
    'arm64-v8a' { 'arm64' }
    'x86_64' { 'amd64' }
    default { throw "不支持的设备架构 $abi。" }
}
$previous = @($env:GOOS, $env:GOARCH, $env:CGO_ENABLED)
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $env:CGO_ENABLED = '0'
    $env:GOOS = 'linux'
    $env:GOARCH = $arch
    $output = Join-Path $PSScriptRoot "build/paipan-$arch.test"
    go test -c -trimpath -tags qmdj_mobile -o $output ./internal/paipan
    if ($LASTEXITCODE -ne 0) { throw '黄金样本测试程序编译失败。' }
    # 保持与仓库相同的相对路径，直接运行电脑版的断言和样本。
    $dest = '/data/local/tmp/qmdj-android-tests'
    $work = "$dest/client/internal/paipan"
    Invoke-GoldenDevice shell mkdir -p $work
    Invoke-GoldenDevice push (Resolve-Path -LiteralPath '../golden').Path "$dest/"
    Invoke-GoldenDevice push $output "$work/check"
    Invoke-GoldenDevice shell "cd $work && chmod 700 check && ./check -test.v -test.count=1 -test.run Golden"
} finally {
    $env:GOOS, $env:GOARCH, $env:CGO_ENABLED = $previous
    Pop-Location
}
