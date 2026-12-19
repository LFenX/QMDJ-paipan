# 奇门遁甲安卓版

`ink.lfen.qmdj` 支持 Android 8.0（API 26）起的 arm64-v8a 与 x86_64。桌面和手机共用同一套页面，按实际窗口宽度适配。支持激活、前台使用统计和仅本机可访问的排盘 API。调试包不检查更新。

## 构建

从仓库根目录运行。支持 Windows PowerShell 5.1 和 PowerShell 7。需要 Go 1.27、Node 22.22.2、pnpm 11.21.0、JDK 17 至 23、Gradle 8.13、Android SDK Platform 36 和 Build Tools 35.0.0。将 `ANDROID_HOME` 指向 SDK，`JAVA_HOME` 指向 JDK。若 Gradle 不在 PATH，用 `-Gradle` 指定启动脚本路径。依赖均已缓存时可用 `-Offline`。

```powershell
./client/scripts/build-android.ps1 -AccountURL http://127.0.0.1:8787
```

脚本从 `client/web/package.json` 读取版本，在 `client/android/build/ui` 内编译页面副本。旧 WebView 的兼容代码只加入 APK 资源。输出为 `client/android/build/qmdj-android-<版本>-debug.apk`。默认不配置账号服务，联调时传回环地址，其他地址只接受 HTTPS。默认使用 Gradle 调试签名，不能用于正式发布。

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

另用两台模拟器的外部浏览器复测了说明页复制。分别点击地址、返回结果和折叠的 Python 示例旁的“复制”，粘贴至另一个应用的原生多行输入框，核对全文均一致。

安卓可能冻结或回收后台进程，不能保证后台长期可用。遇到无响应时，先回到排盘应用并检查开关与端口。

## 更新和安装

