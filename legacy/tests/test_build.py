import contextlib
import importlib.util
import io
import json
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

from samples import LEGACY
from builtin_auth import Access

sys.path.insert(0, str(LEGACY))
from prepare_build import prepare_access


class PackagingTests(unittest.TestCase):
    def setUp(self):
        (LEGACY / "build").mkdir(exist_ok=True)
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory(dir=LEGACY / "build")))
        self.local = self.work / "builtin.local.json"
        self.generated = self.work / "stage" / "_spadigix_builtin.py"
        self.user, self.password, self.code = (secrets.token_hex(12) for _ in range(3))

    def load_access(self):
        prepare_access(self.local, self.generated.parent)
        spec = importlib.util.spec_from_file_location("_spadigix_builtin", self.generated)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with (patch.object(sys, "frozen", True, create=True),
              patch.dict(sys.modules, _spadigix_builtin=module)):
            return Access()

    def test_missing_file_warns_and_disables_developer_access(self):
        with (patch.dict("os.environ", QMDJ_LEGACY_USER=self.user, QMDJ_LEGACY_PASSWORD=self.password,
                         QMDJ_LEGACY_CODES=self.code),
              contextlib.redirect_stdout(io.StringIO()) as log):
            access = self.load_access()
        self.assertIn("这个成品没有内置账号和注册码", log.getvalue())
        self.assertFalse(access.accepts((self.user, self.password)))
        self.assertIsNone(access.find_code(self.code))

    def test_only_salted_verifiers_are_generated(self):
        data = dict(username=self.user, password=self.password, codes=[self.code, self.code])
        self.local.write_text(json.dumps(data), "utf-8-sig")
        access = self.load_access()
        self.assertTrue(access.accepts((self.user, self.password)))
        self.assertFalse(access.accepts((self.user, self.password + " ")))
        self.assertFalse(access.accepts((self.password, self.user)))
        self.assertTrue(access.find_code(self.code) in access.codes)
        self.assertIsNone(access.find_code(self.code + " "))
        self.assertEqual(len(access.codes), 1)
        first = self.generated.read_bytes()
        self.assertTrue(all(s.encode() not in first for s in (self.user, self.password, self.code)))
        self.assertTrue(access.account[0] != next(iter(access.codes))[0])
        prepare_access(self.local, self.generated.parent)
        self.assertTrue(first != self.generated.read_bytes())

    def test_sample_and_invalid_files_stop_without_disclosing_content(self):
        for raw in ((LEGACY / "builtin.example.json").read_text("utf-8"), self.password, "{}", "null"):
            self.local.write_text(raw, "utf-8")
            with self.assertRaises(ValueError) as error:
                prepare_access(self.local, self.generated.parent)
            self.assertFalse(self.password in str(error.exception))
            self.assertFalse(self.generated.exists())
