# 旧客户端性能基线

2026-12-19，程序源码取自 `a5b3895`。Windows 11 家庭版 10.0.26300，Intel Core i9-13900K（24 核、32 线程），系统可用物理内存总量 31.7 GiB。源码用 64 位 CPython 3.12.1、PyQt6 和 Qt 6.6.1、ephem 4.1.5、zhdate 0.1。原版为 SDXAPP0.exe，40,847,838 字节（40.85 MB）。

## 结果

每列取 5 个独立新进程的中位数。除内存外，单位均为毫秒。

| 版本 | 启动到登录窗 | 登录到主窗 | 界面首次排盘 | 界面重复排盘 | 工作集 MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原版 exe | 8163.44 | 1445.94 | 66.68 | 62.39 | 131.92 |
| 仓库源码 | 1840.54 | 1481.95 | 50.75 | 20.53 | 126.21 |

单独调用源码的 `build_chart_from_solar`，首次为 **55.213 ms**，同年重复为 **0.1042 ms/次**。原版 exe 没有对外的计时接口，未测其纯计算耗时。界面与纯计算由不同进程分别采样，不能把两个中位数相减来推算绘制耗时。后续对照 1 ms 目标时同时报告两种口径。

<details>
<summary>各轮结果（顺序同上，末两列是源码核心耗时）</summary>

| 轮次 | 登录窗 | 主窗 | 首次 | 重复 | 工作集 | 核心首次 | 核心重复 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 原版 1 | 8221.49 | 1595.35 | 64.11 | 64.09 | 131.74 | — | — |
| 原版 2 | 8163.44 | 1445.94 | 52.33 | 65.86 | 131.92 | — | — |
| 原版 3 | 8334.35 | 1497.79 | 66.68 | 59.18 | 131.98 | — | — |
| 原版 4 | 6131.03 | 1301.54 | 66.74 | 62.39 | 132.25 | — | — |
| 原版 5 | 6075.37 | 1165.98 | 81.34 | 49.32 | 131.70 | — | — |
| 源码 1 | 1831.60 | 1481.95 | 43.21 | 14.22 | 126.50 | 54.874 | 0.1033 |
| 源码 2 | 1852.84 | 1067.73 | 67.94 | 23.55 | 126.50 | 55.058 | 0.1042 |
| 源码 3 | 1840.54 | 1658.13 | 71.59 | 22.28 | 126.21 | 55.264 | 0.1041 |
| 源码 4 | 1904.00 | 1446.49 | 45.55 | 20.53 | 126.20 | 55.438 | 0.1043 |
| 源码 5 | 1822.15 | 1648.26 | 50.75 | 20.37 | 126.07 | 55.213 | 0.1055 |

</details>

## 复测

在仓库根目录运行。计时脚本另用 pywin32 307、psutil 6.0.0、comtypes 1.5.0。将 `$exe` 设为待测程序的完整路径。目录包使用 `--exe $exe --onedir`，体积包含相邻的 `_internal`。

```powershell
py -3.12 -m unittest discover -s legacy/tests -v
py -3.12 legacy/benchmark.py
py -3.12 legacy/benchmark.py --exe $exe
```

- 脚本只向 `legacy/build` 下的临时目录复制程序。在独立 Windows 桌面上运行，用临时生成的测试数据登录。原版和源码都使用同一套 Windows 无障碍接口、定向窗口消息和 `perf_counter` 计时。
- 冷启动指新进程，从创建进程前到首次检测到登录窗可见。包含单文件解压或解释器加载，排除复制阶段。系统文件缓存保留，没有重启机器。登录从投递登录按钮按下消息到主窗可见。两项都以窗口可见为准，最多每 2 ms 轮询一次，不含人工输入。
- 界面交替输入黄金样本中 2024-02-29 的 16:19 和 23:19。从投递「一键排盘」按下消息到读出匹配的完整新标题，包含消息分发和无障碍读取开销，不等待显示器刷新。第一次单列，之后 6 次取中位数。最后等待 200 ms，合计启动进程和主窗所属进程的 RSS（同一进程只计一次，跨进程共享页可能重复统计）。
- 核心另开解释器，导入后计首次调用，再交替输入同一对样本共 1,000 次取平均。后续版本要沿用上述样本、次数和统计方法。

## 九项复核

