# 构建旧版 Windows 客户端

在 Windows 10 或 11 的 64 位环境中安装带有 `py` 启动器的 Python 3.12 x64。以下命令从仓库根目录运行。

## 内置登录

如果成品需要在新电脑上直接登录或注册，先把 [样例](builtin.example.json) 复制为 `legacy/builtin.local.json`，仅在本机把三个占位值换成实际内容。文件用 UTF-8 保存，`codes` 是非空字符串数组。该文件已被 [legacy/.gitignore](.gitignore) 忽略。不要强制添加它，也不要把它放进程序目录或分发包。

缺少文件仍能构建。控制台会提示「这个成品没有内置账号和注册码」。这种包可以使用已有的本机注册信息，在没有配置的新电脑上无法直接登录或注册。文件存在但格式错误、字段为空或仍含样例占位值时，构建会停止。

[构建脚本](prepare_build.py)把用户名与密码作为一组，每个注册码各为一组，分别生成 16 字节随机盐。每组仅写入盐和 PBKDF2-HMAC-SHA256 校验值，迭代 600,000 次，参数参考 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2)。同一份输入重新打包时盐也会改变。源码开发保留原有的三个环境变量，成品不从环境变量读取登录值。本地校验仍是离线功能，注册后的本机信息和记住密码沿用 Windows 当前用户的 DPAPI 保护。

## 一条命令构建

```powershell
.\legacy\build.ps1
```

首次运行需要联网下载 [构建依赖](requirements-build.txt)。脚本在 `legacy/build/pack-env` 建独立环境，两种包共用一次 PyInstaller 分析。每次成功构建都输出到新的 `legacy/dist/<时间戳>/`，控制台列出完整路径。旧包和旧配置不会被清理。

- 单文件版为 `SpaDigiX-single.exe`，复制这个文件即可。
- 目录版请复制整个 `SpaDigiX` 文件夹，保留相邻的 `_internal`，再启动其中的 `SpaDigiX.exe`。
- 不要把个人配置随包复制。两种包使用相同的窗口标题和配置规则，默认写在程序旁的「配置」，不可写时改用 `%APPDATA%\SpaDigiX\配置`。构建产物只保留在本地。

## 验证

[实测报告](BENCHMARK.md)列出原版及两种成品的体积、响应时间、工作集和依赖检查。验证脚本另需在运行测试的 Python 3.12 环境安装 PyQt6、pywin32、psutil、comtypes 和 PyInstaller，与构建环境分开。

```powershell
py -3.12 -m unittest discover -s legacy/tests -v
py -3.12 legacy/tests/check_package.py
```

第二条命令会用临时随机值重新生成一对测试包，不会读取本机的内置登录文件。它检查模块和明文，再在独立桌面分别走内置登录和注册，勾选记住密码，核对黄金样本标题、50 个格子及运行库加载路径。测试包只有随机值，不能作为自用成品。
