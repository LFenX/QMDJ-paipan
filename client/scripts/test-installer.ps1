[CmdletBinding()]
param([string]$CompilerPath = (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'))

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $root 'build'
$payload = Join-Path $build 'qmdj.exe'
$hash = (Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
$id = [guid]::NewGuid().ToString('N')
$testRoot = Join-Path $build ('setup-test-' + $id)
$program = Join-Path $testRoot 'Programs\QMDJ-paipan'
$shortcut = Join-Path $testRoot 'Menu\奇门遁甲排盘.lnk'
$profile = Join-Path $testRoot 'QMDJ-paipan'
$marker = Join-Path $profile 'window.json'
$account = Join-Path $profile 'account.dat'
$inputFile = Join-Path $testRoot 'input\qmdj.exe'
$logs = Join-Path $profile 'setup'

function New-QmdjTestInstaller([string]$Version, [string]$LaunchHash) {
    $out = Join-Path $testRoot "qmdj-setup-$Version.exe"
    & $CompilerPath /Q "/DAppVersion=$Version" "/DTestRoot=$testRoot" "/DTestTag=$id" (Join-Path $PSScriptRoot 'qmdj.iss')
    if ($LASTEXITCODE -ne 0) { throw '隔离安装引擎构建失败。' }
    $extra = @{}
    if ($LaunchHash) { $extra['LaunchHash'] = $LaunchHash }
    & (Join-Path $PSScriptRoot 'wrap-installer.ps1') -Engine (Join-Path $testRoot 'engine-test.exe') -Version $Version -FixtureID $id -OutputFile $out @extra
    if ((Get-Item -LiteralPath $out).VersionInfo.ProductVersion -ne $Version) { throw '安装包版本不一致。' }
    return $out
}

function Invoke-QmdjTestPackage([string]$Path, [string[]]$Arguments = @('--silent'), [bool]$Success = $true) {
    $p = Start-Process -FilePath $Path -ArgumentList $Arguments -WindowStyle Hidden -PassThru -Wait
    if (($p.ExitCode -eq 0) -ne $Success) { throw "安装或卸载测试未达到预期，退出码 $($p.ExitCode)。" }
    if ([IO.File]::ReadAllText($marker) -ne '{"width":987}' -or [IO.File]::ReadAllText($account) -ne 'fixture') {
        throw '原有设置或登录文件被改动。'
    }
}

function Assert-QmdjInstalled([string]$Folder, [string]$Expected) {
    if ((Get-FileHash -LiteralPath (Join-Path $Folder 'qmdj.exe') -Algorithm SHA256).Hash -ne $Expected) {
        throw '安装文件与原程序不一致。'
    }
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw '未创建测试快捷方式。' }
    $shell = New-Object -ComObject WScript.Shell
    $target = $shell.CreateShortcut($shortcut).TargetPath
    if ($target -ne (Join-Path $Folder 'qmdj.exe')) { throw '快捷方式目标错误。' }
}

function Invoke-QmdjUninstall([string]$Folder) {
    Invoke-QmdjTestPackage (Join-Path $Folder 'unins000.exe') @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')
    foreach ($file in @('qmdj.exe','qmdj.ico','unins000.exe')) {
        if (Test-Path -LiteralPath (Join-Path $Folder $file)) { throw '卸载未移除程序文件。' }
    }
    if (Test-Path -LiteralPath $shortcut) { throw '卸载未移除快捷方式。' }
}

$previous = $env:QMDJ_TEST_INSTALL_DIR
$previousCGO = $env:CGO_ENABLED
try {
    $env:CGO_ENABLED = '0'
    $env:QMDJ_TEST_INSTALL_DIR = $null
    [void][IO.Directory]::CreateDirectory($profile)
    [void][IO.Directory]::CreateDirectory((Split-Path $inputFile -Parent))
    [IO.File]::WriteAllText($marker, '{"width":987}')
    [IO.File]::WriteAllText($account, 'fixture')
    Copy-Item -LiteralPath $payload -Destination $inputFile
    $old = New-QmdjTestInstaller '0.1.0'
    [void][IO.Directory]::CreateDirectory($program)
    $unrelated = Join-Path $program '其他文件.txt'
    [IO.File]::WriteAllText($unrelated, 'fixture')
    Invoke-QmdjTestPackage $old
    Assert-QmdjInstalled ($program + '-2') $hash
    Invoke-QmdjUninstall ($program + '-2')
    if ((Test-Path -LiteralPath (Join-Path $program 'qmdj.exe')) -or [IO.File]::ReadAllText($unrelated) -ne 'fixture') {
        throw '没有排盘程序时不应覆盖原有目录。'
    }
    Remove-Item -LiteralPath $unrelated
    foreach ($round in 1..2) {
        Invoke-QmdjTestPackage $old
        Assert-QmdjInstalled $program $hash
    }
    $record = Join-Path $testRoot 'fixture-installed.json'
    Remove-Item -LiteralPath $record
    [IO.File]::WriteAllText($unrelated, 'fixture')
    Invoke-QmdjTestPackage $old
    Assert-QmdjInstalled $program $hash
    if (-not (Test-Path -LiteralPath $record) -or [IO.File]::ReadAllText($unrelated) -ne 'fixture') {
        throw '修复安装没有恢复登记或改动了原有文件。'
    }
    Write-Host '首次安装、覆盖、无登记修复和拒绝覆盖无关文件通过。'

    # 只有测试专用的小程序能在更新后自动打开，以免访问真实客户端。
    go -C $root build -tags setupfixture -trimpath -ldflags '-s -w -H windowsgui' -o $inputFile ./cmd/qmdj-setup/testdata
    if ($LASTEXITCODE -ne 0) { throw '测试用程序编译失败。' }
    $probeHash = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
    $next = New-QmdjTestInstaller '0.2.0' $probeHash
    $env:QMDJ_TEST_INSTALL_DIR = Join-Path $testRoot '不应使用'
    Invoke-QmdjTestPackage $next @('--silent','--update')
    Assert-QmdjInstalled $program $probeHash
    $opened = Join-Path $program 'opened.txt'
    if (-not (Test-Path -LiteralPath $opened)) { throw '更新后没有自动启动。' }
    Invoke-QmdjTestPackage $old @('--silent') $false
    Assert-QmdjInstalled $program $probeHash
    Invoke-QmdjUninstall $program
    if (-not (Test-Path -LiteralPath $opened)) { throw '卸载删除了不属于安装包的文件。' }
    Write-Host '保留位置升级、自动打开、拒绝降级、卸载保留数据通过。'

    $parent = Join-Path $testRoot '资料 目录'
    $conflict = Join-Path $parent 'QMDJ-paipan'
    [void][IO.Directory]::CreateDirectory($conflict)
    $other = Join-Path $conflict '说明.txt'
    [IO.File]::WriteAllText($other,'fixture')
    $env:QMDJ_TEST_INSTALL_DIR = $parent
    Invoke-QmdjTestPackage $old
    Assert-QmdjInstalled ($conflict + '-2') $hash
    Invoke-QmdjUninstall ($conflict + '-2')
    if (Test-Path -LiteralPath (Join-Path $conflict 'qmdj.exe')) { throw '预检失败后仍写入程序文件。' }
    $custom = Join-Path $testRoot '测试 位置'
    [void][IO.Directory]::CreateDirectory($custom)
    [IO.File]::WriteAllText((Join-Path $custom '已有内容.txt'),'fixture')
    $env:QMDJ_TEST_INSTALL_DIR = $custom
    Invoke-QmdjTestPackage $old
    $customProgram = Join-Path $custom 'QMDJ-paipan'
    Assert-QmdjInstalled $customProgram $hash
    Invoke-QmdjTestPackage $old
    Assert-QmdjInstalled $customProgram $hash
    Invoke-QmdjUninstall $customProgram
    if ([IO.File]::ReadAllText($other) -ne 'fixture') { throw '改动了其他文件。' }
    $files = @(Get-ChildItem -LiteralPath $logs -Filter 'install-*.log')
    if ($files.Count -ne 5) { throw '保留日志份数不正确。' }
    $text = ($files | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ' '
    if ($text -match '@|[A-Za-z]:\\|(?i)token' -or $text -notmatch '42%.*正在复制排盘程序' -or $text -notmatch '82%.*正在创建开始菜单快捷方式') {
        throw '进度或日志隐私校验失败。'
    }
    Write-Host '失败后重试、中文空格目录、实际进度和五份日志保留通过。'

    # 用仅含测试发布源的低版本运行本机接口，真实走完安装包下载和启动路径。
    go -C $root test -c -trimpath -ldflags '-s -w' -o $inputFile ./internal/api
    if ($LASTEXITCODE -ne 0) { throw '测试客户端编译失败。' }
    $lowHash = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
    $low = New-QmdjTestInstaller '0.1.9'
    $sandbox = Join-Path $testRoot '自动更新'
    $env:QMDJ_TEST_INSTALL_DIR = $sandbox
    Invoke-QmdjTestPackage $low
    $installed = Join-Path $sandbox 'qmdj.exe'
    $started = Join-Path $sandbox 'opened.txt'
    $bad = Join-Path $testRoot 'bad.fixture'
    [IO.File]::WriteAllText($bad,'invalid')
    $argsTest = @('-test.run=^TestInstalledUpdate$', '-test.timeout=40s')
    Invoke-QmdjTestPackage $installed $argsTest
    Assert-QmdjInstalled $sandbox $lowHash
    if (Test-Path -LiteralPath $started) { throw '校验失败时不应运行。' }
    if (Get-ChildItem -LiteralPath (Join-Path $profile 'updates') -File) { throw '未删除校验失败的安装包。' }
    Remove-Item -LiteralPath $bad
    Invoke-QmdjTestPackage $installed $argsTest
    Assert-QmdjInstalled $sandbox $probeHash
    if (-not (Test-Path -LiteralPath $started)) { throw '下载后没有打开新版本。' }
    Invoke-QmdjUninstall $sandbox
    Write-Host '坏包拒绝并删除、旧版再次启动、检查下载、重启更新、自动打开和保留用户数据通过。'
}
finally {
    $env:QMDJ_TEST_INSTALL_DIR = $previous
    $env:CGO_ENABLED = $previousCGO
}
