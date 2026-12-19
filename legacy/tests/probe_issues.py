"""复核基线中的闪退与尺寸问题。每种输入都必须启动独立进程。"""
import sys

from ui_helpers import client, fill, inputs
from PyQt6.QtCore import QTimer
from PyQt6.QtWidgets import QMessageBox, QStyle, QStyleOptionComboBox, QTextBrowser

CASES = {
    "small": (2, (2023, "一", "三十", 0, 0)),
    "year": (0, ("abc", 1, 1, 0, 0)),
    "month": (0, (2023, "abc", 1, 0, 0)),
    "minute": (0, (2023, 1, 1, 0, 60)),
}


def measure(app, window):
    fill(window, 0, (2024, 2, 29, 16, 19))
    window.show_info_button.click()
    app.processEvents()
    overflow = []
    for name, widget in window.output_boxes.items():
        if isinstance(widget, QTextBrowser):
            if widget.verticalScrollBar().maximum() or widget.horizontalScrollBar().maximum():
                overflow.append(name)
    print("缩放", window.devicePixelRatioF(), "文本浏览框可滚动", len(overflow))
    for i in (0, 2):
        year = inputs(window, i)[0].combo_box
        option = QStyleOptionComboBox()
        year.initStyleOption(option)
        rect = year.style().subControlRect(QStyle.ComplexControl.CC_ComboBox, option,
                                           QStyle.SubControl.SC_ComboBoxEditField, year)
        print(("公历", "干支", "农历")[i], "最后一年", year.itemText(year.count() - 1),
              "文字宽", year.fontMetrics().horizontalAdvance("2024"), "可用宽", rect.width())


def main(case):
    if sys.platform == "win32":
        import ctypes
        # 防止崩溃报告对话框阻塞这个测试子进程。
        ctypes.windll.kernel32.SetErrorMode(0x0002)
    with client() as (app, _, window):
        if case == "dpi":
            measure(app, window)
            return

        def close_warning():
            dialog = app.activeModalWidget()
            if isinstance(dialog, QMessageBox):
                print("提示", dialog.text())
                dialog.accept()

        fill(window, *CASES[case])
        QTimer.singleShot(100, close_warning)
        window.show_info_button.click()
        print("点击后仍在运行", "已排盘" if window.lunar_output1.text() else "未排盘")


if __name__ == "__main__":
    main(sys.argv[1])
