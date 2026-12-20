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
    # WScript.Shell 读取目标时会把表情符号替换成问号，使用资源管理器的 Unicode 接口。
    $shell = New-Object -ComObject Shell.Application
    $target = $shell.NameSpace((Split-Path $shortcut -Parent)).ParseName((Split-Path $shortcut -Leaf)).GetLink.Path
    if ($target -ne (Join-Path $Folder 'qmdj.exe')) { throw '快捷方式目标错误。' }
}

function Invoke-QmdjUninstall([string]$Folder) {
    Invoke-QmdjTestPackage (Join-Path $Folder 'unins000.exe') @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')
    foreach ($file in @('qmdj.exe','qmdj.ico','unins000.exe','unins000.dat','unins000.msg')) {
        if (Test-Path -LiteralPath (Join-Path $Folder $file)) { throw '卸载未移除程序文件。' }
    }
    if (Test-Path -LiteralPath $shortcut) { throw '卸载未移除快捷方式。' }
}

function Invoke-QmdjPathCase([string]$Label, [string]$Choice, [string]$Folder = $Choice, [switch]$Interruptions) {
    $env:QMDJ_TEST_INSTALL_DIR = $Choice
    Invoke-QmdjTestPackage $upgrade
    Assert-QmdjInstalled $Folder $upgradeHash
    $installed = Join-Path $Folder 'qmdj.exe'
    $opened = Join-Path $Folder 'opened.txt'
    $userData = Join-Path $Folder '我的资料.txt'
    [IO.File]::WriteAllText($userData, 'fixture')
    if ($Interruptions) {
        $flag = Join-Path $testRoot 'running.fixture'
        $running = Start-Process -FilePath $installed -WindowStyle Hidden -ArgumentList '--busy' -PassThru
        try {
            for ($n = 0; $n -lt 100 -and -not (Test-Path -LiteralPath $flag); $n++) { Start-Sleep -Milliseconds 100 }
            if (-not (Test-Path -LiteralPath $flag)) { throw '未能启动测试客户端。' }
            Invoke-QmdjTestPackage $next @('--silent') $false
            if ($running.HasExited) { throw '不应强制关闭运行中的程序。' }
            Assert-QmdjInstalled $Folder $upgradeHash
        }
        finally {
            if (Test-Path -LiteralPath $flag) { Remove-Item -LiteralPath $flag }
            if (-not $running.WaitForExit(5000)) { throw '测试客户端退出超时。' }
        }

        $env:QMDJ_TEST_DISK_FULL = '1'
        try { Invoke-QmdjTestPackage $next @('--silent') $false }
        finally { $env:QMDJ_TEST_DISK_FULL = $null }
        Assert-QmdjInstalled $Folder $upgradeHash
        if (Get-ChildItem -Force -LiteralPath $Folder -Filter '.qmdj-*.bak') { throw '失败后遗留备份。' }
    }
    $env:QMDJ_TEST_INSTALL_DIR = Join-Path $testRoot '不应使用'
    Invoke-QmdjTestPackage $installed @('--upgrade')
    Assert-QmdjInstalled $Folder $probeHash
    if ([IO.File]::ReadAllText($opened) -ne 'started') { throw '更新后没有从原位置打开。' }
    # 清除隔离登记，检查只凭上次留下的程序能否识别并修复。
    Remove-Item -LiteralPath $record
    $env:QMDJ_TEST_INSTALL_DIR = $Choice
    Invoke-QmdjTestPackage $next
    Assert-QmdjInstalled $Folder $probeHash
    if (-not (Test-Path -LiteralPath $record)) { throw '修复后没有登记。' }
    Invoke-QmdjUninstall $Folder
    if (@(Get-ChildItem -LiteralPath $Folder -Force).Count -ne 2) { throw '卸载后仍有安装文件。' }
    if ([IO.File]::ReadAllText($userData) -ne 'fixture' -or [IO.File]::ReadAllText($opened) -ne 'started') {
        throw '卸载改动了用户文件。'
    }
    Write-Host "$Label 安装、打开、软件内更新、原位修复和卸载通过。"
}

