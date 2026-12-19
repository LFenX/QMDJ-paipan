import os
import tempfile
from contextlib import chdir, contextmanager

from samples import LEGACY

os.environ["QT_QPA_PLATFORM"] = "offscreen"

from PyQt6.QtWidgets import QApplication, QPushButton


@contextmanager
def client():
    (LEGACY / "build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=LEGACY / "build") as work, chdir(work):
        import input_panel
        from main_window import TimeInfoApp

        app = QApplication.instance() or QApplication([])
        window = TimeInfoApp()
        window.show()
        app.processEvents()
        try:
            yield app, input_panel, window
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
    return window.stacked_widget.widget(mode).fields


def fill(window, mode, values):
    for field, value in zip(inputs(window, mode), values, strict=True):
        field.input_text.setText(str(value))


def read_boxes(window):
    return {name: widget.toPlainText() if hasattr(widget, "toPlainText") else widget.text()
            for name, widget in window.output_boxes.items()}
