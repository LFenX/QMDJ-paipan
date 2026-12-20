import json
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from samples import LEGACY

sys.path.insert(0, str(LEGACY))
import bundle
from standalone import generate


class PublicDownloadTests(unittest.TestCase):
    def setUp(self):
        (LEGACY / "build").mkdir(exist_ok=True)
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory(dir=LEGACY / "build")))
        self.local = self.work / "builtin.local.json"

    def test_single_source_modes(self):
        marker = secrets.token_hex(12)
        with patch.dict("os.environ", QMDJ_LEGACY_USER=marker, QMDJ_LEGACY_PASSWORD=marker,
                        QMDJ_LEGACY_CODES=marker):
            for no_login in (True, False):
                source = generate(self.work, no_login)
                self.assertTrue(marker not in source)
                for module in ("_spadigix_builtin", "import qmdj_paipan", "from qmdj_paipan", "sys.path"):
                    self.assertTrue(module not in source, module)
                for name in ("class LoginDialog", "class Settings", "config.ini", "win32crypt", "QMDJ_LEGACY_"):
                    self.assertEqual(name in source, not no_login, name)
                self.assertLess(source.index("class TimeInfoApp"), source.index("_IMAGES = {"))

    def test_no_plaintext_or_local_module(self):
        user, password, code, env = [secrets.token_hex(10) for _ in range(4)]
        self.local.write_text(json.dumps(dict(username=user, password=password, codes=[code])), "utf-8-sig")
        with patch.dict("os.environ", QMDJ_LEGACY_CODES=env):
            needles = bundle.forbidden(self.local)
        for value in (user, password, code, env):
            for encoding in ("utf-8", "utf-16le"):
                with self.assertRaises(ValueError) as error:
                    bundle.check_data(value.encode(encoding), needles)
                self.assertTrue(value not in str(error.exception))
        for name in ("配置/内容", "config.ini", "_spadigix_builtin", "builtin.local.json"):
            with self.assertRaises(ValueError):
                bundle.check_name(name)
        self.local.write_text(password, "utf-8")
        with self.assertRaises(ValueError) as error:
            bundle.forbidden(self.local)
        self.assertTrue(password not in str(error.exception))

    def test_unsafe_output_cannot_replace_a_good_download(self):
        for name in bundle.FILES:
            (self.work / name).write_bytes(b"test")
        dest = self.work / "last-good.zip"
        dest.write_bytes(b"previous")
        with self.assertRaises(ValueError):
            bundle.package(self.work, dest, {b"test"})
        self.assertEqual(dest.read_bytes(), b"previous")
        with patch.object(bundle, "check_exe", side_effect=ValueError):
            with self.assertRaises(ValueError):
                bundle.package(self.work, dest, set())
        self.assertEqual(dest.read_bytes(), b"previous")
        with patch.object(bundle, "check_exe"):
            bundle.package(self.work, dest, set())
        with ZipFile(dest) as z:
            self.assertEqual(z.namelist(), [bundle.FOLDER + name for name in bundle.FILES])

    def test_user_guide(self):
        for no_login in (True, False):
            guide = bundle.instructions(no_login)
            self.assertTrue(guide.startswith(b"\xef\xbb\xbf"))
            text = guide.decode("utf-8-sig")
            self.assertIn("更多信息 → 仍要运行", text)
            self.assertEqual("不需要登录" in text, no_login)
            self.assertIn("is_leap_month=True", text)
