"""在临时中文目录隔离运行模块版或压缩包内的单文件，不读取本机设置。"""
import argparse
from contextlib import chdir
import importlib.util
import os
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from samples import LEGACY, SOURCE
from bundle_cases import verify


def load_single(archive, work):
    sys.path.remove(str(SOURCE))
    path = work / "SpaDigiX.py"
    with ZipFile(archive) as package:
        folder = "奇门遁甲排盘-旧版/"
        files = ["qmdj_paipan.py", "SpaDigiX.py", "SpaDigiX.exe", "使用说明.txt"]
        if package.namelist() != [folder + name for name in files] or package.testzip():
            raise AssertionError("压缩包内容或校验失败")
        if package.read(folder + files[0]) != (LEGACY.parent / "python" / files[0]).read_bytes():
            raise AssertionError("排盘函数与原文件不一致")
        if not package.read(folder + "使用说明.txt").decode("utf-8").startswith("\ufeff"):
            raise AssertionError("使用说明缺少 UTF-8 BOM")
        path.write_bytes(package.read(folder + path.name))
    spec = importlib.util.spec_from_file_location("single", path)
    ui = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = ui
    spec.loader.exec_module(ui)
    return ui


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?")
    parser.add_argument("--screenshots", type=Path, help="改在独立 Windows 桌面检查尺寸并截图")
    args = parser.parse_args()
    target = args.screenshots.resolve() if args.screenshots else None
    archive = args.archive.resolve() if args.archive else None
    for key in list(os.environ):
        if key.startswith("QMDJ_LEGACY_"):
            del os.environ[key]
    (LEGACY / "build").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="排盘测试-", dir=LEGACY / "build") as tmp, chdir(tmp):
        os.environ.update(APPDATA=tmp, LOCALAPPDATA=tmp, QT_QPA_PLATFORM="offscreen")
        sys.dont_write_bytecode = True
        if target:
            import win32con
            import win32service
            desktop = win32service.CreateDesktop("layout-" + secrets.token_hex(8), 0, win32con.GENERIC_ALL, None)
            desktop.SetThreadDesktop()
            os.environ["QT_QPA_PLATFORM"] = "windows"
        attempts = []
        account_files = []

        def audit(event, args):
            if event == "open" and isinstance(args[0], str):
                path = Path(args[0])
                if path.name in {"config.ini", "credentials.ini", "remember_password.ini"} or "配置" in path.parts:
                    account_files.append(event)
            if event in {"socket.connect", "socket.bind", "socket.getaddrinfo", "socket.sendto"}:
                attempts.append(event)
                raise OSError("测试禁止联网")

        sys.addaudithook(audit)
        if archive:
            ui = load_single(archive, Path(tmp))
        else:
            import main_window as ui
        from PyQt6.QtWidgets import QApplication

        app = QApplication([])
        window = ui.TimeInfoApp()
        window.timer.stop()
        try:
            if target:
                from check_layout import check_layout
                check_layout(app, window, target)
            else:
                verify(app, window)
        finally:
            window.close()
        if attempts:
            raise AssertionError("程序尝试联网")
        if archive and ui.LoginDialog is None and (account_files or list(Path(tmp).rglob("*.ini"))):
            raise AssertionError("免登录版访问了账号文件")


if __name__ == "__main__":
    main()
