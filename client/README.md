# 奇门遁甲排盘 Windows 客户端

## 一键构建

在 Windows 上准备 Go 1.27、Node.js 22.22.2（22 系列）和 pnpm 11.21.0。前端工具版本以 [package.json](web/package.json) 为准。在仓库根目录打开 PowerShell，运行

```powershell
.\client\scripts\build.ps1
```

脚本按 `pnpm-lock.yaml` 安装依赖，构建前端，再以 `CGO_ENABLED=0`、`-tags webui` 和 `-H windowsgui` 生成嵌入网页的 `client\build\qmdj.exe`。版本默认取前端包的版本，可传 `-Version` 覆盖。未指定 `-AccountURL` 时账号服务保持未配置，首次使用无法登录。正式服务使用不含凭据、查询参数或片段的 HTTPS 根地址，客户端会追加 `/v1/auth/…`。

## 官方排盘 API

[官方 API](../docs/official-api.md) 和[本机 API](../docs/api-service.md) 共用计算代码。官方服务单独运行，使用账号服务核对密钥。它不需要打开客户端，也不会随客户端安装或发布。

### Windows 构建与运行

在仓库根目录运行以下命令。构建服务只需要 Go 1.27，版本号默认取前端包的版本，也可传 `-Version`。输出文件为 `client\build\qmdj-api.exe`，已嵌入说明页和排盘规则图解。

