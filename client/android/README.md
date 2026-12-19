# 奇门遁甲安卓调试版

`ink.lfen.qmdj` 支持 Android 8.0（API 26）起的 arm64-v8a 与 x86_64。桌面和手机共用同一套页面，按实际窗口宽度适配。支持激活、前台使用统计和仅本机可访问的排盘 API。调试包不检查更新。

## 构建

从仓库根目录运行。支持 Windows PowerShell 5.1 和 PowerShell 7。需要 Go 1.27、Node 22.22.2、pnpm 11.21.0、JDK 17 至 23、Gradle 8.13、Android SDK Platform 36 和 Build Tools 35.0.0。将 `ANDROID_HOME` 指向 SDK，`JAVA_HOME` 指向 JDK。若 Gradle 不在 PATH，用 `-Gradle` 指定启动脚本路径。依赖均已缓存时可用 `-Offline`。

```powershell
./client/scripts/build-android.ps1 -AccountURL http://127.0.0.1:8787
```

脚本从 `client/web/package.json` 读取版本，在 `client/android/build/ui` 内编译页面副本。旧 WebView 的兼容代码只加入 APK 资源。输出为 `client/android/build/qmdj-android-<版本>-debug.apk`。默认不配置账号服务，联调时传回环地址，其他地址只接受 HTTPS。当前仅启用 Gradle 调试签名，不能用于正式发布。

传入 `-LicensePublicKey` 可在构建时启用许可校验，格式为 32 字节 Ed25519 公钥的标准 Base64。未传入时调试包使用开发模式，不限制许可，也不统计用量。

## 本机联调

使用自己启动的模拟器。下面的序号和端口为示例，`-AccountURL`、本机服务和端口转发必须一致。

```powershell
node ./cloud/auth-worker/dev/server.ts 8787
```

本地服务每次启动使用新的内存库和临时签名材料。测试激活时，在另一个终端执行下列命令，按提示粘贴本次联调的公钥。只联调登录时可使用前面不带公钥的构建命令。

```powershell
$testPublicKey = Read-Host '本次联调公钥'
./client/scripts/build-android.ps1 -AccountURL http://127.0.0.1:8787 -LicensePublicKey $testPublicKey
```

安装到模拟器并设置端口转发。

```powershell
$serial = 'emulator-5554'
$version = (Get-Content -Raw client/web/package.json | ConvertFrom-Json).version
adb -s $serial reverse tcp:8787 tcp:8787
adb -s $serial install -r "./client/android/build/qmdj-android-$version-debug.apk"
adb -s $serial shell am start -W -n ink.lfen.qmdj/.MainActivity
./client/android/verify-golden.ps1 -Serial $serial
```

只使用 `example.com` 的测试邮箱。联调服务只在本机内存中处理邮件，终端输出不要重定向、分享或截图。关闭它会清空账号库。黄金测试脚本把四份样本和对应设备架构的测试程序放进模拟器的 `/data/local/tmp/qmdj-android-tests`，直接运行 `internal/paipan` 的黄金断言。

- 注册后选保持登录，检查排盘、设置深浅色、系统选图、返回、旋转和切到后台再打开。退出后重新登录。
- 用 `adb -s $serial reverse --remove tcp:8787` 暂停转发，在模拟器断网，结束本测试应用的进程后重开。应保留登录并可离线排盘。恢复网络和转发后再检查账号。
- 测冷启动时先 `adb -s $serial shell am force-stop ink.lfen.qmdj`，再执行上面的 `am start -W`。记录 `TotalTime`，它衡量首个 Activity 显示的耗时，页面完成挂载后另调 `reportFullyDrawn()`。

## 激活与计时

启用许可校验后，普通账号未激活时能进入设置，但不能排盘或启动 API。可在本地账号服务中注册 `owner@example.com`，用管理页给普通测试账号创建限时许可，随后切换账号完成激活。不要提交或截图任何验证码、激活码和许可内容。

首次安装生成随机设备编号，不读硬件序列号。设备编号和各账号的许可、使用记录均由 Android Keystore 保护，文件名也参与加密认证。切换账号不会共用许可或统计。应用在前台且窗口有焦点时，最近五分钟有触摸才计时。切到后台时立即停止计时并请求写入当前用量。成功排盘和 API 请求分别累计，按北京时间统计。系统强行结束进程时，最后一次写入后的少量用量可能丢失。

## 本机 API

在排盘页底部打开“API 服务”，开启后点“查看说明”。安卓将说明页交给系统浏览器。默认地址为 `http://127.0.0.1:8765/`，可在面板修改端口。开启后，同一台设备上的其他应用可以调用排盘接口。退出登录或许可失效时停止监听，通过校验后按原开关恢复。应用进程退出时也会停止。没有常驻服务。

在 360 dp 宽的 Android 8.0 和 Android 15 模拟器中，切换到独立应用 WebView Browser Tester，排盘应用留在后台。Android 8.0 访问 `/v1/paipan/now` 得到排盘结果。Android 15 在说明页点“发送请求”调用 `/v1/detail/solar`，收到 HTTP 200 和结果。两台模拟器强制结束排盘应用后重发相同请求，都无法连接。

安卓可能冻结或回收后台进程，不能保证后台长期可用。遇到无响应时，先回到排盘应用并检查开关与端口。

## 实现边界

- 参考 [lg-monitor 安卓版](https://github.com/LFenX/lg-monitor/blob/main/docs/android.md)，用 `CGO_ENABLED=0` 构建两份静态 Linux 可执行文件。通过 APK 原生库目录启动，复用 `internal/api`、`internal/account`、`internal/paipan`。引擎退出时只自动重启一次，之后提供手动重试。
- 启动地址、账号存取、系统代理和域名解析都走父子进程管道。WebView 只加载引擎的回环地址，外链交给系统。网络切换会关闭旧的空闲连接。页面拿不到登录令牌或加密密钥。
- 登录信息由 [Android Keystore](https://developer.android.com/privacy-and-security/keystore) 中的 AES 密钥加密，认证密文与头像保留在应用私有的 `noBackupFilesDir`。头像使用系统授予的临时图片读取权限，无需存储权限。
- 独立工作流 `android.yml` 由安卓相关文件、`client/web/`、`client/internal/` 的 PR 改动或手动触发，验证管道、网络、许可、本机 API、黄金样本和双架构调试包。
