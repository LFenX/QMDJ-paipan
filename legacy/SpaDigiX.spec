import os
from pathlib import Path
import sys

from PyQt6 import QtCore

root = Path(SPECPATH)
stage = Path(os.environ["SPADIGIX_STAGE"])
qt_bin = Path(QtCore.QLibraryInfo.path(QtCore.QLibraryInfo.LibraryPath.BinariesPath))
# 系统目录中同名的 VC 运行库在目标电脑上未必存在。
runtime = list(qt_bin.glob("msvcp140*.dll")) + list(Path(sys.base_prefix).glob("vcruntime140*.dll"))
required = {"msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "vcruntime140.dll", "vcruntime140_1.dll"}
if not required.issubset({path.name.lower() for path in runtime}):
    raise SystemExit("缺少打包所需的 VC 运行库")

standalone = stage / "SpaDigiX.py"
public = standalone.is_file()
a = Analysis(
    [str(standalone if public else next((root / "spadigix").glob("SpaDigiX*.py")))],
    pathex=[] if public else [str(stage), str(root.parent / "python")],
    binaries=[(str(path), ".") for path in runtime],
    datas=[] if public else [(str(stage / "资源图片"), "资源图片")],
    excludes=["ephem", "zhdate", "skyfield", "http.server", "unittest", "test", "pytest",
              "PyQt6.QtNetwork", "PyQt6.QtOpenGL", "PyQt6.QtQml", "PyQt6.QtQuick",
              "PyQt6.QtPrintSupport", "PyQt6.QtSvg", "PyQt6.QtWebEngineCore"],
)


def needed(name):
    path = Path(name)
    if "plugins" in path.parts:
        return path.name.lower() in {"qwindows.dll", "qwindowsvistastyle.dll"}
    if "translations" in path.parts:
        return False
    dll = path.name.lower()
    if dll in required:
        return len(path.parts) == 1
    # Windows 10 及以上从系统加载 UCRT；Qt 的 PDF、网络和 OpenGL 插件没有使用者。
    if dll.startswith("api-ms-win-") or dll == "ucrtbase.dll":
        return False
    return dll not in {"opengl32sw.dll", "d3dcompiler_47.dll", "qt6svg.dll", "qt6pdf.dll", "qt6network.dll"}


a.binaries = [item for item in a.binaries if needed(item[0])]
a.datas = [item for item in a.datas if needed(item[0])]
icon = str(root.parent / "assets" / "qmdj.ico")
pyz = PYZ(a.pure)
single = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="SpaDigiX" if public else "SpaDigiX-single",
             icon=icon, upx=False, console=False)
if not public:
    app = EXE(pyz, a.scripts, [], exclude_binaries=True, name="SpaDigiX", icon=icon, upx=False, console=False)
    directory = COLLECT(app, a.binaries, a.datas, name="SpaDigiX", upx=False)