function Assert-QmdjRejected([string]$Choice, [string]$Reason) {
    $env:QMDJ_TEST_INSTALL_DIR = $Choice
    Invoke-QmdjTestPackage $upgrade @('--silent') $false
    $latest = Get-ChildItem -LiteralPath $logs -Filter 'install-*.log' | Sort-Object Name -Descending | Select-Object -First 1
    if ([IO.File]::ReadAllText($latest.FullName) -notmatch $Reason) { throw "缺少失败说明：$Reason" }
    if (Test-Path -LiteralPath $shortcut) { throw '失败后留下了快捷方式。' }
}

$previousFull = $env:QMDJ_TEST_DISK_FULL
$previousRoot = $env:QMDJ_TEST_UPDATE_ROOT
$previous = $env:QMDJ_TEST_INSTALL_DIR
$previousCGO = $env:CGO_ENABLED
try {
    $env:CGO_ENABLED = '0'
    $env:QMDJ_TEST_DISK_FULL = $null
    $env:QMDJ_TEST_INSTALL_DIR = $null
    if ($env:GITHUB_ACTIONS -eq 'true' -and $env:QMDJ_RUNNER -eq 'github-hosted') {
        go -C $root test -count=1 -v -run '^TestHostedSystemDriveRoot$' ./cmd/qmdj-setup
        if ($LASTEXITCODE -ne 0) { throw '系统盘根目录试写失败。' }
    }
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
    # 真实主包和不同名备份混放，验证清理时同时检查名称和主包。
    $stale = Join-Path $program '.qmdj-ABCDEFG2.bak'
    $lookalike = Join-Path $program '.qmdj-ABCDEFG3.bak'
    $personal = Join-Path $program '.qmdj-mybackup.bak'
    Copy-Item -LiteralPath $payload -Destination $stale
    Invoke-QmdjTestPackage $next @('--silent','--update')
    if (Test-Path -LiteralPath $stale) { throw '更新未清理旧版备份。' }
    Copy-Item -LiteralPath $payload -Destination $stale
    Copy-Item -LiteralPath $payload -Destination $personal
    Copy-Item -LiteralPath (Join-Path $program 'unins000.exe') -Destination $lookalike
    $otherHash = (Get-FileHash -LiteralPath $lookalike).Hash
    Assert-QmdjInstalled $program $probeHash
    $opened = Join-Path $program 'opened.txt'
    if (-not (Test-Path -LiteralPath $opened)) { throw '更新后没有自动启动。' }
    Invoke-QmdjTestPackage $old @('--silent') $false
    Assert-QmdjInstalled $program $probeHash
    Invoke-QmdjUninstall $program
    if ((Test-Path -LiteralPath $stale) -or (Get-FileHash -LiteralPath $personal).Hash -ne $hash -or
        (Get-FileHash -LiteralPath $lookalike).Hash -ne $otherHash) { throw '卸载没有准确识别本程序备份。' }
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

    $env:QMDJ_TEST_UPDATE_ROOT = $testRoot
    $expected = (Get-FileHash -LiteralPath $next -Algorithm SHA256).Hash
    go -C $root build -tags setupfixture -trimpath -ldflags "-s -w -H windowsgui -X main.id=$id -X main.expected=$expected" -o $inputFile ./cmd/qmdj-setup/testdata/upgrade
    if ($LASTEXITCODE -ne 0) { throw '路径测试客户端编译失败。' }
    $upgradeHash = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
    $upgrade = New-QmdjTestInstaller '0.1.8'
    foreach ($name in @('中文','two words','a&b','100%','a''b','a;b','a,b','a(b','{app}','a#b','😀')) {
        Invoke-QmdjPathCase $name (Join-Path $testRoot $name)
    }
    $slash = Join-Path $testRoot '结尾反斜杠'
    Invoke-QmdjPathCase '结尾反斜杠' ($slash + '\') $slash
    Invoke-QmdjPathCase '多级目录' (Join-Path $testRoot '尚未创建\多级\位置')
    $long = Join-Path $testRoot ('长' * (240 - $testRoot.Length - 1))
    Invoke-QmdjPathCase '240 个字符' $long
    $occupied = Join-Path $testRoot '非空'
    [void][IO.Directory]::CreateDirectory($occupied)
    $foreign = Join-Path $occupied 'QMDJ-paipan'
    [IO.File]::WriteAllText($foreign, 'fixture')
    Invoke-QmdjPathCase '同名文件占用子目录' $occupied ($foreign + '-2')
    if ([IO.File]::ReadAllText($foreign) -ne 'fixture') { throw '非本程序的同名文件被改动。' }
    Invoke-QmdjPathCase '非空同名目录' $conflict ($conflict + '-2')
    if ([IO.File]::ReadAllText($other) -ne 'fixture') { throw '无关目录被改动。' }
    Invoke-QmdjPathCase '运行中的程序' (Join-Path $testRoot '程序正在运行') -Interruptions

    $drive = 90..71 | ForEach-Object { ([string][char]$_ + ':') } |
        Where-Object { [Environment]::GetLogicalDrives() -notcontains ($_ + '\') } | Select-Object -First 1
    if (-not $drive) { throw '没有空闲盘符。' }
    Assert-QmdjRejected ($drive + '\missing') '找不到这个磁盘'
    Assert-QmdjRejected $foreign '文件名已被占用'
    foreach ($badName in @('CON','NUL.txt','COM1')) {
        Assert-QmdjRejected ($testRoot + '\' + $badName) '保留名'
    }
    foreach ($badName in @('无效.','无效 ')) {
        Assert-QmdjRejected ($testRoot + '\' + $badName) '点或空格'
    }
    Assert-QmdjRejected ($long + '长') '路径过长'
    if (Test-Path -LiteralPath (Join-Path $testRoot '无效')) { throw '无效目录留下了文件。' }
    $diskParent = Join-Path $testRoot '磁盘写满'
    $env:QMDJ_TEST_DISK_FULL = '1'
    try { Assert-QmdjRejected (Join-Path $diskParent '二级\程序') '磁盘空间不足' }
    finally { $env:QMDJ_TEST_DISK_FULL = $null }
    if (Test-Path -LiteralPath $diskParent) { throw '安装中断没有清理新建的目录。' }
    Write-Host '无效路径、保留名、盘符不存在、模拟磁盘写满后回滚通过。'

    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $blocked = Join-Path $testRoot '只读'
    [void][IO.Directory]::CreateDirectory($blocked)
    $original = Get-Acl -LiteralPath $blocked
    try {
        $acl = Get-Acl -LiteralPath $blocked
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'CreateFiles,CreateDirectories', 'Deny'))
        Set-Acl -LiteralPath $blocked -AclObject $acl
        Assert-QmdjRejected $blocked '没有写入权限.*默认位置'
        Assert-QmdjRejected (Join-Path $blocked '新目录') '没有写入权限.*默认位置'
        if (Get-ChildItem -Force -LiteralPath $blocked) { throw '试写留下了文件。' }
    }
    finally { Set-Acl -LiteralPath $blocked -AclObject $original }
    Invoke-QmdjPathCase '只读失败后重试' $blocked

    # 仅禁止根目录写文件，模拟普通用户能在盘符根目录下创建文件夹的权限。
    $backing = Join-Path $testRoot '映射根目录'
    [void][IO.Directory]::CreateDirectory($backing)
    $original = Get-Acl -LiteralPath $backing
    try {
        $acl = Get-Acl -LiteralPath $backing
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'CreateFiles', 'Deny'))
        Set-Acl -LiteralPath $backing -AclObject $acl
        subst.exe $drive $backing
        if ($LASTEXITCODE -ne 0) { throw '创建临时盘符失败。' }
        try { Invoke-QmdjPathCase '受限根目录和 subst' ($drive + '\') (Join-Path $backing 'QMDJ-paipan') }
        finally {
            subst.exe $drive /D
            if ($LASTEXITCODE -ne 0) { throw '清理临时盘符失败。' }
        }
    }
    finally { Set-Acl -LiteralPath $backing -AclObject $original }

    $physical = Join-Path $testRoot '联接目标'
    $junction = Join-Path $testRoot '联接入口'
    [void][IO.Directory]::CreateDirectory($physical)
    New-Item -ItemType Junction -Path $junction -Target $physical | Out-Null
    try {
        Invoke-QmdjPathCase '目录联接' $junction $physical
        if (-not (Get-Item -LiteralPath $junction).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw '改动了原有联接。'
        }
    }
    finally { [IO.Directory]::Delete($junction, $false) }

    # 只在本次隔离目录中使用本地云文件 API，不连接用户的同步服务。
    if ((Test-Path -LiteralPath "$env:SystemRoot\System32\cldapi.dll") -and
        (Get-Service -Name CldFlt -ErrorAction SilentlyContinue | Where-Object Status -eq 'Running')) {
        if (-not ('SetupCloudFolder' -as [type])) { Add-Type -Path (Join-Path $root 'cmd\qmdj-setup\testdata\CloudFolder.cs') }
        $cloud = Join-Path $testRoot '云文件'
        [void][IO.Directory]::CreateDirectory($cloud)
        $hr = [SetupCloudFolder]::Create($cloud)
        if ($hr -ne 0) { throw ('创建测试云文件夹失败（{0:x8}）。' -f $hr) }
        try {
            $hr = [SetupCloudFolder]::CreateFolder($cloud, '本地占位目录')
            if ($hr -ne 0) { throw ('创建云文件重解析点失败（{0:x8}）。' -f $hr) }
            Invoke-QmdjPathCase '云文件重解析点' (Join-Path $cloud '本地占位目录')
        }
        finally {
            if ([SetupCloudFolder]::CfUnregisterSyncRoot($cloud) -ne 0) { throw '未能解除测试云文件夹的登记。' }
        }
    }
    else { Write-Host '未启用 Windows 云文件驱动，跳过云文件重解析点。' }

    $residual = Join-Path $testRoot '仅剩图标\QMDJ-paipan'
    [void][IO.Directory]::CreateDirectory($residual)
    Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $root) 'assets\qmdj.ico') -Destination $residual
    Invoke-QmdjPathCase '仅剩程序图标' $residual
    $parent = Join-Path $testRoot '非空上级'
    [void][IO.Directory]::CreateDirectory($parent)
    [IO.File]::WriteAllText((Join-Path $parent '资料.txt'), 'fixture')
    Invoke-QmdjPathCase '父目录非空且子目录有旧版' $parent (Join-Path $parent 'QMDJ-paipan')
    if ([IO.File]::ReadAllText((Join-Path $parent '资料.txt')) -ne 'fixture') { throw '改动了父目录。' }

    $full = Join-Path $testRoot 'Long installation folder'
    [void][IO.Directory]::CreateDirectory($full)
    $fso = New-Object -ComObject Scripting.FileSystemObject
    $short = $fso.GetFolder($full).ShortPath
    if ($short -and $short -ne $full) { Invoke-QmdjPathCase '8.3 短路径' $short $full }
    else { Write-Host '当前卷未提供 8.3 短路径，跳过此项。' }

    $userName, $userProfile, $temp, $tmp = $env:USERNAME, $env:USERPROFILE, $env:TEMP, $env:TMP
    try {
        $env:USERNAME = '测试 用户'
        $env:USERPROFILE = Join-Path $testRoot $env:USERNAME
        $env:TEMP = $env:TMP = Join-Path $env:USERPROFILE '临时 目录'
        [void][IO.Directory]::CreateDirectory($env:TEMP)
        Invoke-QmdjPathCase '中文空格用户名环境变量和临时目录' (Join-Path $env:USERPROFILE '软件')
    }
    finally {
        $env:USERNAME, $env:USERPROFILE, $env:TEMP, $env:TMP = $userName, $userProfile, $temp, $tmp
    }
}
finally {
    $env:QMDJ_TEST_DISK_FULL = $previousFull
    $env:QMDJ_TEST_UPDATE_ROOT = $previousRoot
    $env:QMDJ_TEST_INSTALL_DIR = $previous
    $env:CGO_ENABLED = $previousCGO
}
