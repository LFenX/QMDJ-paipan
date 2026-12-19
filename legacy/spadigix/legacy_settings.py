"""登录状态只写入固定目录。旧文件先验证加密副本，再替换明文。"""
import base64
import configparser
import json
import os
from pathlib import Path
import sys
import tempfile


ACCOUNT = "config.ini"
SAVED = "credentials.ini"
REMEMBER = "remember_password.ini"
FIELDS = {ACCOUNT: ("current_username", "current_password"), SAVED: ("username", "password")}


class SettingsError(Exception):
    """提示不能包含路径、配置原文或底层异常中的敏感信息。"""


def _protect(pair):
    import win32crypt
    from win32cryptcon import CRYPTPROTECT_UI_FORBIDDEN

    data = json.dumps(pair, ensure_ascii=False).encode("utf-8")
    blob = win32crypt.CryptProtectData(data, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN)
    return base64.b64encode(blob).decode("ascii")


def _unprotect(value):
    import win32crypt
    from win32cryptcon import CRYPTPROTECT_UI_FORBIDDEN

    blob = base64.b64decode(value, validate=True)
    _, data = win32crypt.CryptUnprotectData(blob, None, None, None, CRYPTPROTECT_UI_FORBIDDEN)
    pair = json.loads(data.decode("utf-8"))
    if not isinstance(pair, list) or len(pair) != 2 or not all(isinstance(v, str) for v in pair):
        raise ValueError
    return tuple(pair)


def _read(path):
    config = configparser.ConfigParser(interpolation=None)
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        # 中文 Windows 上旧版按系统代码页写入。
        text = raw.decode("gb18030")
    config.read_string(text)
    return config


def _write(path, config, verify):
    path.parent.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8")
    temp = Path(f.name)
    try:
        with f:
            config.write(f)
            f.flush()
            os.fsync(f.fileno())
        # 必须从磁盘上的待替换文件解密读回。出错时原文件仍然可用。
        if not verify(_read(temp)):
            raise ValueError
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def _writable(folder):
    try:
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=folder):
            return True
    except OSError:
        return False


class Settings:
    def __init__(self, program, appdata, working):
        local, roaming = program / "配置", appdata / "SpaDigiX" / "配置"
        self.folder = local if _writable(local) else roaming
        # 原版单文件还会在工作目录下直接写 ini，优先使用已固定的配置。
        self.folders = tuple(dict.fromkeys((self.folder, local, roaming, working / "配置", program, working)))
        self.warnings = []
        self.unreadable = set()

    @classmethod
    def current(cls):
        program = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent
        appdata = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
        return cls(program, appdata, Path.cwd())

    def _find(self, name):
        for folder in self.folders:
            path = folder / name
            if not path.is_file():
                continue
            cfg = _read(path)
            if name == REMEMBER:
                matches = cfg.has_option("RememberPassword", "status")
            else:
                matches = cfg.has_option("Credentials", "dpapi") or all(
                    cfg.has_option("Credentials", key) for key in FIELDS[name])
            if matches:
                return path, cfg
            if folder == self.folder:
                raise ValueError
        return None, None

    def read_pair(self, name):
        try:
            source, config = self._find(name)
            if source is None:
                return None
            section = config["Credentials"]
            if "dpapi" in section:
                pair = _unprotect(section["dpapi"])
            else:
                pair = tuple(section[key] for key in FIELDS[name])
        except Exception:
            self.unreadable.add(name)
            self.warnings.append("无法读取已保存的登录信息，请检查本机配置。")
            return None
        target = self.folder / name
        plain = any(k in section for k in FIELDS[name])
        if source != target or plain:
            try:
                self._store_pair(target, config, pair)
                if source != target and plain:
                    if _unprotect(_read(target)["Credentials"]["dpapi"]) != pair:
                        raise ValueError
                    self._store_pair(source, config, pair)
            except Exception:
                self.warnings.append("登录信息迁移未完成，原文件已保留，请检查写入权限。")
        return pair

    @staticmethod
    def _store_pair(path, config, pair):
        # 保留同一文件内无关的设置；不得把旧明文字段带入临时文件。
        if not config.has_section("Credentials"):
            config.add_section("Credentials")
        for key in FIELDS[path.name]:
            config.remove_option("Credentials", key)
        config["Credentials"]["dpapi"] = _protect(pair)
        _write(path, config, lambda saved: _unprotect(saved["Credentials"]["dpapi"]) == pair)

    def save_pair(self, name, pair):
        if name in self.unreadable:
            raise SettingsError("原有登录信息无法读取，未覆盖原文件。")
        path = self.folder / name
        try:
            config = _read(path) if path.exists() else configparser.ConfigParser(interpolation=None)
            self._store_pair(path, config, pair)
        except Exception:
            raise SettingsError("无法加密保存登录信息，请检查配置目录和系统权限。") from None

    def read_remember(self):
        try:
            path, config = self._find(REMEMBER)
            if path is None:
                return False
            remember = config["RememberPassword"]["status"] == "1"
        except Exception:
            self.unreadable.add(REMEMBER)
            self.warnings.append("无法读取记住密码选项。")
            return False
        if path.parent != self.folder:
            try:
                self.save_remember(remember)
            except SettingsError as error:
                self.warnings.append(str(error))
        return remember

    def save_remember(self, remember):
        if REMEMBER in self.unreadable:
            raise SettingsError("原有记住密码选项无法读取，未覆盖原文件。")
        path = self.folder / REMEMBER
        status = "1" if remember else "0"
        try:
            config = _read(path) if path.exists() else configparser.ConfigParser(interpolation=None)
            if not config.has_section("RememberPassword"):
                config.add_section("RememberPassword")
            config["RememberPassword"]["status"] = status
            _write(path, config, lambda saved: saved["RememberPassword"]["status"] == status)
        except Exception:
            raise SettingsError("无法保存记住密码选项，请检查配置目录的写入权限。") from None
