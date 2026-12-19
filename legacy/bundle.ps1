[CmdletBinding()]
param([switch]$NoLogin)

$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "build.ps1") -Bundle -NoLogin:$NoLogin
