from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtGui import QColor, QFont, QPalette
from PyQt6.QtWidgets import (
    QDialog, QGraphicsDropShadowEffect, QHBoxLayout, QLabel, QLineEdit, QMainWindow, QPushButton,
    QScrollArea, QStackedWidget, QVBoxLayout, QWidget,
)

from board import Board
from login import LoginDialog
import styles
from widgets import CENTER, TITLE, decorate_field, icon, icon_button, message, on_click


def _font():
    font = QFont("SimSun", 10)
    font.setBold(True)
    return font


def _button(label, width, action, style=None, offset=5):
    button = QPushButton(label)
    button.setFixedWidth(width)
    button.setStyleSheet(style or styles.toolbar())
    button.setFont(_font())
    shadow = QGraphicsDropShadowEffect(button)
    shadow.setBlurRadius(10)
    shadow.setOffset(offset, offset)
    button.setGraphicsEffect(shadow)
    on_click(button, action)
    return button


class TimeInfoApp(QMainWindow):
    def __init__(self):
        super().__init__()
        # 登录页不需要历法模块，等到创建主窗时再引入。
        from input_panel import InputPages

        self.setWindowTitle(TITLE)
        self.setWindowIcon(icon("TTB.jpg"))
        self.setGeometry(310, 30, 838, 800)
        # 窗口太小时滚动条会占满视口。保留工具栏、输入区和第一排宫位的空间。
        available = self.screen().availableGeometry()
        self.setMinimumSize(min(self.width(), available.width()), min(self.height() // 2, available.height()))
        palette = QPalette()
        palette.setColor(QPalette.ColorRole.Window, QColor("white"))
        self.setPalette(palette)
        content = QWidget()
        layout = QVBoxLayout(content)
        layout.setContentsMargins(0, 0, 0, 0)
        self.stacked_widget = InputPages()
        layout.addLayout(self._toolbar())
        layout.addWidget(self.stacked_widget)
        layout.addLayout(self._header())
        self.board = Board()
        self.output_boxes = self.board.boxes
        layout.addLayout(self.board)
        self.info_label = QLabel()
        layout.addWidget(self.info_label)
        scroll = QScrollArea()
        scroll.setWidget(content)
        # 保留原来的自然尺寸。垂直滚动条出现时让时钟先让出空白，避免右侧按钮被遮住。
        content.setMaximumSize(content.size())
        self.time_label.setMinimumWidth(250)
        self.time_buttons.setFixedWidth(self.time_buttons.widget(0).minimumWidth())
        self.stacked_widget.setMinimumWidth(self.lunar_output1.width())
        scroll.setWidgetResizable(True)
        self.setCentralWidget(scroll)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.update_time)
        self.timer.start(1000)
        self.update_time()

    def _toolbar(self):
        row = QHBoxLayout()
        row.setAlignment(Qt.AlignmentFlag.AlignLeft)
        self.time_label = QLineEdit()
        self.time_label.setReadOnly(True)
        self.time_label.setFixedWidth(290)
        self.time_label.setAlignment(CENTER)
        self.time_label.setFont(_font())
        row.addWidget(self.time_label)
        self.time_buttons = QStackedWidget()
        for name in "阳阴农":
            self.time_buttons.addWidget(_button("获取当前时间." + name, 120, self.fill_now, offset=0))
        row.addWidget(self.time_buttons)
        row.addWidget(_button("切换输入历法", 110, self.toggle_layouts))
        self.show_info_button = _button("一键排盘", 80, self.show_info,
                                        styles.toolbar("rgb(173,216,230)", "red", "rgb(200,160,120)"))
        self.clear_button = _button("清空盘面", 80, self.clear_all_outputs,
                                    styles.toolbar("rgb(255,255,230)", hover="gray"))
        row.addWidget(self.show_info_button)
        row.addWidget(self.clear_button)
        if LoginDialog is None:
            row.addWidget(_button("退出程序", 80, self.close))
        else:
            row.addWidget(_button("退出登录", 80, self.logout))
        home = icon_button("YHTB.jpg", 33)
        home.setStyleSheet("")
        on_click(home, lambda: self._show_warning("个人主页功能还未开发，敬请期待!"))
        row.addWidget(home)
        return row

    def _header(self):
        row = QHBoxLayout()
        self.lunar_output1 = QLineEdit()
        self.lunar_output1.setFixedSize(800, 30)
        self.lunar_output1.setStyleSheet(styles.HEADER)
        self.lunar_output1.setAlignment(CENTER)
        self.lunar_output1.setReadOnly(True)
        help_button = decorate_field(self.lunar_output1, "TGDI.png", 25)
        on_click(help_button, lambda: message("该框输出阴历干支：天干地支年月日时辰，节气，阴阳遁以及元日等信息。",
                                              image="TTB.jpg"))
        row.addWidget(self.lunar_output1)
        return row

    def update_time(self):
        self.time_label.setText("当前时间: " + self.stacked_widget.now().strftime("%Y-%m-%d %H:%M:%S"))

    def toggle_layouts(self):
        index = (self.stacked_widget.currentIndex() + 1) % self.stacked_widget.count()
        self.stacked_widget.setCurrentIndex(index)
        self.time_buttons.setCurrentIndex(index)
        self.clear_all_outputs()

    def logout(self):
        login = LoginDialog()
        self.hide()
        if login.exec() == QDialog.DialogCode.Accepted:
            self.show()
        else:
            self.close()

    def _show_warning(self, text):
        message(text, critical=True)

    def fill_now(self):
        try:
            self.stacked_widget.fill_now()
        except ValueError as error:
            self._show_warning(str(error))

    def show_info(self):
        try:
            result = self.stacked_widget.chart()
        except ValueError as error:
            self._show_warning(str(error))
            return
        self.lunar_output1.setText(result.header_text)
        self.info_label.setText(result.info_text)
        self.board.render(result.output_boxes)

    def clear_all_outputs(self):
        self.stacked_widget.clear()
        self.lunar_output1.clear()
        self.board.clear()
