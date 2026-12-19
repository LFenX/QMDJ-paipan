# 温氏奇门遁甲排盘 Windows 客户端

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
