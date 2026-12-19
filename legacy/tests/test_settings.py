import configparser
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

from samples import LEGACY
import legacy_settings as settings


def new_pair():
    return ("临时" + secrets.token_hex(6), "%" + secrets.token_urlsafe(18))


class SettingsTests(unittest.TestCase):
    def setUp(self):
        (LEGACY / "build").mkdir(exist_ok=True)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(dir=LEGACY / "build")))
        self.program, self.appdata, self.working = (self.root / p for p in ("program", "appdata", "cwd"))
        self.store = self.open_store()

    def open_store(self):
        return settings.Settings(self.program, self.appdata, self.working)

    def write_old(self, folder, name, pair):
        folder.mkdir(parents=True, exist_ok=True)
        config = configparser.ConfigParser(interpolation=None)
        config["Credentials"] = dict(zip(settings.FIELDS[name], pair))
        config["Other"] = {"keep": "1"}
        path = folder / name
        with path.open("w", encoding="gb18030") as f:
            config.write(f)
        return path

    def check_protected(self, path, pair):
        contents = path.read_bytes()
        self.assertTrue(all(s.encode("utf-8") not in contents for s in pair))
        for key in settings.FIELDS[path.name]:
            self.assertFalse(settings._read(path).has_option("Credentials", key))
        self.assertTrue(settings._unprotect(settings._read(path)["Credentials"]["dpapi"]) == pair)

    @unittest.skipUnless(sys.platform == "win32", "需要 Windows DPAPI")
    def test_migrate_both_files_and_preserve_other_settings(self):
        for name in (settings.ACCOUNT, settings.SAVED):
            pair = new_pair()
            old = self.write_old(self.store.folder, name, pair)
            self.assertTrue(self.store.read_pair(name) == pair)
            self.assertFalse(self.store.warnings)
            self.check_protected(old, pair)
            self.assertEqual(settings._read(old)["Other"]["keep"], "1")
            self.assertTrue(self.open_store().read_pair(name) == pair)

    @unittest.skipUnless(sys.platform == "win32", "需要 Windows DPAPI")
    def test_old_working_directory_migrates_once(self):
        for name, folder in ((settings.ACCOUNT, self.working / "配置"), (settings.SAVED, self.working)):
            pair = new_pair()
            old = self.write_old(folder, name, pair)
            self.assertTrue(self.store.read_pair(name) == pair)
            self.check_protected(old, pair)
            self.check_protected(self.store.folder / name, pair)
            other = settings.Settings(self.program, self.appdata, self.root / "other")
            self.assertTrue(other.read_pair(name) == pair)
        self.assertFalse(self.store.warnings)

    @unittest.skipUnless(sys.platform == "win32", "需要 Windows DPAPI")
    def test_failed_write_readback_or_replace_preserves_old_file(self):
        pair = new_pair()
        old = self.write_old(self.store.folder, settings.ACCOUNT, pair)
        original = old.read_bytes()
        for failure in (
            patch.object(settings, "_protect", side_effect=OSError),
            patch.object(settings, "_unprotect", return_value=new_pair()),
            patch.object(settings.os, "fsync", side_effect=OSError),
            patch.object(settings.os, "replace", side_effect=PermissionError),
        ):
            with failure:
                store = self.open_store()
                self.assertTrue(store.read_pair(settings.ACCOUNT) == pair)
                self.assertTrue(store.warnings)
                self.assertTrue(old.read_bytes() == original)
                self.assertEqual(list(self.store.folder.iterdir()), [old])

    @unittest.skipUnless(sys.platform == "win32", "需要 Windows DPAPI")
    def test_cross_directory_verifies_final_target_before_replacing_source(self):
        pair = new_pair()
        old = self.write_old(self.working / "配置", settings.SAVED, pair)
        original = old.read_bytes()
        with patch.object(settings, "_unprotect", side_effect=[pair, ValueError()]):
            self.assertTrue(self.store.read_pair(settings.SAVED) == pair)
        self.assertTrue(self.store.warnings)
        self.assertTrue(old.read_bytes() == original)
        self.check_protected(self.store.folder / settings.SAVED, pair)

    def test_unreadable_data_is_not_overwritten(self):
        path = self.store.folder / settings.SAVED
        path.write_bytes(b"[Credentials]\ndpapi=!\n")
        self.assertIsNone(self.store.read_pair(settings.SAVED))
        self.assertTrue(self.store.warnings)
        with self.assertRaises(settings.SettingsError):
            self.store.save_pair(settings.SAVED, new_pair())
        self.assertTrue(path.read_bytes() == b"[Credentials]\ndpapi=!\n")

    def test_remember_preserves_unrelated_or_unreadable_data(self):
        path = self.store.folder / settings.REMEMBER
        path.write_bytes(b"[RememberPassword]\nstatus=0\n[Other]\nkeep=1\n")
        self.store.save_remember(True)
        self.assertTrue(self.store.read_remember())
        self.assertEqual(settings._read(path)["Other"]["keep"], "1")
        path.write_bytes(b"[")
        self.assertFalse(self.store.read_remember())
        with self.assertRaises(settings.SettingsError):
            self.store.save_remember(True)
        self.assertTrue(path.read_bytes() == b"[")

    def test_fallback_and_remember_status(self):
        with patch.object(settings, "_writable", return_value=False):
            store = self.open_store()
            self.assertEqual(store.folder, self.appdata / "SpaDigiX" / "配置")
            store.save_remember(True)
            self.assertTrue(self.open_store().read_remember())
            store.save_remember(False)
            self.assertFalse(self.open_store().read_remember())
        self.assertFalse(self.working.exists())
