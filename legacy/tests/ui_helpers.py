import importlib.util
import os
import tempfile
from contextlib import chdir, contextmanager

from samples import LEGACY, SOURCE

os.environ["QT_QPA_PLATFORM"] = "offscreen"

from PyQt6.QtWidgets import QApplication, QPushButton

FIELDS = ("NIANSHUCHUKUANG", "YUESHUCHUKUANG", "RISHUCHUKUANG", "SHISHUCHUKUANG", "JIEQIYDSHUCHU")


@contextmanager
def client():
    # 界面模块导入时就会在当前目录创建“配置”。
    (LEGACY / "build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=LEGACY / "build") as work, chdir(work):
        spec = importlib.util.spec_from_file_location("legacy_ui", next(SOURCE.glob("SpaDigiX*.py")))
        ui = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ui)
        app = QApplication.instance() or QApplication([])
        window = ui.TimeInfoApp()
        window.show()
        app.processEvents()
        try:
            yield app, ui, window
        finally:
            window.close()
            app.processEvents()


def inputs(window, mode):
    toggle = next(b for b in window.findChildren(QPushButton) if b.text() == "切换输入历法")
    for _ in range(3):
        if window.stacked_widget.currentIndex() == mode:
            break
        toggle.click()
    else:
        raise AssertionError("无法切换输入历法")
    if mode == 0:
        return [getattr(window, f"time_entry{i}") for i in range(1, 6)]
    suffix = "NONGLI_shuru" if mode == 2 else "_shuru"
    return [getattr(window, name + suffix) for name in FIELDS]


def fill(window, mode, values):
    for field, value in zip(inputs(window, mode), values, strict=True):
        field.input_text.setText(str(value))
