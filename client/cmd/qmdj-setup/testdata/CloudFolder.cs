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

    public static int Create(string path) {
        var info = new Registration { Size = Marshal.SizeOf(typeof(Registration)), Name = "QMDJ Setup Test", Version = "1", Id = Guid.NewGuid() };
        var policy = new Policies { Size = Marshal.SizeOf(typeof(Policies)), Hydration = 2, Population = 2 };
        // 不接入任何云服务，禁止按需枚举，仅在本地创建独立的云文件重解析点。
        return CfRegisterSyncRoot(path, ref info, ref policy, 2);
    }
}
