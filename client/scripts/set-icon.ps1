# 把 assets\qmdj.ico 写入 exe。Go 工具链不处理 Windows 图标，这里直接调用系统接口，不引入额外工具。
param([Parameter(Mandatory)][string]$Path, [string]$Version, [switch]$Setup)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not ('Qmdj.Resource' -as [type])) {
Add-Type -Namespace Qmdj -Name Resource -MemberDefinition @'
[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern IntPtr BeginUpdateResourceW(string file, bool deleteExisting);
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool UpdateResourceW(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, int size);
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool EndUpdateResourceW(IntPtr update, bool discard);
'@

}
if ($Version) {
    if (-not ('Qmdj.VersionInfo' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'VersionInfo.cs') }
    $versionData = [Qmdj.VersionInfo]::Build($Version, $Setup.IsPresent)
    $manifest = [Text.Encoding]::UTF8.GetBytes('<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo></assembly>')
}

$ico = [IO.File]::ReadAllBytes((Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'assets\qmdj.ico'))
$count = [BitConverter]::ToUInt16($ico, 4)
$Path = (Resolve-Path -LiteralPath $Path).Path

function Write-Icon {
    $update = [Qmdj.Resource]::BeginUpdateResourceW($Path, $false)
    if ($update -eq [IntPtr]::Zero) { return $false }
    $ok = $false
    try {
        # 图标组沿用 ico 的文件头，每项末尾的 4 字节文件偏移换成 2 字节的图片编号。
        $group = [Collections.Generic.List[byte]]::new()
        $group.AddRange([byte[]]$ico[0..5])
        for ($i = 0; $i -lt $count; $i++) {
            $entry = 6 + 16 * $i
            $size = [BitConverter]::ToInt32($ico, $entry + 8)
            $offset = [BitConverter]::ToInt32($ico, $entry + 12)
            $image = [byte[]]::new($size)
            [Array]::Copy($ico, $offset, $image, 0, $size)
            if (-not [Qmdj.Resource]::UpdateResourceW($update, [IntPtr]3, [IntPtr]($i + 1), 0, $image, $size)) { throw '写入图标图片失败。' }
            $group.AddRange([byte[]]$ico[$entry..($entry + 11)])
            $group.AddRange([BitConverter]::GetBytes([uint16]($i + 1)))
        }
        if (-not [Qmdj.Resource]::UpdateResourceW($update, [IntPtr]14, [IntPtr]1, 0, $group.ToArray(), $group.Count)) { throw '写入图标组失败。' }
        if ($Version) {
            if (-not [Qmdj.Resource]::UpdateResourceW($update, [IntPtr]16, [IntPtr]1, 0, $versionData, $versionData.Length)) { throw '写入版本信息失败。' }
            if (-not [Qmdj.Resource]::UpdateResourceW($update, [IntPtr]24, [IntPtr]1, 0, $manifest, $manifest.Length)) { throw '写入应用清单失败。' }
        }
        $ok = $true
    }
    finally { $saved = [Qmdj.Resource]::EndUpdateResourceW($update, -not $ok) }
    return $saved
}

# 安全软件会短暂占用刚生成的 exe，此时保存失败，文件保持原样，稍等再写即可。
for ($try = 1; -not (Write-Icon); $try++) {
    if ($try -eq 20) { throw '保存程序图标失败，请确认程序没有在运行。' }
    Start-Sleep -Milliseconds 500
}

# 系统接口插入图标后不更新符号表位置，Go 会据此读错文件。发布版没有符号，按 PE 规范清零。
$file = [IO.File]::Open($Path, 'Open', 'ReadWrite')
try {
    $head = [byte[]]::new(4)
    $file.Position = 60
    [void]$file.Read($head, 0, 4)
    $field = [BitConverter]::ToInt32($head, 0) + 12
    $file.Position = $field + 4
    [void]$file.Read($head, 0, 4)
    if ([BitConverter]::ToInt32($head, 0) -ne 0) { throw '程序带有符号表，请用 -ldflags -s 构建。' }
    $file.Position = $field
    $file.Write([byte[]]::new(4), 0, 4)
}
finally { $file.Dispose() }
