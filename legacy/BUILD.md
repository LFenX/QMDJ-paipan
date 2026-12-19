# 构建旧版 Windows 客户端

在 Windows 10 或 11 的 64 位环境中安装带有 `py` 启动器的 Python 3.12 x64。以下命令从仓库根目录运行。

## 公开下载包

请按使用场景选择其中一条命令。第二次成功构建会替换上一次的 `legacy/dist/qmdj-legacy.zip`，需要保留两版时先把上一份复制到别处。

| 命令 | 来源与登录方式 |
|---|---|
| `.\legacy\bundle.ps1 -NoLogin` | 解压后双击直接排盘，无需账号，退出程序时也不读写登录文件。 |
| `.\legacy\bundle.ps1` | 保留登录、注册和退出登录窗口。公开 exe 只能使用已有本机注册信息，新电脑上没有内置账号或注册码。源码仍可使用原有的开发环境变量。 |

压缩包只有一个文件夹「奇门遁甲排盘-旧版」。其中 `qmdj_paipan.py` 是原样复制的独立排盘函数，[合成脚本](standalone.py)按模块生成可阅读的 `SpaDigiX.py`，在末尾内嵌压缩图片。`SpaDigiX.exe` 直接由这份单文件源码构建。带 UTF-8 BOM 的「使用说明.txt」给出启动方法和闰月调用示例。无需另外复制图片、配置或账号文件。

公开构建不复用自用程序，不生成内置登录校验值。[打包脚本](bundle.py)只把环境变量及本机 `builtin.local.json` 的值用于泄漏检查。如果提供了本机文件，内容必须有效。检查覆盖四个文件、exe 内部的 PyInstaller 归档、解压后的 Python 模块和内嵌标准库。发现可疑值或额外配置就终止，上一份通过检查的下载包保留。公开包不用自用构建的随机盐，并固定文件顺序、时间戳和 Python 哈希种子，便于同一环境复核。

### 核对下载包

先在仓库根目录建一个只安装客户端依赖的干净环境。下例核对免登录包，复核登录包时改用默认构建，去掉两个原生窗口命令里的 `--no-login`。

```powershell
.\legacy\bundle.ps1 -NoLogin
$zip = '.\legacy\dist\qmdj-legacy.zip'
$clean = '.\legacy\build\bundle-clean\Scripts\python.exe'
py -3.12 -m venv .\legacy\build\bundle-clean
& $clean -m pip install PyQt6 pywin32
& $clean -I -X utf8 legacy/tests/check_download.py
& $clean -I -X utf8 legacy/tests/check_download.py $zip
py -3.12 legacy/tests/check_download_exe.py $zip --no-login
py -3.12 legacy/tests/check_download_exe.py $zip --no-login --python $clean
```

前两个核对命令分别加载仓库源码和仅解压出来的 `SpaDigiX.py`。三个入口逐条核对日期样本和全部闰月，标题、时间和 50 格都要一致。日期样本未覆盖的盘面组合采用相同日干的时分补测，50 格仍以 `golden/boards.json` 为准。测试期间禁止 Python 建立网络连接，免登录版还会检查账号文件访问。

后两个命令需要下文列出的测试工具。它们分别启动 exe 和干净环境中的单文件源码，每次只复制一个文件，在独立 Windows 桌面用临时中文只读目录启动，抽查交节前后、23 点、闰六、闰十一和上限。exe 运行时只在 PATH 保留系统目录，再逐项检查已加载的运行库路径。登录测试只用临时随机账号。

在 Windows 原生平台复核各档缩放时，给 `check_download.py $zip` 加 `--screenshots legacy/build/截图`。用 `QT_SCALE_FACTOR` 乘以系统缩放得到目标比例，文件名前缀以实际报告为准，详见[原生窗口测法](BENCHMARK.md#原生窗口)。每档检查最小、中间、初始、最大四种窗口，盘内文本不得滚动，缩小时可滚动查看其余宫位。[主窗截图](tests/screenshots/legacy-005/)使用固定的演示时间。

## 自用构建的内置登录

如果成品需要在新电脑上直接登录或注册，先把 [样例](builtin.example.json) 复制为 `legacy/builtin.local.json`，仅在本机把三个占位值换成实际内容。文件用 UTF-8 保存，`codes` 是非空字符串数组。该文件已被 [legacy/.gitignore](.gitignore) 忽略。不要强制添加它，也不要把它放进程序目录或分发包。

缺少文件仍能构建。控制台会提示「这个成品没有内置账号和注册码」。这种包可以使用已有的本机注册信息，在没有配置的新电脑上无法直接登录或注册。文件存在但格式错误、字段为空或仍含样例占位值时，构建会停止。

[构建脚本](prepare_build.py)把用户名与密码作为一组，每个注册码各为一组，分别生成 16 字节随机盐。每组仅写入盐和 PBKDF2-HMAC-SHA256 校验值，迭代 600,000 次，参数参考 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2)。同一份输入重新打包时盐也会改变。源码开发保留原有的三个环境变量，成品不从环境变量读取登录值。本地校验仍是离线功能，注册后的本机信息和记住密码沿用 Windows 当前用户的 DPAPI 保护。

## 一条命令构建自用版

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
