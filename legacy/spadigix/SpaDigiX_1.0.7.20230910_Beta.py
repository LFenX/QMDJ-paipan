import sys

from PyQt6.QtWidgets import QApplication, QDialog

from login import LoginDialog
from main_window import TimeInfoApp
from widgets import unexpected_error


def main():
    app = QApplication(sys.argv)
    sys.excepthook = unexpected_error
    if LoginDialog is not None:
        login = LoginDialog()
        if login.exec() != QDialog.DialogCode.Accepted:
            return 0
    window = TimeInfoApp()
    window.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
