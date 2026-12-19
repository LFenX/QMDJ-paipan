"""将本机打包选项转换为仅含加盐校验值的模块。"""
import json
from pathlib import Path
import secrets
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "spadigix"))

from builtin_auth import derive


def record(*values):
    salt = secrets.token_bytes(16)
    return salt, derive(values, salt)


def prepare_access(local, dest):
    if not local.exists():
        print("警告：这个成品没有内置账号和注册码", flush=True)
        account, codes = None, []
    else:
        try:
            fields = json.loads(local.read_text("utf-8-sig"))
            user, password, raw = fields["username"], fields["password"], fields["codes"]
            if not isinstance(raw, list) or not raw:
                raise ValueError
            for value in (user, password, *raw):
                if not isinstance(value, str) or not value.strip() or value.startswith("<本机填写"):
                    raise ValueError
            account = record(user, password)
            codes = [record(code) for code in dict.fromkeys(raw)]
        except (KeyError, TypeError, ValueError, OSError):
            # JSON 解码异常可能含有私密原文，不能打印底层错误。
            raise ValueError("本机内置登录文件无效，请按样例填写全部字段。") from None
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "_spadigix_builtin.py").write_text(f"ACCOUNT = {account!r}\nCODES = {codes!r}\n", "ascii")
