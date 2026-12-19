"""分别测首次迁移、日常读取和空白配置。各样本在新的 Python 进程和临时目录中运行。"""
import json
from pathlib import Path
import secrets
from statistics import median
import subprocess
import sys
import tempfile
from time import perf_counter

HERE = Path(__file__).resolve().parent
MODES = ("empty", "migrate", "encrypted")


def read(folder):
    sys.path.insert(0, str(HERE / "spadigix"))
    from legacy_settings import ACCOUNT, SAVED, Settings

    start = perf_counter()
    store = Settings(folder, folder / "data", folder)
    account = store.read_pair(ACCOUNT)
    saved = store.read_pair(SAVED)
    remember = store.read_remember()
    elapsed = (perf_counter() - start) * 1000
    if store.warnings or account != saved or remember != bool(account):
        raise RuntimeError("配置校验失败")
    return elapsed


def measure(mode):
    with tempfile.TemporaryDirectory(dir=HERE / "build", prefix="settings-") as tmp:
        root = Path(tmp)
        if mode != "empty":
            folder = root / "配置"
            folder.mkdir()
            a, b = secrets.token_hex(6), secrets.token_hex(8)
            for file, prefix in (("config.ini", "current_"), ("credentials.ini", "")):
                text = f"[Credentials]\n{prefix}username={a}\n{prefix}password={b}\n"
                (folder / file).write_text(text, "ascii")
            (folder / "remember_password.ini").write_text("[RememberPassword]\nstatus=1\n", "ascii")
        if mode == "encrypted":
            read(root)
        return float(subprocess.check_output([sys.executable, __file__, "--child"], cwd=tmp))


if __name__ == "__main__":
    if sys.argv[1:] == ["--child"]:
        folder = Path.cwd()
        if folder.parent != HERE / "build" or not folder.name.startswith("settings-"):
            raise RuntimeError("只在临时测试目录内运行")
        print(read(folder))
    else:
        (HERE / "build").mkdir(exist_ok=True)
        samples = {m: [] for m in MODES}
        for i in range(5):
            for mode in MODES if i % 2 == 0 else reversed(MODES):
                samples[mode].append(measure(mode))
        print(json.dumps({m: round(median(times), 3) for m, times in samples.items()}))
