from functools import lru_cache
from pathlib import Path

from PyQt6.QtCore import Qt
from PyQt6.QtGui import QFont, QIcon, QPixmap
from PyQt6.QtWidgets import QHBoxLayout, QMessageBox, QPushButton

import styles

TITLE = "奇门遁甲排盘"
CENTER = Qt.AlignmentFlag.AlignCenter
IMAGES = Path(__file__).resolve().parent / "资源图片"


def picture(name):
    return QPixmap(str(IMAGES / name))


def _variants(name):
    if (IMAGES / name).is_file():
        return [name]
    return [p.name for p in IMAGES.glob(name + "-*.png")]


@lru_cache(maxsize=None)
def icon(name):
    result = QIcon()
    for filename in _variants(name):
        image = Path(filename)
        pixmap = picture(filename)
        # 非正方形图标若没标缩放比，Qt 会挑大一档再缩小，边缘就变糊。
        if "-dpr" in image.stem:
            pixmap.setDevicePixelRatio(int(image.stem.split("-dpr")[-1]) / 100)
        result.addPixmap(pixmap)
    return result


def message(text, *, critical=False, image="JGT.png"):
    box = QMessageBox()
    box.setFont(QFont("KaiTi", 13))
    box.setWindowIcon(icon(image))
    box.setStyleSheet(styles.DIALOG)
    box.setIcon(QMessageBox.Icon.Critical if critical else QMessageBox.Icon.NoIcon)
    box.setWindowTitle("温馨提示")
    box.setText(text)
    box.setStandardButtons(QMessageBox.StandardButton.Ok)
    box.exec()


def unexpected_error(*_):
    # Qt 的槽函数异常默认会终止进程，异常文本还可能包含本机登录信息。
    text = "操作未完成，请检查输入或本机配置后重试。"
    try:
        message(text, critical=True)
    except Exception:
        QMessageBox.critical(None, "温馨提示", text)


def on_click(button, callback):
    def run():
        try:
            callback()
        except Exception:
            unexpected_error()

    button.clicked.connect(run)


def icon_button(name, size=None):
    button = QPushButton()
    button.setIcon(icon(name))
    button.setStyleSheet(styles.BORDERLESS)
    if size:
        button.setFixedSize(size, size)
        button.setIconSize(button.size())
    return button


def decorate_field(edit, name, size=None):
    button = icon_button(name, size)
    button.setStyleSheet(f"padding-left: {1 if size else 0}px;" + styles.BORDERLESS)
    row = QHBoxLayout(edit)
    row.addWidget(button)
    row.addStretch()
    row.setContentsMargins(0, 0, 0, 0)
    return button
