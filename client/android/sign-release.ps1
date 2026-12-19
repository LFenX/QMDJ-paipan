[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')]
    [string]$Version
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_EVENT_NAME -cne 'push' -or
    $env:GITHUB_REF -cne "refs/tags/v$Version" -or $env:QMDJ_RELEASE_ANDROID -ne 'true') {
    throw '仅允许在已启用安卓发布的版本标签工作流中签名。'
}
. (Join-Path $PSScriptRoot 'signing-inputs.ps1')
Assert-AndroidSigningInputs -Values @{
    QMDJ_ANDROID_KEYSTORE_BASE64 = $env:QMDJ_ANDROID_KEYSTORE_BASE64
    QMDJ_ANDROID_KEY_ALIAS = $env:QMDJ_ANDROID_KEY_ALIAS
    QMDJ_ANDROID_STORE_PASSWORD = $env:QMDJ_ANDROID_STORE_PASSWORD
    QMDJ_ANDROID_KEY_PASSWORD = $env:QMDJ_ANDROID_KEY_PASSWORD
}
$tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$signer = Join-Path $tools 'apksigner'
$inputFile = Join-Path $PSScriptRoot "build/qmdj-android-$Version-release-unsigned.apk"
$outputFile = Join-Path $PSScriptRoot "build/qmdj-android-$Version.apk"
$store = Join-Path $env:RUNNER_TEMP ("qmdj-" + [Guid]::NewGuid().ToString('N') + '.keystore')
if (-not (Test-Path -LiteralPath $inputFile -PathType Leaf)) { throw '未找到正式构建的未签名 APK。' }
if (Test-Path -LiteralPath $outputFile) { throw '签名输出路径已有文件，停止发布。' }
try {
    # 只有签名步骤读取临时文件，构建工具和制品目录不接触它。
    try {
        $bytes = [Convert]::FromBase64String($env:QMDJ_ANDROID_KEYSTORE_BASE64)
        $options = [IO.FileStreamOptions]::new()
        $options.Mode = [IO.FileMode]::CreateNew
        $options.Access = [IO.FileAccess]::Write
        $options.UnixCreateMode = [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite
        $stream = [IO.File]::Open($store, $options)
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    } catch {
        throw '无法还原安卓签名文件。'
    }
    & $signer sign --ks $store --ks-key-alias $env:QMDJ_ANDROID_KEY_ALIAS `
        --ks-pass env:QMDJ_ANDROID_STORE_PASSWORD --key-pass env:QMDJ_ANDROID_KEY_PASSWORD `
        --out $outputFile $inputFile *> $null
    if ($LASTEXITCODE) { throw 'APK 签名失败，停止发布。' }
    $info = & $signer verify --verbose --print-certs $outputFile 2>&1
    if ($LASTEXITCODE -or -not ($info -match 'certificate DN:') -or ($info -match 'CN=Android Debug')) {
        throw 'APK 的正式签名验证失败，停止发布。'
    }
} finally {
    if (Test-Path -LiteralPath $store -PathType Leaf) { Remove-Item -LiteralPath $store -Force }
}