1. **节气计算**。源码按年缓存，空缓存连续排同年 5 次为 1 次未命中、4 次命中。原版 exe 重复排盘仍耗时 62.39 ms，单凭外部计时无法确认内部迭代次数。任务书中约 24 ms 和 30 ms 的数值在本机没有复现。
2. **闰月**。固定当前时间为 2025-08-01 20:00，农历框填成六月初八，实际排出 7 月 2 日。2,166 个闰月日期按普通月输入，2,149 个日期错位，17 个因普通月没有三十而抛异常。对应公历输入全部匹配。
3. **非法输入**。离屏点击真实按钮，2023 年正月三十和公历年份 `abc` 均导致子进程退出，Windows 退出码 `0xC0000409`。直接调用槽函数分别为 `TypeError`、`ValueError`。公历月份填 `abc` 会提示，分钟填 60 仍会出盘。这些结论来自仓库源码。
4. **重复代码**。三页分别设置输入框样式，主窗里重复定义提示框函数，外圈宫位重复构造相同类型的控件。
5. **资源**。BJJ.png 为 1708×1264、3,278,329 字节，登录窗为 740×480。TTB.png 为 948×958、1,279,162 字节，提示按钮为 19×19。TGDI.png 为 1066×799、802,968 字节，标题按钮为 25×25。按文件字节数计。
6. **本地状态**。用随机测试值验证源码保存后可以明文读回，路径随工作目录变化。原版 exe 从工作目录直接读取，源码从其「配置」子目录读取。未使用真实用户数据。
7. **高 DPI**。离屏 100%、125%、150% 下，公历和农历的年份下拉文字均需 48 个逻辑像素，样式提供 31 个，存在截断风险。所测盘面文本浏览框均未出现滚动范围。尚不能据此断言所有真机缩放效果。
8. **单文件**。原版副本在临时目录创建了 PyInstaller 的 `_MEI` 解压目录，窗口由子进程持有。冷启动数据包含该过程，未单独估算解压耗时。
9. **农历上限**。下拉最后一年实测为 2099，公历为 2100。源码农历输入手动校验允许 2100。

### 自动测试与问题复现

测试覆盖 1,080 个盘键、2,213 条公历样本、2,166 天闰月及 20 条非法输入。离屏测试在阴、阳遁各选一例，分别经公历、干支和农历按钮，逐字核对标题、回显和 50 个格子。基线 25 项中 9 项预期失败，分别是整组闰月农历输入、闰月当前时间和 7 个误接受的非法输入。其余 13 个非法输入只确认旧核心抛异常，未要求统一错误类型。

以下前两次点击会导致旧版测试进程异常退出，每次单独运行。

```powershell
foreach ($case in 'small','year','month','minute') {
    py -3.12 legacy/tests/probe_issues.py $case
    Write-Output "$case $LASTEXITCODE"
}
$previousScale = $env:QT_SCALE_FACTOR
try {
    foreach ($scale in '1','1.25','1.5') {
        $env:QT_SCALE_FACTOR = $scale
        py -3.12 legacy/tests/probe_issues.py dpi
    }
} finally {
    $env:QT_SCALE_FACTOR = $previousScale
}
```

## legacy-002 接入共享核心后

同一机器、同一计时脚本与样本。测量 legacy-002 时干支取当前时间仍用 ephem 和 zhdate。交节精确到分后，三页统一按北京时间取值，旧客户端不再依赖这两个库。该轮没有重新打包，原版 exe 仅作基线。

| 源码中位数 | 登录窗 ms | 主窗 ms | 界面首次 ms | 界面重复 ms | 工作集 MiB | 核心首次 ms | 核心重复 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线 | 1840.54 | 1481.95 | 50.75 | 20.53 | 126.21 | 55.213 | 0.1042 |
| 共享核心 | 2115.72 | 1367.07 | 18.02 | 17.31 | 131.45 | 0.2714 | 0.0790 |

核心的首次和重复调用都在 1 ms 内。界面计时仍高于 1 ms。这 5 轮的启动到登录窗时间比基线长 275.18 ms，工作集增加约 5.24 MiB。总耗时包含加载共享模块及其依赖，尚未分离各项开销。

基线的预期失败标记已全部移除。离屏测试逐日模拟 2,166 次闰月「获取当前时间」并检查输入、回显、标题和 50 格。4 种独立进程探针均显示中文提示，程序仍在运行，测试进程正常退出。另在 Windows 原生平台 150% 缩放下检查年份下拉，文字实际宽 28 个逻辑像素，可用 31 个。基线离屏环境用了替代字体，不能据其 48 像素的宽度判定 Windows 下的截断情况。

## legacy-003 启动排查与界面对照

### 登录前加载了什么

