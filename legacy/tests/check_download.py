"""在临时中文目录隔离运行模块版或压缩包内的单文件，不读取本机设置。"""
import argparse
from contextlib import chdir
import importlib.util
import os
from pathlib import Path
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
        path.write_bytes(package.read("奇门遁甲排盘-旧版/SpaDigiX.py"))
    spec = importlib.util.spec_from_file_location("single", path)
    ui = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = ui
    spec.loader.exec_module(ui)
    return ui


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?")
    args = parser.parse_args()
    archive = args.archive.resolve() if args.archive else None
    for key in list(os.environ):
        if key.startswith("QMDJ_LEGACY_"):
            del os.environ[key]
    (LEGACY / "build").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="排盘测试-", dir=LEGACY / "build") as tmp, chdir(tmp):
        os.environ.update(APPDATA=tmp, LOCALAPPDATA=tmp, QT_QPA_PLATFORM="offscreen")
        sys.dont_write_bytecode = True
        attempts = []

        def audit(event, args):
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
            verify(app, window)
        finally:
            window.close()
        if attempts:
            raise AssertionError("程序尝试联网")
        if archive and not ui.LoginDialog and list(Path(tmp).rglob("*.ini")):
            raise AssertionError("免登录版产生了账号文件")


if __name__ == "__main__":
    main()
