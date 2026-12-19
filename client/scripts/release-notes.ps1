[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('\Av(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')][string]$Tag,
    [string]$Markdown = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../CHANGELOG.md') -Raw -Encoding UTF8)
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$version = $Tag.Substring(1)
$sections = @($Markdown -split '(?m)^##[ \t]+' | Select-Object -Skip 1 | Where-Object {
    ($_ -split '\r?\n', 2)[0].Trim() -ceq $version
})
if ($sections.Count -ne 1) { throw "CHANGELOG.md 需要且只能有一个「## $version」标题。" }
$parts = $sections[0] -split '\r?\n', 2
if ($parts.Count -ne 2 -or !$parts[1].Trim()) { throw "CHANGELOG.md 中 $version 的发布说明为空。" }
$parts[1].Trim()