用 `profile_imports.py` 交替测量四个版本。每个版本各开 7 个 Python 进程，逐轮反转顺序。入口耗时从开始导入到能取到登录窗类，子模块取 `-X importtime` 的累计值。下表均为毫秒中位数，子模块彼此嵌套，不能相加。「—」表示登录前没有导入。

| 版本 | 入口 | spadigix_core | qmdj_paipan | http.server | PyQt6.QtWidgets |
| --- | ---: | ---: | ---: | ---: | ---: |
| 基线 a5b3895 | 222.35 | 59.30 | — | — | 89.96 |
| 接入共享核心 6b6d270 | 368.72 | 211.59 | 139.06 | 109.13 | 85.79 |
| 交节到分 64666b3 | 247.93 | 80.45 | 28.09 | — | 93.63 |
| 拆分界面 bce7fa7 | 248.83 | — | — | — | 127.59 |

接入共享核心后，入口加载多了 146.37 ms，其中共享模块连带导入了 HTTP 服务。主分支后来已将 HTTP 和命令行模块改为按需加载。拆分版到主窗创建时才加载排盘模块。两版现在的入口导入时间接近。该探针不创建窗口，各快照只复制源文件，没有预编译缓存。原基准的 275.18 ms 增量有可以复现的导入开销，也含窗口初始化和系统波动，无法全部归因于导入。

复现时，把表中前三个提交的 `legacy/spadigix/*.py` 分别放到以下三个快照目录。后两个快照还要把各自同一提交的 `python/qmdj_paipan.py` 放在入口旁，避免导入当前版本。只测旧版本时需要安装 ephem 和 zhdate。

```powershell
py -3.12 legacy/profile_imports.py legacy/build/snapshot-001 legacy/build/snapshot-002 legacy/build/snapshot-exact legacy/spadigix
py -3.12 legacy/profile_settings.py
```

### 同口径五轮复测

继续用 `benchmark.py` 的两个公历时刻和同样的窗口、进程、计时方式。两行使用同一份精确到分的核心。拆分前从 64666b3 提取程序与资源，在同一脚本中仅把 `SOURCE` 指向该目录。拆分后直接运行当前脚本。

| 源码中位数 | 登录窗 ms | 主窗 ms | 界面首次 ms | 界面重复 ms | 工作集 MiB | 核心首次 ms | 核心重复 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 拆分前 64666b3 | 1852.25 | 1286.79 | 13.62 | 19.10 | 126.44 | 0.3474 | 0.0771 |
| 拆分后 bce7fa7 | 2056.14 | 1257.73 | 23.58 | 14.93 | 123.75 | 0.3489 | 0.0756 |

本轮启动到登录增加 203.89 ms，登录到主窗减少 29.06 ms，工作集减少 2.69 MiB。界面首次比拆分前慢 9.96 ms，重复快 4.17 ms。拆分后五次的界面首次分布在 15.30–25.57 ms，暂不能把变化归于某一处绘制逻辑。

基准每轮都新建两份旧格式的登录文件，拆分版每轮都要迁移并从磁盘解密校验。为了解这一笔开销，另用 `profile_settings.py` 交替测 3 种初始状态，每种 5 个新进程。只计配置目录选择和登录信息读取，不创建界面。空目录为 3.53 ms，首次迁移为 131.24 ms，已有密文为 27.73 ms。日常启动无需重复迁移。这个分项不能从整窗中位数里直接扣除。界面计时仍包含 Qt 事件和无障碍读取，超过 1 ms，纯计算在 1 ms 内。此阶段未打包。

### 原生窗口

`tests/capture_ui.py` 在独立 Windows 桌面只复制程序和图片，清空登录相关环境变量，固定时钟显示。用 Qt 原生 Windows 插件分别抓取空白登录窗、公历、干支、闰六和闰十一。主分支与拆分版在 100%、125%、150% 三档共 15 组截图的尺寸及每个像素都相同。检查了年份、闰十一、工具栏及双行盘面，未见截断，盘内文本浏览框没有滚动范围。[拆分前截图](tests/screenshots/legacy-003-before/)和[拆分后截图](tests/screenshots/legacy-003-after/)各保留四张。

本机显示缩放为 150%，以下因子与系统缩放相乘。基准快照目录中还要有原有的 `资源图片` 目录。其他机器按实际缩放换算，文件名前缀是 Qt 实际报告的缩放百分比。

```powershell
$previousScale = $env:QT_SCALE_FACTOR
try {
    foreach ($factor in '0.6666666667','0.8333333333','1') {
        $env:QT_SCALE_FACTOR = $factor
        py -3.12 legacy/tests/capture_ui.py legacy/build/before003 --source legacy/build/snapshot-exact
        py -3.12 legacy/tests/capture_ui.py legacy/build/after003
    }
} finally {
    $env:QT_SCALE_FACTOR = $previousScale
}
```

