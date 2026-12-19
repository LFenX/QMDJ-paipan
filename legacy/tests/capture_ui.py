"""在独立 Windows 桌面截取五个固定场景，只复制程序和图片。"""
import argparse
from contextlib import chdir
import importlib.util
import os
from pathlib import Path
import secrets
import shutil
import sys
import tempfile

import win32con
import win32service

LEGACY = Path(__file__).resolve().parents[1]
SCENES = (
    (0, "solar", (2024, 2, 4, 2, 58)),
    (1, "ganzhi", ("甲辰", "丙寅", "戊戌", "癸丑", "立春")),
    (2, "lunar", (2025, "闰六", "初八", 20, 0)),
    (2, "eleven", (2033, "闰十一", "初一", 19, 4)),
)


def capture(work, target):
    from PyQt6.QtWidgets import QApplication, QPushButton, QTextBrowser, QWidget

    sys.path[:0] = [str(work), str(LEGACY.parent / "python")]
    spec = importlib.util.spec_from_file_location("legacy_ui", next(work.glob("SpaDigiX*.py")))
    ui = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ui)
    app = QApplication([])

    def save(window, scene):
        app.processEvents()
        for field in window.findChildren(QTextBrowser):
            if field.verticalScrollBar().maximum() or field.horizontalScrollBar().maximum():
                raise AssertionError(f"{scene} 盘面出现滚动范围")
        name = f"{round(window.devicePixelRatioF() * 100)}-{scene}.png"
        if not window.grab().save(str(target / name)):
            raise OSError("截图保存失败")
        print(name)

    login = ui.LoginDialog()
    login.show()
    if login.username_input.text() or login.password_input.text():
        raise AssertionError("登录框必须为空")
    save(login, "login")
    login.hide()

    window = ui.TimeInfoApp()
    window.show()
    window.timer.stop()
    window.time_label.setText("温氏奇门当前时间: 2025-08-01 20:00:00")
    toggle = next(b for b in window.findChildren(QPushButton) if b.text() == "切换输入历法")
    for mode, scene, values in SCENES:
        if window.stacked_widget.currentIndex() != mode:
            toggle.click()
        page = window.stacked_widget.currentWidget()
        # 旧入口与拆分版的属性名不同，按控件在页面上的实际左右顺序取值。
        fields = [f for f in page.findChildren(QWidget) if hasattr(f, "input_text")]
        for field, value in zip(sorted(fields, key=lambda f: f.x()), values, strict=True):
            field.input_text.setText(str(value))
        window.show_info_button.click()
        window.show_info_button.setFocus()
        if not window.lunar_output1.text():
            raise AssertionError(f"{scene} 没有排盘")
        save(window, scene)
    window.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    parser.add_argument("--source", type=Path, default=LEGACY / "spadigix")
    parser.add_argument("--resources", type=Path, help="使用目录包中实际携带的图片")
    args = parser.parse_args()
    target = args.target.resolve()
    target.mkdir(parents=True, exist_ok=True)
    source = args.source.resolve()
    resources = (args.resources or source / "资源图片").resolve()
    desktop = win32service.CreateDesktop("capture-" + secrets.token_hex(8), 0, win32con.GENERIC_ALL, None)
    desktop.SetThreadDesktop()
    for key in tuple(os.environ):
        if key.startswith("QMDJ_LEGACY_"):
            del os.environ[key]
    (LEGACY / "build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=LEGACY / "build") as folder, chdir(folder):
        os.environ.update(APPDATA=folder, QT_QPA_PLATFORM="windows")
        work = Path(folder)
        for file in source.glob("*.py"):
            shutil.copyfile(file, work / file.name)
        shutil.copytree(resources, work / "资源图片")
        capture(work, target)


if __name__ == "__main__":
    main()
