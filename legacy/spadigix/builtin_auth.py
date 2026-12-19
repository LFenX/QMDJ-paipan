"""开发时使用环境变量，成品只使用构建时写入的校验值。"""
import hashlib
import hmac
import json
import os
import sys


def derive(values, salt):
    data = json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.pbkdf2_hmac("sha256", data, salt, 600_000)


def matches(values, record):
    if not record:
        return False
    salt, expected = record
    return hmac.compare_digest(derive(values, salt), expected)


class Access:
    def __init__(self):
        self.frozen = getattr(sys, "frozen", False)
        if self.frozen:
            # 此模块由打包脚本生成，源码运行时不能回退到本机打包文件。
            from _spadigix_builtin import ACCOUNT, CODES

            self.account = ACCOUNT
            self.codes = set(CODES)
        else:
            self.account = (os.environ.get("QMDJ_LEGACY_USER") or None,
                            os.environ.get("QMDJ_LEGACY_PASSWORD") or None)
            self.codes = set(filter(None, os.environ.get("QMDJ_LEGACY_CODES", "").split(",")))

    def accepts(self, pair):
        return matches(pair, self.account) if self.frozen else pair == self.account

    def find_code(self, code):
        if not self.frozen:
            return code if code in self.codes else None
        return next((record for record in self.codes if matches((code,), record)), None)
