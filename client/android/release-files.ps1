[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Dist,
    [Parameter(Mandatory)]
    [ValidatePattern('\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')]
    [string]$Version,
    [switch]$IncludeAndroid
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$names = @("qmdj-setup-$Version.exe")
if ($IncludeAndroid) { $names += "qmdj-android-$Version.apk" }
$lines = foreach ($name in $names) {
    $path = Join-Path $Dist $name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -eq 0) {
        throw "安装包缺失或为空，停止发布。请核对 $name。"
    }
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $name"
}
# 旧版 Windows 客户端要求文件名前是纯十六进制摘要，不能在第一行写 BOM。
[IO.File]::WriteAllText((Join-Path $Dist 'SHA256SUMS'), ($lines -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