## legacy-004 资源与打包

建议版本号 **1.0.8**，窗口标题未改。构建和试用方法见 [BUILD.md](BUILD.md)。在上述同一台电脑上测量，用 Python 3.12.1 x64、PyInstaller 6.10.0、PyQt6 和 Qt 6.6.1、pywin32 307 构建。两种包使用同一份分析结果，内置校验值取自一组随机测试数据。

**建议优先试用单文件版**。它比原版小 47.77%，拷贝方便，五轮冷启动中位数比原版短 1.33 秒。经常启动、固定放在一台电脑上时，可选目录版。这组测量里它比新单文件版早约 0.65 秒出现登录窗，工作集少约 8.48 MiB，但需要保留完整目录，磁盘占用比原版大。最终包型由用户选择。

| 版本 | 总字节数 | 登录窗 ms | 主窗 ms | 界面首次 ms | 界面重复 ms | 工作集 MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 原版 exe | 40,847,838 | 8163.44 | 1445.94 | 66.68 | 62.39 | 131.92 |
| 单文件 | 21,334,495 | 6829.00 | 1313.92 | 19.33 | 14.99 | 98.32 |
| 目录包，含 _internal | 51,660,010 | 6177.20 | 1374.92 | 15.82 | 13.80 | 89.84 |

仍用基线的 `benchmark.py`，每轮重新复制程序和临时登录配置，不清系统缓存。两种成品都包含旧配置的首次迁移，不包含手输或注册的时间。体积按文件长度累加，未压缩目录，也没有只计算目录中的启动程序。打包时使用不同的随机盐，复测时文件大小可能略有变化。

**冷启动的离散程度较大**。单文件第一轮为 16.29 秒，显著慢于原版中位数。目录版单轮在 2.64 至 6.35 秒之间。两组中位数均达到目标，不能据此保证每一次启动都更快。

**界面排盘没有达到 1 ms**。计时包含窗口消息、Qt 控件更新和读取完整标题。两个 exe 都没有纯计算计时接口。另用相同源码运行 5 次 `py -3.12 legacy/benchmark.py --core-sample`，纯计算首次中位数为 0.2112 ms，重复为 0.0396 ms/次。不要将源码核心耗时当成成品的界面用时。

<details>
<summary>两种成品的各轮结果</summary>

| 轮次 | 登录窗 ms | 主窗 ms | 首次 ms | 重复 ms | 工作集 MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 单文件 1 | 16288.10 | 2123.60 | 25.38 | 14.99 | 98.64 |
| 单文件 2 | 7414.85 | 1617.55 | 19.33 | 16.42 | 98.32 |
| 单文件 3 | 6829.00 | 1090.53 | 24.33 | 12.80 | 98.32 |
| 单文件 4 | 5650.07 | 1313.92 | 14.76 | 15.84 | 98.17 |
| 单文件 5 | 5507.99 | 1001.12 | 10.75 | 14.25 | 98.27 |
| 目录 1 | 2753.57 | 1374.92 | 14.17 | 16.18 | 89.79 |
| 目录 2 | 2637.31 | 1296.66 | 20.96 | 15.79 | 90.23 |
| 目录 3 | 6218.84 | 1624.94 | 22.98 | 13.80 | 89.84 |
| 目录 4 | 6347.37 | 1235.99 | 15.82 | 12.87 | 89.84 |
| 目录 5 | 6177.20 | 1376.02 | 14.39 | 12.73 | 89.24 |

</details>

### 图片与界面

原有 10 张资源共 5,605,169 字节。构建时只带使用中的图，按原程序实际缩放顺序生成 640×480 背景，按钮图标按 100%、125%、150%、200% 生成，窗口图标留多档尺寸。成品资源共 645,459 字节，减少 88.48%。源码原图保留。

使用 `tests/capture_ui.py` 一次加载原图、一次指定成品的资源目录。100%、125%、150% 下空登录窗、公历、干支、闰六、闰十一共 15 对截图逐像素一致。[压缩前](tests/screenshots/legacy-004-before/)和[压缩后](tests/screenshots/legacy-004-after/)各保留 100%、150% 的登录窗和公历主窗。

也测试了把 40 个图标文件合成一个 ZIP 的做法。同一脚本各跑 5 轮，单文件、目录版的登录窗中位数分别为 7967.32、6257.30 ms，工作集为 99.20、90.61 MiB。未观察到启动优势，成品保留分档 PNG。

