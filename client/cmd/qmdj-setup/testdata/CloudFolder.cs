using System;
using System.Runtime.InteropServices;

public static class SetupCloudFolder
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Registration {
        public int Size;
        public string Name, Version;
        public IntPtr Identity;
        public int IdentitySize;
        public IntPtr File;
        public int FileSize;
        public Guid Id;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Policies {
        public int Size, Hydration, Population, InSync, Hardlink, Placeholder;
    }

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int CfRegisterSyncRoot(string path, ref Registration info, ref Policies policies, int flags);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfUnregisterSyncRoot(string path);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Placeholder {
        public string Name;
        public long CreationTime, LastAccessTime, LastWriteTime, ChangeTime;
        public int Attributes;
        public long Size;
        public IntPtr Identity;
        public int IdentitySize, Flags, Result;
        public long Usn;
    }

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int CfCreatePlaceholders(string path, ref Placeholder item, int count, int flags, out int processed);

    public static int CreateFolder(string path, string name) {
        // 同步根本身不一定显示重解析标志，显式创建完全在本地的目录占位符并检查系统返回值。
        var item = new Placeholder { Name = name, Attributes = (int)System.IO.FileAttributes.Directory, Flags = 1 };
        item.CreationTime = item.LastAccessTime = item.LastWriteTime = item.ChangeTime = DateTime.UtcNow.ToFileTimeUtc();
        item.Identity = Marshal.StringToHGlobalUni(name);
        item.IdentitySize = name.Length * 2;
        try {
            int processed;
            int result = CfCreatePlaceholders(path, ref item, 1, 0, out processed);
            if (result != 0) return result;
            return processed == 1 ? item.Result : -1;
        }
        finally { Marshal.FreeHGlobal(item.Identity); }
    }

    public static int Create(string path) {
        var info = new Registration { Size = Marshal.SizeOf(typeof(Registration)), Name = "QMDJ Setup Test", Version = "1", Id = Guid.NewGuid() };
        var policy = new Policies { Size = Marshal.SizeOf(typeof(Policies)), Hydration = 2, Population = 2 };
        // 不接入任何云服务，禁止按需枚举，仅在本地创建独立的云文件重解析点。
        return CfRegisterSyncRoot(path, ref info, ref policy, 2);
    }
}
