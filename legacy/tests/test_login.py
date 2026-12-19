import os
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

from samples import LEGACY
from ui_helpers import QApplication
from PyQt6.QtWidgets import QDialog, QInputDialog, QLineEdit, QPushButton

import legacy_settings as settings
from login import LoginDialog


class LoginTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = QApplication.instance() or QApplication([])

    def setUp(self):
        (LEGACY / "build").mkdir(exist_ok=True)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(dir=LEGACY / "build")))
        self.pair = secrets.token_hex(6), secrets.token_urlsafe(19)
        self.code = secrets.token_hex(8)
        self.enterContext(patch.dict(os.environ, {
            "QMDJ_LEGACY_USER": "", "QMDJ_LEGACY_PASSWORD": "", "QMDJ_LEGACY_CODES": self.code,
        }))

    def dialog(self):
        store = settings.Settings(self.root / "program", self.root / "data", self.root / "cwd")
        return LoginDialog(store)

    @staticmethod
    def click(dialog, text):
        next(b for b in dialog.findChildren(QPushButton) if b.text() == text).click()

    @unittest.skipUnless(sys.platform == "win32", "需要 Windows DPAPI")
    def test_register_login_and_disable_autofill(self):
        first = self.dialog()
        replies = [(s, True) for s in (self.code, *self.pair)]
        with patch.object(QInputDialog, "getText", side_effect=replies):
            self.click(first, "注册")
        self.assertTrue(first.account == self.pair)
        self.assertFalse(self.code in first.register_codes)
        eye = first.password_input.findChildren(QPushButton)[-1]
        for mode in (QLineEdit.EchoMode.Normal, QLineEdit.EchoMode.Password):
            eye.click()
            self.assertEqual(first.password_input.echoMode(), mode)
        first.remember_password_checkbox.click()
        self.click(first, "登录")
        self.assertEqual(first.result(), QDialog.DialogCode.Accepted)

        again = self.dialog()
        self.assertTrue((again.username_input.text(), again.password_input.text()) == self.pair)
        again.password_input.clear()
        self.click(again, "登录")
        self.assertEqual(again.result(), QDialog.DialogCode.Rejected)
        self.assertIn("不正确", again.login_status_label.text())
        self.assertTrue(again.settings.read_pair(settings.SAVED) == self.pair)
        again.password_input.setText(self.pair[1])
        again.remember_password_checkbox.click()
        self.click(again, "登录")
        self.assertEqual(again.result(), QDialog.DialogCode.Accepted)

        last = self.dialog()
        self.assertFalse(last.remember_password_checkbox.isChecked())
        self.assertFalse(last.username_input.text() or last.password_input.text())

    def test_unwritable_registration_preserves_code_and_status(self):
        dialog = self.dialog()
        replies = [(s, True) for s in (self.code, *self.pair)]
        with (patch.object(QInputDialog, "getText", side_effect=replies),
              patch.object(settings, "_protect", side_effect=OSError),
              patch("login.message") as warning):
            self.click(dialog, "注册")
        self.assertIn("无法加密", warning.call_args.args[0])
        self.assertTrue(self.code in dialog.register_codes)
        self.assertIsNone(dialog.account)
        self.assertFalse((dialog.settings.folder / settings.ACCOUNT).exists())

    def test_failed_remember_warns_but_allows_valid_login(self):
        with patch.dict(os.environ, QMDJ_LEGACY_USER=self.pair[0], QMDJ_LEGACY_PASSWORD=self.pair[1]):
            dialog = self.dialog()
        dialog.update_credentials(*self.pair)
        dialog.remember_password_checkbox.click()
        with patch.object(settings, "_protect", side_effect=OSError), patch("login.message") as warning:
            self.click(dialog, "登录")
        self.assertIn("无法加密", warning.call_args.args[0])
        self.assertEqual(dialog.result(), QDialog.DialogCode.Accepted)
        self.assertFalse((dialog.settings.folder / settings.SAVED).exists())

    def test_unexpected_exception_is_reported_without_details(self):
        dialog = self.dialog()
        with (patch.object(QInputDialog, "getText", side_effect=RuntimeError(self.code)),
              patch("widgets.message") as warning):
            self.click(dialog, "注册")
        self.assertIn("操作未完成", warning.call_args.args[0])
        self.assertFalse(self.code in warning.call_args.args[0])
        self.click(dialog, "登录")
        self.assertIn("不正确", dialog.login_status_label.text())