正式包使用设置页已有的版本检查。安卓和 Windows 共用更新管理器，应用回到前台时会按间隔检查，运行中也会定时检查。若 [GitHub Releases](https://github.com/LFenX/QMDJ-paipan/releases) 的最新正式版本只含 Windows 安装包，手机会显示没有可用更新。网络错误可以重试。调试包不下载更新。

选择下载后，应用会从同一版本的 `SHA256SUMS` 中查找 `qmdj-android-<版本>.apk` 的唯一一行。Windows 仍使用 `qmdj-setup-<版本>.exe` 的校验值。下载完成、重开后复用缓存、开始安装前都会校验文件。若校验失败，应用会停止安装。发布说明在系统浏览器中打开。

下载完成时就会检查应用编号、版本名、递增的版本号和当前签名。任一项不符都会拒绝更新并清除不合格的安装包，开始安装前还会再检查一次。第一次安装更新时，系统可能会要求允许此来源安装应用。允许后回到本应用再次点击更新，在系统安装界面确认。取消后可重试。应用通过 [FileProvider](https://developer.android.com/reference/androidx/core/content/FileProvider) 临时授予安装程序读取这个 APK 的权限，无需访问共享存储。只有正式包声明安装权限。

### 升级与恢复验证

使用独立应用编号、测试签名、本机账号服务和回环地址上的模拟发布服务，所有测试包都用调试构建。下面的截图仅展示测试结果。

- Android 15 从 [0.2.0 检查更新](screenshots/api-35-update-offer.png)。清单摘要正确但签名不同时，[下载后拒绝安装](screenshots/api-35-update-refused.png)。换回同签名的 0.2.1 后重试，在[系统确认页](screenshots/api-35-update-system.png)完成覆盖安装。登录与激活状态保留，今日与累计时长在升级前后均显示 3 分，[可直接排盘](screenshots/api-35-update-board.png)。
- 在同一测试应用内清除两把临时 Keystore 密钥，确认三个密文文件保持原样。冷启动后进入[登录页](screenshots/api-35-recovery-login.png)。用同一测试账号重新登录、激活，结束进程再打开，[仍可排盘](screenshots/api-35-recovery-board.png)。模拟密钥丢失会产生新设备编号，这次测试许可有空余设备名额。
- Android 8.0 核对了[暂无安卓更新](screenshots/api-26-update-none.png)、检查、网络错误、发现新版、下载、校验、签名拒绝和重试。点击[安装更新](screenshots/api-26-update-ready.png)后，应用[提示系统权限要求](screenshots/api-26-update-install.png)。在[系统确认页](screenshots/api-26-update-confirm.png)同意后，[成功覆盖安装](screenshots/api-26-update-installed.png)，重开可直接排盘。
- 两台模拟器另用最小测试应用运行同一套安装代码。两台均拒绝同版本、损坏文件和超出缓存目录的路径。取消系统安装后可以再试。

## 发布配置

`QMDJ_RELEASE_ANDROID` 是仓库变量。未设置或不为 `true` 时，发布日志会说明只包含 Windows。设为 `true` 后，版本标签触发的工作流会同时构建两端安装包。安卓构建还需仓库变量 `QMDJ_LICENSE_PUBLIC_KEY`。缺少任一项签名机密、构建失败、签名失败或验签失败时，整个发布都会停止。

发布者只在自己控制的电脑上生成一次[应用签名密钥](https://developer.android.com/studio/publish/app-signing)。下面的 PowerShell 命令由发布者本人执行。选择仓库外的安全位置，交互输入强密码，不要把密码写在命令行中。证书信息对外可见，填写可公开的发布者信息。

```powershell
$store = Read-Host '签名文件的完整路径，存放在仓库外，扩展名为 .p12'
if (Test-Path -LiteralPath $store) { throw '此路径已存在，请先确认原签名文件的位置' }
keytool -genkeypair -v -keystore $store -storetype PKCS12 -alias qmdj-release -keyalg RSA -keysize 4096 -validity 10000
```

**妥善保管签名文件。** 在两个独立的安全位置各保存一份加密备份，单独保存别名和密码。首次发布前用备份执行 `keytool -list -keystore $store` 核对别名和证书指纹。之后始终沿用同一份签名。本项目直接分发 APK，丢失签名文件或密码后，原用户只能卸载旧版再安装新签名的版本，卸载会清除应用本地数据。调试签名也无法直接覆盖正式签名。

在仓库的 Settings → Secrets and variables → Actions 中配置四项 [Repository secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)。不要将文件、编码结果或密码写进仓库、PR 或日志。Base64 只是编码，同样要保密。

| 机密名称 | 内容 |
| --- | --- |
| `QMDJ_ANDROID_KEYSTORE_BASE64` | 签名文件的完整 Base64 编码 |
| `QMDJ_ANDROID_KEY_ALIAS` | 生成密钥时选择的别名，示例为 `qmdj-release` |
| `QMDJ_ANDROID_STORE_PASSWORD` | 签名文件密码 |
| `QMDJ_ANDROID_KEY_PASSWORD` | 对应别名的密钥密码。上述 PKCS12 使用同一密码，两项都要设置 |

发布者确认 GitHub CLI 已登录到目标仓库后，可在同一 PowerShell 窗口把编码结果直接传给 CLI。其余三项通过网页的机密输入框填写。备份和机密均核对完成后，再在 Variables 中启用 `QMDJ_RELEASE_ANDROID`。

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes($store)) | gh secret set QMDJ_ANDROID_KEYSTORE_BASE64 --repo LFenX/QMDJ-paipan
```

正式包的 [versionCode](https://developer.android.com/studio/publish/versioning) 按 `1 + 主版本 × 1000000 + 次版本 × 1000 + 修订号` 计算，主版本不超过 2099，后两段各不超过 999，均不允许前导零。例如 `0.2.0` 为 2001，`0.2.1` 为 2002，`0.3.0` 为 3001。发布时递增版本，标签、网页版本和 APK 版本应一致。

`build-android.ps1 -UnsignedRelease` 只构建未签名的正式包，需要指定正式账号服务和许可公钥。签名由版本标签工作流在构建之后使用 [apksigner](https://developer.android.com/tools/apksigner) 完成。该步骤只临时还原签名文件，完成或失败后都会清理。PR 和手动验证不执行签名，也不会上传未签名的包。可运行 `./client/android/test-release.ps1` 检查缺少机密、调试签名、仅 Windows 或双平台清单等场景。

## 实现边界

- 参考 [lg-monitor 安卓版](https://github.com/LFenX/lg-monitor/blob/main/docs/android.md)，用 `CGO_ENABLED=0` 构建两份静态 Linux 可执行文件。通过 APK 原生库目录启动，复用 `internal/api`、`internal/account`、`internal/paipan`。引擎退出时只自动重启一次，之后提供手动重试。
- 启动地址、账号存取、系统代理和域名解析都走父子进程管道。WebView 只加载引擎的回环地址，外链交给系统。网络切换会关闭旧的空闲连接。页面拿不到登录令牌或加密密钥。
- 登录信息由 [Android Keystore](https://developer.android.com/privacy-and-security/keystore) 中的 AES 密钥加密，认证密文与头像保留在应用私有的 `noBackupFilesDir`。头像使用系统授予的临时图片读取权限，无需存储权限。
- 独立工作流 `android.yml` 由安卓相关文件、`client/web/`、`client/internal/` 的 PR 改动或手动触发，验证管道、网络、许可、本机 API、黄金样本、更新、双架构调试包和未签名正式包。
