"""原生 Windows 插件下检查滚动范围、文字尺寸及可见控件的边界。"""
from itertools import combinations

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox, QFrame, QLabel, QLineEdit, QPushButton, QStyle, QStyleOptionComboBox, QStyleOptionFrame,
    QTextBrowser,
)

from capture_ui import SCENES
from ui_helpers import fill


def check_content(content):
    groups = {}
    for field in content.findChildren((QComboBox, QLineEdit, QLabel, QPushButton, QTextBrowser)):
        if not field.isVisible():
            continue
        groups.setdefault(field.parentWidget(), []).append(field)
        if isinstance(field, QTextBrowser):
            if field.horizontalScrollBar().maximum() or field.verticalScrollBar().maximum():
                raise AssertionError("盘内双行文字超出范围")
            continue
        if isinstance(field, QComboBox):
            option = QStyleOptionComboBox()
            field.initStyleOption(option)
            rect = field.style().subControlRect(QStyle.ComplexControl.CC_ComboBox, option,
                                                QStyle.SubControl.SC_ComboBoxEditField, field)
            text = max((field.itemText(i) for i in range(field.count())), key=field.fontMetrics().horizontalAdvance)
        elif isinstance(field, QLineEdit):
            option = QStyleOptionFrame()
            field.initStyleOption(option)
            rect = field.style().subElementRect(QStyle.SubElement.SE_LineEditContents, option, field)
            rect.adjust(2, 0, -2, 0)
            text = field.text()
        else:
            text = field.text()
            rect = field.contentsRect()
        if not text:
            continue
        required = field.fontMetrics().size(Qt.TextFlag.TextExpandTabs, text)
        if rect.width() < required.width() or rect.height() < required.height():
            raise AssertionError((text, rect.size(), required))
    for group in groups.values():
        for a, b in combinations(group, 2):
            if a.geometry().intersects(b.geometry()):
                raise AssertionError(("同级控件重叠", a.geometry(), b.geometry()))


def check_layout(app, window, target):
    target.mkdir(parents=True, exist_ok=True)
    window.show()
    window.time_label.setText("当前时间: 2025-08-01 20:00:00")
    app.processEvents()
    scale = round(window.devicePixelRatioF() * 100)
    normal = window.size()
    scroll = window.centralWidget()
    content = scroll.widget()
    for mode, scene, values in SCENES:
        fill(window, mode, values)
        window.show_info_button.click()
        window.show_info_button.setFocus()
        if not window.lunar_output1.text():
            raise AssertionError("没有排盘结果")
        for size in (window.minimumSize(), (window.minimumSize() + normal) / 2, normal, None):
            if size is None:
                window.showMaximized()
            else:
                window.showNormal()
                window.resize(size)
            app.processEvents()
            check_content(content)
            viewport = scroll.viewport().size()
            if (viewport.width() + scroll.horizontalScrollBar().maximum() < content.width() or
                    viewport.height() + scroll.verticalScrollBar().maximum() < content.height()):
                raise AssertionError("滚动范围无法到达全部内容")
            frames = content.findChildren(QFrame, "customFrame")
            first_row = sorted(frames, key=lambda field: field.y())[:3]
            if any(field.geometry().bottom() >= viewport.height() for field in first_row):
                raise AssertionError("主窗高度不足以容纳首排宫位")
            if (window.screen().availableGeometry().width() >= normal.width() and
                    viewport.width() <= window.lunar_output1.geometry().right()):
                raise AssertionError(("盘头超出窗口右边界", viewport, window.size(), window.lunar_output1.geometry()))
            if size == normal or (size == window.minimumSize() and scene == "eleven"):
                suffix = "-min" if size != normal else ""
                if not window.grab().save(str(target / f"{scale}-{scene}{suffix}.png")):
                    raise OSError("截图写入失败")
        print(f"{scale}% {scene} 最小、中间、初始、最大四种窗口检查通过")