### 隔离验证和运行库

**本机仍装有 Python，未在干净系统实测。** 测试工具在父进程运行。每次只复制单文件，或目录版启动程序和相邻的 `_internal`，到空临时目录。子进程的 PATH 只含系统目录，环境中不传 Python、Qt 和开发登录变量。工作目录、用户目录、APPDATA、LOCALAPPDATA、临时目录均指向该次独立目录。无源码、无预置配置。

两种成品分别走一遍内置登录和注册后登录，共 4 次，全部使用临时随机值。每次勾选记住密码，实际点击排盘按钮，交替检查 3 次完整标题，最终经 Windows 无障碍接口读回 2024-02-29 16:19 的 50 格，与黄金样本逐格相同。检查过 PyInstaller 归档及目录文件，包含 `qmdj_paipan`，没有 ephem、zhdate、skyfield、测试模块或测试登录值的明文。

排盘后枚举每个程序及其子进程的已加载模块。5 个 VC 运行库 `msvcp140.dll`、`msvcp140_1.dll`、`msvcp140_2.dll`、`vcruntime140.dll`、`vcruntime140_1.dll` 都来自包内。Python、Qt 和 pywin32 扩展也都来自包内。Qt 仅保留 Core、Gui、Widgets 及 Windows 平台和样式插件，pywin32 仅保留 win32crypt、win32cryptcon 和 pywintypes。Windows 10 及以上的通用 C 运行库由系统提供，见 [Microsoft 的 UCRT 说明](https://learn.microsoft.com/en-us/cpp/windows/universal-crt-deployment?view=msvc-170)。

<details>
<summary>4 次验证共同的 92 个包外模块</summary>

均在 Windows 目录。逐一用 `Get-AuthenticodeSignature` 检查同名 System32 文件，92 个均具有有效的 Microsoft 签名。以下按文件名小写排序。

```text
advapi32.dll authz.dll bcp47langs.dll bcrypt.dll bcryptprimitives.dll
cfgmgr32.dll clbcatq.dll combase.dll comctl32.dll comdlg32.dll
coremessaging.dll coreuicomponents.dll crypt32.dll cryptbase.dll cryptnet.dll
cryptsp.dll d3d10warp.dll d3d11.dll d3d12.dll d3d9.dll
dataexchange.dll dcomp.dll devobj.dll directxdatabasehelper.dll dpapi.dll
dui70.dll duser.dll dwmapi.dll dwrite.dll dxcore.dll
dxgi.dll gdi32.dll gdi32full.dll imagehlp.dll imm32.dll
inputswitch.dll kernel.appcore.dll kernel32.dll kernelbase.dll microsoft.internal.warppal.dll
mlang.dll mpr.dll msasn1.dll msctf.dll msctfmonitor.dll
msctfp.dll msi.dll msiltcfg.dll msutb.dll msvcp_win.dll
msvcrt.dll netapi32.dll netutils.dll ntdll.dll ole32.dll
oleacc.dll oleaut32.dll onecorecommonproxystub.dll powrprof.dll profapi.dll
rpcrt4.dll rsaenh.dll sechost.dll setupapi.dll shcore.dll
shell32.dll shlwapi.dll srvcli.dll sspicli.dll sxs.dll
textinputframework.dll twinapi.appcore.dll ucrtbase.dll uianimation.dll uiautomationcore.dll
umpdc.dll user32.dll userenv.dll uxtheme.dll version.dll
win32u.dll windows.storage.dll windows.ui.core.textinput.dll windows.ui.dll windows.ui.immersive.dll
windowscodecs.dll windowsudk.shellcommon.dll winmm.dll wintrust.dll wintypes.dll
ws2_32.dll wtsapi32.dll
```

</details>

### 复测命令

`$out` 取构建命令输出的时间戳目录。截图因子对应本机 150% 的系统缩放。

```powershell
py -3.12 legacy/benchmark.py --exe "$out\SpaDigiX-single.exe"
py -3.12 legacy/benchmark.py --exe "$out\SpaDigiX\SpaDigiX.exe" --onedir
$previousScale = $env:QT_SCALE_FACTOR
try {
    foreach ($factor in '0.6666666667','0.8333333333','1') {
        $env:QT_SCALE_FACTOR = $factor
        py -3.12 legacy/tests/capture_ui.py legacy/build/before004
        py -3.12 legacy/tests/capture_ui.py legacy/build/after004 --resources "$out\SpaDigiX\_internal\资源图片"
    }
} finally {
    $env:QT_SCALE_FACTOR = $previousScale
}
```
