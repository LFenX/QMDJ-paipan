"""交替测各版本从入口文件导入到登录窗类可用的耗时，不创建窗口。"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
PROBE = """
import importlib.util, sys, time
t = time.perf_counter()
spec = importlib.util.spec_from_file_location("ui", sys.argv[1])
ui = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui)
assert ui.LoginDialog
print((time.perf_counter() - t) * 1000)
"""


def measure(source):
    with tempfile.TemporaryDirectory(dir=HERE / "build") as tmp:
        for file in source.glob("*.py"):
            shutil.copyfile(file, Path(tmp) / file.name)
        entry = next(Path(tmp).glob("SpaDigiX*.py"))
        result = subprocess.run(
            [sys.executable, "-X", "importtime", "-c", PROBE, entry.name],
            cwd=tmp, env=dict(os.environ, PYTHONPATH=str(HERE.parent / "python")),
            capture_output=True, check=True,
        )
        times = {"entry": float(result.stdout)}
        for line in result.stderr.decode("ascii", "replace").splitlines():
            if line.startswith("import time:") and line.count("|") == 2:
                _, cumulative, module = line.split("|")
                if cumulative.strip().isdigit():
                    times[module.strip()] = int(cumulative) / 1000
        return {key: times.get(key, 0) for key in
                ("entry", "spadigix_core", "qmdj_paipan", "http.server", "PyQt6.QtWidgets")}


if __name__ == "__main__":
    (HERE / "build").mkdir(exist_ok=True)
    sources = [Path(arg) for arg in sys.argv[1:]] or [HERE / "spadigix"]
    samples = {path: [] for path in sources}
    for i in range(7):
        for path in sources:
            samples[path].append(measure(path))
        sources.reverse()
    for path, results in samples.items():
        print(path.name, json.dumps({k: median(r[k] for r in results) for k in results[0]}))
