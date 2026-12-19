# 奇门遁甲安卓调试版

`ink.lfen.qmdj` 支持 Android 8.0（API 26）起的 arm64-v8a 与 x86_64。当前任务使用桌面共用页面，按 560 dp 以上宽度验收排盘。手机窄屏布局由 ui-009 处理，随后在 android-002 重新验收。激活、本机 API 服务、应用内更新与正式签名也归 android-002。

## 构建

从仓库根目录运行。需要 PowerShell 7、Go 1.27、Node 22.22.2、pnpm 11.21.0、JDK 17 至 23、Gradle 8.13、Android SDK Platform 36 和 Build Tools 35.0.0。将 `ANDROID_HOME` 指向 SDK，`JAVA_HOME` 指向 JDK。若 Gradle 不在 PATH，用 `-Gradle` 指定启动脚本路径。依赖均已缓存时可用 `-Offline`。

```powershell
./client/scripts/build-android.ps1 -AccountURL http://127.0.0.1:8787
```

脚本从 `client/web/package.json` 读取版本，在 `client/android/build/ui` 内编译页面副本。旧 WebView 的兼容代码只加入 APK 资源。输出为 `client/android/build/qmdj-android-<版本>-debug.apk`。默认不配置账号服务，联调时传回环地址，其他地址只接受 HTTPS。当前仅启用 Gradle 调试签名，不能用于正式发布。

## 本机联调

使用自己启动的模拟器。下面的序号和端口为示例，`-AccountURL`、本机服务和端口转发必须一致。

```powershell
node ./cloud/auth-worker/dev/server.ts 8787
```

在另一个终端执行下列命令。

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

## 实现边界

- 参考 [lg-monitor 安卓版](https://github.com/LFenX/lg-monitor/blob/main/docs/android.md)，用 `CGO_ENABLED=0` 构建两份静态 Linux 可执行文件。通过 APK 原生库目录启动，复用 `internal/api`、`internal/account`、`internal/paipan`。引擎退出时只自动重启一次，之后提供手动重试。
- 启动地址、账号存取、系统代理和域名解析都走父子进程管道。WebView 只加载引擎的回环地址，外链交给系统。网络切换会关闭旧的空闲连接。页面拿不到登录令牌或加密密钥。
- 登录信息由 [Android Keystore](https://developer.android.com/privacy-and-security/keystore) 中的 AES 密钥加密，认证密文与头像保留在应用私有的 `noBackupFilesDir`。头像使用系统授予的临时图片读取权限，无需存储权限。
- 独立工作流 `android.yml` 仅在安卓相关 PR 或手动触发时运行，验证管道、网络、黄金样本和双架构调试包。
