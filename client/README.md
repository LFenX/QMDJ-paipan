# 奇门遁甲排盘 Windows 客户端

## 一键构建

在 Windows 上准备 Go 1.27、Node.js 22.22.2（22 系列）和 pnpm 11.21.0。前端工具版本以 [package.json](web/package.json) 为准。在仓库根目录打开 PowerShell，运行

```powershell
.\client\scripts\build.ps1
```

脚本按 `pnpm-lock.yaml` 安装依赖，构建前端，再以 `CGO_ENABLED=0`、`-tags webui` 和 `-H windowsgui` 生成嵌入网页的 `client\build\qmdj.exe`。版本默认取前端包的版本，可传 `-Version` 覆盖。未指定 `-AccountURL` 时账号服务保持未配置，首次使用无法登录。正式服务使用不含凭据、查询参数或片段的 HTTPS 根地址，客户端会追加 `/v1/auth/…`。

## 本机联调

在仓库根目录打开两个 PowerShell 窗口。第一个运行[本机账号服务](../cloud/auth-worker/README.md#本机联调)，保持窗口打开。

```powershell
node .\cloud\auth-worker\dev\server.ts
```

第二个构建并运行联调版。

```powershell
.\client\scripts\build.ps1 -Version 0.1.0-local -AccountURL http://127.0.0.1:8787
.\client\build\qmdj.exe
```

请用 `reader@example.com` 等测试邮箱注册，验证码只在第一个窗口显示。停止服务后内存中的账号和会话清空，重启后需要重新注册。客户端本地状态独立保存在当前用户的应用数据目录中。联调版只供本机使用。

## 为当前用户打包

在上面的构建环境中准备 [Inno Setup](https://jrsoftware.org/isinfo.php) 6（已验证 6.3.3）。在仓库根目录运行

```powershell
.\client\scripts\build-installer.ps1
```

这条命令会重新构建程序，支持同样的 `-Version` 和 `-AccountURL` 参数。若编译器没有加入 PATH 且不在默认安装目录，用 `-CompilerPath` 指定 `ISCC.exe`。产物在 `client\build\qmdj-<版本>-windows-amd64-setup.exe`。不传服务地址时生成的版本仍无法首次登录。构建脚本不会签名、发布或上传文件。

简体中文安装向导面向 Windows 10/11 x64。安装前请先关闭排盘程序。向导只为当前用户创建开始菜单快捷方式和卸载登记，不要求管理员权限。

| 用途 | 路径 |
| --- | --- |
| 程序及卸载工具 | `%LOCALAPPDATA%\Programs\QMDJ-paipan` |
| 登录状态、窗口设置和网页缓存 | `%LOCALAPPDATA%\QMDJ-paipan` |

可从 Windows 的“设置”→“应用”卸载。卸载保留用户数据。若不想保留登录状态，请先在应用内退出登录。

打包完成后运行 `.\client\scripts\test-installer.ps1`，可用 `-CompilerPath` 指定编译器。测试以 `client\build\` 下独立目录替代程序目录和开始菜单，不创建卸载登记。它检查首次安装、覆盖安装、程序文件哈希、快捷方式及卸载后保留的模拟设置。

简体中文翻译取自 [lg-monitor](https://github.com/LFenX/lg-monitor/blob/main/scripts/ChineseSimplified.isl)，按本机编译器的消息表调整并保留作者署名。体积、启动和内存对比见[实测记录](BENCHMARK.md)。

## 图标

图形是八扇门围着中五宫，右下角亮起的一扇是开门（本位乾六宫）。修改时编辑并运行 [make_icon.py](../assets/make_icon.py)，网页的 `BrandMark.tsx` 和 `index.html` 使用 `assets/qmdj.svg` 的同一组路径，需要一起改。构建脚本会用 [set-icon.ps1](scripts/set-icon.ps1) 把 `assets/qmdj.ico` 写入 `qmdj.exe`。
