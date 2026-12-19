import os

from PyQt6.QtCore import Qt
from PyQt6.QtGui import QBrush, QFont, QPalette, QPixmap
from PyQt6.QtWidgets import (
    QApplication, QCheckBox, QDialog, QHBoxLayout, QInputDialog, QLabel, QLineEdit, QMessageBox,
    QPushButton, QSizePolicy, QSpacerItem, QVBoxLayout,
)

import styles
from legacy_settings import ACCOUNT, SAVED, Settings, SettingsError
from widgets import CENTER, IMAGES, TITLE, decorate_field, icon, icon_button, message, on_click


def label(text, style, size=0, bold=False):
    widget = QLabel(text)
    widget.setAlignment(CENTER)
    if size:
        font = QFont("KaiTi", size)
        font.setBold(bold)
        widget.setFont(font)
    widget.setStyleSheet(style)
    return widget


def field(layout, placeholder, image):
    edit = QLineEdit()
    edit.setFixedWidth(165)
    edit.setStyleSheet(styles.LOGIN_FIELD)
    edit.setPlaceholderText(placeholder)
    decorate_field(edit, image)
    row = QHBoxLayout()
    row.addWidget(edit)
    layout.addLayout(row)
    return edit


def action_row(layout, text, callback):
    button = QPushButton(text)
    button.setFixedWidth(165)
    button.setStyleSheet(styles.LOGIN_BUTTON)
    on_click(button, callback)
    row = QHBoxLayout()
    row.addStretch(1)
    row.addWidget(button)
    row.addStretch(1)
    layout.addLayout(row)


class LoginDialog(QDialog):
    def __init__(self, settings=None):
        super().__init__()
        self._build_form()
        self.register_codes = set(filter(None, os.environ.get("QMDJ_LEGACY_CODES", "").split(",")))
        self.original = (os.environ.get("QMDJ_LEGACY_USER") or None, os.environ.get("QMDJ_LEGACY_PASSWORD") or None)
        self.settings = settings if settings is not None else Settings.current()
        self.account = self.settings.read_pair(ACCOUNT)
        # 即使暂时不自动填充，旧文件里的明文仍要迁移。
        saved = self.settings.read_pair(SAVED)
        remember = self.settings.read_remember()
        self.remember_password_checkbox.setChecked(remember)
        if remember and saved:
            self.update_credentials(*saved)
        if self.settings.warnings:
            self.login_status_label.setText("配置读取或迁移未完成")
            self.login_status_label.setToolTip("\n".join(dict.fromkeys(self.settings.warnings)))

    def _build_form(self):
        # 原版在设定最终窗口尺寸之前缩放背景，沿用该顺序以保持图案位置。
        background = QPixmap(str(IMAGES / "BJJ.png")).scaled(self.size())
        palette = QPalette()
        palette.setBrush(QPalette.ColorRole.Window, QBrush(background))
        self.setPalette(palette)
        self.setWindowTitle(TITLE + "登录")
        self.setWindowIcon(icon("TTB.jpg"))
        self.setGeometry(400, 100, 740, 480)
        self.setFixedSize(740, 480)
        self.setStyleSheet(styles.LOGIN_FORM)
        layout = QHBoxLayout(self)
        layout.addItem(QSpacerItem(520, 50, QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed))
        form = QVBoxLayout()
        form.setAlignment(CENTER)
        form.addWidget(label("奇门遁甲", styles.TITLE, 16))
        form.addWidget(label("阴阳九局预测排盘", styles.TITLE, 15))
        form.addSpacing(20)
        form.addWidget(label("排盘帐号登录", styles.WHITE, 13, True))
        self.username_input = field(form, "用户名", "YHM.png")
        self.password_input = field(form, "密码", "MIM.jpg")
        self.password_input.setEchoMode(QLineEdit.EchoMode.Password)
        eye = icon_button("YJ.png")
        self.password_input.layout().addWidget(eye)
        on_click(eye, self.toggle_password)
        form.addLayout(self._remember_row())
        action_row(form, "登录", self.login)
        form.addWidget(label("没有帐户请申请注册↓", styles.RED))
        action_row(form, "注册", self.register)
        self.login_status_label = label("", styles.RED)
        form.addWidget(self.login_status_label)
        form.addSpacing(10)
        layout.addLayout(form)

    def _remember_row(self):
        self.remember_password_checkbox = QCheckBox("记住密码", self)
        self.remember_password_checkbox.setStyleSheet(styles.WHITE)
        forgot = QPushButton("忘记密码？")
        forgot.setStyleSheet(styles.FORGOT)
        on_click(forgot, lambda: message("<font color=red>请用注册码重新注册一个帐号</font> 。", image="TTB.jpg"))
        font = QFont()
        font.setPointSize(7)
        row = QHBoxLayout()
        for widget, stretch in ((self.remember_password_checkbox, 5), (forgot, 9)):
            widget.setFont(font)
            row.addStretch(stretch)
            row.addWidget(widget)
        row.addStretch(1)
        return row

    def toggle_password(self):
        mode = QLineEdit.EchoMode
        self.password_input.setEchoMode(mode.Password if self.password_input.echoMode() == mode.Normal else mode.Normal)

    def login(self):
        pair = self.username_input.text(), self.password_input.text()
        if pair not in (self.original, self.account):
            self.login_status_label.setText("用户名或密码不正确")
            return
        remember = self.remember_password_checkbox.isChecked()
        try:
            if remember:
                self.settings.save_pair(SAVED, pair)
            self.settings.save_remember(remember)
        except SettingsError as error:
            message(str(error), critical=True)
        self.login_status_label.setText("登录成功")
        self.accept()

    def register(self):
        code, ok = QInputDialog.getText(self, "注册", "请输入注册代码:")
        if not ok or code not in self.register_codes:
            self.login_status_label.setText("未输入注册代码或注册代码错误")
            return
        username, ok1 = QInputDialog.getText(self, "注册", "请输入新用户名:")
        password, ok2 = QInputDialog.getText(self, "注册", "请输入新密码:")
        if not (ok1 and ok2 and username and password):
            self.login_status_label.setText("新用户名和密码不能为空")
            return
        try:
            self.settings.save_pair(ACCOUNT, (username, password))
        except SettingsError as error:
            message(str(error), critical=True)
            return
        self.account = username, password
        self.update_credentials(username, password)
        self.register_codes.remove(code)
        self.login_status_label.setText("注册成功")

    def update_credentials(self, username, password):
        self.username_input.setText(username)
        self.password_input.setText(password)

    def closeEvent(self, event):
        buttons = QMessageBox.StandardButton
        reply = QMessageBox.question(self, "用户提出退出请求", "确认退出应用程序吗？",
                                     buttons.Yes | buttons.No, buttons.No)
        if reply == buttons.Yes:
            event.accept()
            QApplication.instance().quit()
        else:
            event.ignore()
