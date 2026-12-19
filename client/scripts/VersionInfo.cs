using System;
using System.IO;
using System.Text;

namespace Qmdj {
    public static class VersionInfo {
        private static void Align(BinaryWriter writer) {
            while (writer.BaseStream.Position % 4 != 0) writer.Write((byte)0);
        }

        // Windows 版本资源要求每个子块按 DWORD 对齐，文本长度用 UTF-16 码元数表示。
        private static byte[] Block(string name, byte[] value, bool text, params byte[][] children) {
            using (var stream = new MemoryStream())
            using (var writer = new BinaryWriter(stream)) {
                writer.Write((ushort)0);
                writer.Write((ushort)(text ? value.Length / 2 : value.Length));
                writer.Write((ushort)(text ? 1 : 0));
                writer.Write(Encoding.Unicode.GetBytes(name + "\0"));
                Align(writer);
                writer.Write(value);
                foreach (var child in children) {
                    Align(writer);
                    writer.Write(child);
                }
                stream.Position = 0;
                writer.Write(checked((ushort)stream.Length));
                return stream.ToArray();
            }
        }

        private static byte[] Text(string name, string value) {
            return Block(name, Encoding.Unicode.GetBytes(value + "\0"), true);
        }

        public static byte[] Build(string version, bool setup) {
            const string product = "奇门遁甲排盘";
            var parts = version.TrimStart('v').Split('-', '+')[0].Split('.');
            var numbers = new ushort[4];
            for (int i = 0; i < Math.Min(parts.Length, numbers.Length); ++i)
                ushort.TryParse(parts[i], out numbers[i]);
            var high = (uint)(numbers[0] << 16 | numbers[1]);
            var low = (uint)(numbers[2] << 16 | numbers[3]);
            uint[] fields = {0xFEEF04BD, 0x10000, high, low, high, low, 0x3F, 0, 0x40004, 1, 0, 0, 0};
            var header = new byte[fields.Length * 4];
            Buffer.BlockCopy(fields, 0, header, 0, header.Length);

            var empty = new byte[0];
            var table = Block("080404B0", empty, true,
                Text("FileDescription", setup ? product + "安装程序" : product),
                Text("FileVersion", version), Text("ProductName", product),
                Text("ProductVersion", version),
                Text("OriginalFilename", setup ? "qmdj-setup-" + version + ".exe" : "qmdj.exe"));
            var languages = Block("Translation", new byte[] {4, 8, 176, 4}, false);
            return Block("VS_VERSION_INFO", header, false,
                Block("StringFileInfo", empty, true, table), Block("VarFileInfo", empty, true, languages));
        }
    }
}
