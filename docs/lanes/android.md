# 安卓版

执行者：`codex-legacy`（消息仍走 #2）。目录：`client/android/`、`client/cmd/qmdj-engine/`、`client/scripts/build-android.ps1`，以及 `client/internal/` 里**新增**的 `_android.go` 文件。页面由 `ag-ui` 适配手机（ui-009），不在这里改 `client/web/`。

目标：一个 APK，装上就能注册、登录、激活和排盘，结果与电脑版完全一致。做法照公开仓库 [`LFenX/lg-monitor`](https://github.com/LFenX/lg-monitor) 的 `android/`、`docs/android.md`、`scripts/build-android.ps1`、`scripts/android/`、`internal/androidrt/`，可以复制代码，保留文件头版权声明。只搬用得到的。

## 结构

- **Go 引擎**：`client/cmd/qmdj-engine` 复用现有的 `internal/api`、`internal/paipan`、`internal/account`，`CGO_ENABLED=0`，编译成 `arm64-v8a` 和 `x86_64`，随 APK 打包。排盘逻辑不重写一遍。
- **Kotlin 外壳**：启动引擎，用 WebView 打开它给出的本机地址。启动令牌经管道交给外壳，不写进日志，也不放在其他应用看得到的地方。
- 应用编号 `ink.lfen.qmdj`，最低安卓 8.0（API 26），名称“奇门遁甲”，图标用 `assets/` 里现有的图标生成自适应图标和单色图标。

## android-001 能用的安装包

- 登录信息用安卓 Keystore 加密后存在应用私有目录，卸载即清除，不参与系统备份。接口与 `store_windows.go` 一致。
- 纯 Go 在安卓上解析不了域名的问题，照 lgmon 的办法处理。支持 Wi-Fi 与移动网络切换、系统代理。
- 全面屏安全区、深浅色跟随应用主题、返回键（先关弹层，再回上一页，最后退到后台）、软键盘不遮挡输入框、上传头像走系统选图。
- 旋转屏幕、切到后台再回来、系统回收进程后，重新打开都不丢登录，也不白屏。引擎意外退出时自动重启一次，再失败就给出中文提示和“重试”。
- WebView 只能打开本机引擎的页面，外部链接交给系统浏览器。不申请用不到的权限。
- 没有正式签名时用调试签名，**不要自己生成发布密钥**。

验收：
- 在本机模拟器里实跑 API 26 和 API 35：安装、注册、登录、排盘、设置、退出登录、旋转、断网打开、杀进程后重开，附截图。模拟器只能停自己启动的。
- 全部黄金样本测试用安卓编译产物在模拟器里跑一遍，1080 张盘一致。
- 注册和登录用本地的账号服务测试，不给真实邮箱发信。
- APK 体积、冷启动时间写进交付说明。
- 加安卓的 CI 构建，不影响现有任务的耗时。

## android-002 更新与发布

等 android-001 合并后再做：应用内检查更新（从 GitHub Releases 取 APK 和 `SHA256SUMS`，校验通过才打开系统安装界面）、发布流程里加 APK、激活（等 client-011 合并）、API 服务（等 client-010 合并，在手机上也能开，只限本机其他应用访问，应用退出即停止，说明页交给系统浏览器打开）。正式签名密钥由用户保管，通过 CI 机密提供，缺少时发布流程应当停下，不能用调试签名发布。

## 不做

苹果版、应用商店上架、常驻后台服务、桌面小组件。