示例假设已生成[旧版公开下载包](../legacy/BUILD.md#公开下载包)。不提供旧版时，去掉可选参数 `--legacy` 和后面的路径，`/download/qmdj-legacy.zip` 将返回 404。

```powershell
.\client\scripts\build-api.ps1
.\client\build\qmdj-api.exe --listen 127.0.0.1:33096 --origin https://qmdj.lfen.ink --account https://qmdj-auth.lfen.ink --legacy ".\legacy\dist\qmdj-legacy.zip"
```

只能绑定回环地址。服务接受对外域名和监听地址本身作为 Host。启动时如端口已被占用，程序会向标准错误输出原因并以非零状态退出，不会重试。可访问 `http://127.0.0.1:33096/health` 核对版本，`/` 是接口说明，`/guide` 是排盘规则图解。

公开下载地址 `/download`（Windows）和 `/download/android`（安卓）支持 GET 和 HEAD，共用 1 分钟的最新正式版缓存。首次访问安卓地址时会用 HEAD 确认该版本是否有 APK，结果与版本一起缓存。账号服务明确标记缺包时返回 404 和“这个版本还没有安卓安装包”。探测暂时失败时仍按版本跳转。没有可用版本号时跳转到 GitHub 最新发布页。

旧版下载无需密钥，支持断点续传。请只指定可公开的 ZIP 文件。文件无法读取或格式无效时，程序会报错并退出。服务启动时将压缩包读入内存，替换文件后需正常停止并重启服务才能提供新包。外部缓存可能保留旧文件一小时。同时最多下载 8 份，超过时请按 `Retry-After` 指定的秒数重试。

如需备用线路，在启动命令或计划任务参数末尾加上 `--proxy http://127.0.0.1:7890`，端口按本机 HTTP 代理设置填写。只接受带端口的回环 IP 地址，不接受账号、密码或路径。省略此项时仍沿用进程的代理环境变量，未配置时直连。

指定备用线路后，程序每次建立新连接都先直连。直连失败或 800 毫秒内仍未就绪时，同时尝试本机代理。HTTPS 两条线路都校验账号服务的证书，先完成的连接承载请求，另一条会关闭。代理没开时仍可直连。同一批调用次数只发给选中的线路。

启动时和此后每 45 秒，程序会用不带密钥的 `HEAD /` 保持到账号服务的连接，断开后尝试重连。密钥核对、计数上报和 `/download` 的版本查询共用连接池。首次核对遇到断线会自动重试一次，等待同一密钥的核对和两次连接共用 6 秒时限。核对通过后缓存 5 分钟，断网时最多沿用上次通过的结果 1 小时。

成功调用通常在下一秒上报。连续调用按密钥合并，每个密钥至少间隔 10 秒上报一次，失败后等 15 秒再补报，正常退出前也会补报。调用次数仅用于统计。账号服务按增量累加，若已入账但回包丢失，补报可能多记这一批。

### Windows 计划任务

以下示例假设程序和可选的旧版压缩包已放入 `%ProgramData%\QMDJ-API`，任务账号可以运行程序并写入该目录。在“任务计划程序”中选择“不管用户是否登录都要运行”，操作选择“启动程序”。完整命令为

```bat
"%ProgramData%\QMDJ-API\qmdj-api.exe" --listen 127.0.0.1:33096 --origin https://qmdj.lfen.ink --account https://qmdj-auth.lfen.ink --legacy "%ProgramData%\QMDJ-API\qmdj-legacy.zip" --log "%ProgramData%\QMDJ-API\access.log"
```

| 字段 | 填写内容 |
| --- | --- |
| 程序或脚本 | `%ProgramData%\QMDJ-API\qmdj-api.exe` |
| 添加参数 | `--listen 127.0.0.1:33096 --origin https://qmdj.lfen.ink --account https://qmdj-auth.lfen.ink --legacy "%ProgramData%\QMDJ-API\qmdj-legacy.zip" --log "%ProgramData%\QMDJ-API\access.log"` |
| 起始于 | `%ProgramData%\QMDJ-API` |

前台运行按 Ctrl+C。计划任务运行时，用同一账号在 PowerShell 中发送停止通知，监听地址与启动时保持一致。

```powershell
& "$env:ProgramData\QMDJ-API\qmdj-api.exe" --listen 127.0.0.1:33096 --stop
```

停止通知使用 Windows 命名事件。服务停止接收新请求，在 5 秒内处理在途请求并尝试补报成功次数。等进程退出后再替换程序。直接结束任务可能丢失尚未上报的次数。服务只在内存中保留待报数据，账号服务断开时无法保证退出前补报成功。

访问日志默认写到标准输出。指定 `--log` 后改写文件，日志目录需已存在。单份最多 10 MiB，保留当前文件和 `.1`、`.2` 两份旧文件。每行只记录 UTC 时间、匹配的接口、状态码、耗时和密钥编号。未识别的路径和未知编号记为 `-`。

## 本机联调

在仓库根目录打开两个 PowerShell 窗口。第一个运行[本机账号服务](../cloud/auth-worker/README.md#本机联调)，保持窗口打开。

```powershell
node .\cloud\auth-worker\dev\server.ts
```

第二个构建并运行联调版。

```powershell
.\client\scripts\build.ps1 -Version 0.2.0-local -AccountURL http://127.0.0.1:8787
.\client\build\qmdj.exe
```

请用 `reader@example.com` 等测试邮箱注册，验证码只在第一个窗口显示。停止服务后内存中的账号和会话清空，重启后需要重新注册。客户端本地状态独立保存在当前用户的应用数据目录中。联调版只供本机使用。

## 为当前用户打包

在上面的构建环境中准备 [Inno Setup](https://jrsoftware.org/isinfo.php) 6（已验证 6.3.3）。在仓库根目录运行

```powershell
.\client\scripts\build-installer.ps1
```

这条命令会重新构建程序，支持同样的 `-Version` 和 `-AccountURL` 参数。若编译器没有加入 PATH 且不在默认安装目录，用 `-CompilerPath` 指定 `ISCC.exe`。产物在 `client\build\qmdj-setup-<版本>.exe`。不传服务地址时生成的版本仍无法首次登录。构建脚本不会签名、发布或上传文件。

安装程序面向 Windows 10/11 x64，只为当前用户创建开始菜单快捷方式和卸载登记，无需管理员权限。首次安装可自定义位置，选择非空目录或盘符根目录时会追加一层 `QMDJ-paipan`。更新沿用原位置。同一版本可打开或重新安装，已装较新版本时只提供打开。

安装窗口跟随系统深浅色，进度取自内置的 Inno Setup 安装日志。点“安装”或“更新”后会请求正在运行的客户端正常关闭，最多等 10 秒。退出超时可手动关闭客户端后重试。WebView2 不可用时改用简体中文 Inno 向导。可用 `--silent` 无窗口安装，用 `--update` 直接更新并在成功后打开客户端。两者可以组合使用。

| 用途 | 路径 |
| --- | --- |
| 程序及卸载工具 | `%LOCALAPPDATA%\Programs\QMDJ-paipan` |
| 登录状态、窗口设置和网页缓存 | `%LOCALAPPDATA%\QMDJ-paipan` |
| 安装日志（保留最近 5 份） | `%LOCALAPPDATA%\QMDJ-paipan\setup` |

可从 Windows 的“设置”→“应用”卸载。卸载保留用户数据。若不想保留登录状态，请先在应用内退出登录。

打包完成后运行 `.\client\scripts\test-installer.ps1`，可用 `-CompilerPath` 指定编译器。测试在 `client\build\setup-test-<编号>\` 下使用独立的安装目录、开始菜单、应用标识和互斥量，不创建卸载登记。它经过同一套安装窗口程序，检查首次安装、覆盖、从 0.1.0 升级、自动打开测试程序、拒绝降级、中文及空格目录、失败重试、日志和卸载后保留的模拟登录与窗口设置。

[安装窗口截图](screenshots/client-006/)覆盖全部八个画面，每个画面都有 100% 和 150% 缩放下的深浅两种配色。截图用模拟路径与版本展示更新前后的状态。

简体中文翻译取自 [lg-monitor](https://github.com/LFenX/lg-monitor/blob/main/scripts/ChineseSimplified.isl)，按本机编译器的消息表调整并保留作者署名。体积、启动和内存对比见[实测记录](BENCHMARK.md)。

## 版本与更新

0.1.0 用户需手动安装一次最新版，0.2.0 及以上可直接在软件里更新。之后打开客户端会自动检查正式版，每 20 分钟再查一次。离上次检查超过 10 分钟，回到窗口时也会检查。可在“设置”里的“版本与更新”手动检查或打开更新说明。开发版和本机联调版不检查更新。

发现新版后，登录页和排盘页会显示“下载更新”。下载可以取消。准备好后点“重启并更新”，程序才会关闭。若此时又有新版，客户端会下载新版并继续安装。[查看各状态截图](screenshots/client-007/)。

Windows 和安卓都优先通过项目的 Cloudflare Worker 查询版本、读取大小和下载安装包，转发失败时再直连 GitHub。校验清单 `SHA256SUMS` 优先从 GitHub Release 直接获取。如果 GitHub 明确返回清单缺失、内容无效或缺少对应文件，客户端会停止下载。若安装包与校验值不符，客户端会删除这份文件，原版本仍可使用。

**无法直连 GitHub 时的校验限制**

连接失败、等待约 5 秒超时或 GitHub 服务暂时不可用时，客户端会通过 Worker 获取清单。此时如果安装包也由 Worker 转发，文件和校验值来自同一服务，无法独立验证转发服务提供的内容。安卓还会核对安装包的签名。

安装包保存在 `%LOCALAPPDATA%\QMDJ-paipan\updates`。下次启动时，客户端会清理过期安装包和未下载完的文件，已下载的新版通过校验后可继续使用。安装脚本的隔离测试会模拟 GitHub 无法直连的情况，通过本机转发服务检查、下载、校验和升级，验证坏包不会运行，旧版可以再次启动，更新成功后新版测试程序会自动打开。丢失卸载登记时，默认目录中有普通文件 `qmdj.exe` 才能原地修复。

普通 PR 和正式版共用[客户端检查](../.github/workflows/client.yml)，用固定版本和校验值的 Inno Setup 构建，并核验正式账号地址、版本、安装与更新。[发布流程](../.github/workflows/release.yml)只接受与前端版本一致的正式版标签。所有检查通过后，工作流生成 `SHA256SUMS` 和构建来源证明，再发布同一份安装包。

## 图标

图形是八扇门围着中五宫，右下角亮起的一扇是开门（本位乾六宫）。修改时编辑并运行 [make_icon.py](../assets/make_icon.py)，网页的 `BrandMark.tsx` 和 `index.html` 使用 `assets/qmdj.svg` 的同一组路径，需要一起改。构建脚本会用 [set-icon.ps1](scripts/set-icon.ps1) 把 `assets/qmdj.ico` 写入 `qmdj.exe`。
