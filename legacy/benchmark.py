"""在独立的 Windows 桌面测旧客户端。用法和口径见 BENCHMARK.md。"""
import argparse
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from statistics import median

import psutil
import win32api
import win32con
import win32gui
import win32process
import win32service

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "spadigix"
TITLE = "奇门遁甲排盘"
ORIGINAL_TITLE = "温氏奇门遁甲阴阳九局活用预测排盘"  # 原版 exe 的窗口标题
CASES = [[2024, 2, 29, hour, 19] for hour in (16, 23)]


def elapsed(start):
    return (time.perf_counter() - start) * 1000


def core_sample():
    sys.path.insert(0, str(SOURCE))
    from spadigix_core import build_chart_from_solar

    start = time.perf_counter()
    build_chart_from_solar(*CASES[0])
    first = elapsed(start)
    start = time.perf_counter()
    for i in range(1000):
        build_chart_from_solar(*CASES[i % 2])
    return [first, elapsed(start) / 1000]


def prepare(work, exe, onedir):
    # 原 exe 在工作目录找测试配置，仓库版在其“配置”子目录找。
    user, password = secrets.token_hex(6), secrets.token_hex(8)
    for folder in (work, work / "配置"):
        folder.mkdir(exist_ok=True)
        (folder / "config.ini").write_text(
            f"[Credentials]\ncurrent_username={user}\ncurrent_password={password}\n", "ascii")
        (folder / "credentials.ini").write_text(
            f"[Credentials]\nusername={user}\npassword={password}\n", "ascii")
        (folder / "remember_password.ini").write_text("[RememberPassword]\nstatus=1\n", "ascii")
    if exe:
        if onedir:
            shutil.copytree(exe.parent / "_internal", work / "_internal")
        return [shutil.copyfile(exe, work / exe.name)]
    for file in SOURCE.glob("*.py"):
        shutil.copyfile(file, work / file.name)
    shutil.copytree(SOURCE / "资源图片", work / "资源图片")
    return [sys.executable, next(work.glob("SpaDigiX*.py"))]


def window(process, title):
    deadline = time.perf_counter() + 40
    while time.perf_counter() < deadline and process.is_running():
        handle = win32gui.FindWindow(None, title) or win32gui.FindWindow(None, title.replace(TITLE, ORIGINAL_TITLE))
        if handle and win32gui.IsWindowVisible(handle):
            pid = win32process.GetWindowThreadProcessId(handle)[1]
            if pid == process.pid or pid in [p.pid for p in process.children()]:
                return handle
        time.sleep(.002)
    raise TimeoutError(f"未出现窗口 {title}")


def controls(handle, name):
    # Qt 已显示窗口时，无障碍控件树有时尚未就绪。
    deadline = time.perf_counter() + 10
    while time.perf_counter() < deadline:
        root = automation.ElementFromHandle(handle)
        tree = root.FindAll(ui.TreeScope_Descendants, automation.CreateTrueCondition())
        items = [tree.GetElement(i) for i in range(tree.Length)]
        for element in items:
            if element.CurrentControlType == ui.UIA_ButtonControlTypeId and element.CurrentName == name:
                return items, button_position(handle, element)
        time.sleep(.05)
    raise TimeoutError(f"未找到按钮 {name}")


def button_position(handle, element):
    r = element.CurrentBoundingRectangle
    point = win32gui.ScreenToClient(handle, ((r.left + r.right) // 2, (r.top + r.bottom) // 2))
    return win32api.MAKELONG(*point)


def click(handle, pos):
    # 定向投递，不移动用户鼠标，也不依赖前台焦点。
    win32gui.PostMessage(handle, win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON, pos)
    win32gui.PostMessage(handle, win32con.WM_LBUTTONUP, 0, pos)


def chart_times(handle, repeats):
    items, pos = controls(handle, "一键排盘")
    edits = [e for e in items if e.CurrentControlType == ui.UIA_EditControlTypeId]
    fields = [e.GetCurrentPattern(ui.UIA_ValuePatternId).QueryInterface(ui.IUIAutomationValuePattern)
              for e in edits if not e.GetCurrentPropertyValue(ui.UIA_ValueIsReadOnlyPropertyId)]
    if len(fields) != 5:
        raise RuntimeError("未找到五个公历输入框")
    header = max(edits, key=lambda e: e.CurrentBoundingRectangle.right - e.CurrentBoundingRectangle.left)
    with open(HERE.parent / "golden/solar.jsonl", encoding="utf-8") as f:
        expected = {tuple(row["solar"]): row["header"] for row in map(json.loads, f)}
    times = []
    for i in range(repeats + 1):
        case = CASES[i % 2]
        for field, value in zip(fields, case):
            if field.CurrentValue != str(value):
                field.SetValue(str(value))
        time.sleep(.05)
        target = expected[tuple(case)]
        if header.GetCurrentPropertyValue(ui.UIA_ValueValuePropertyId) == target:
            raise RuntimeError("标题没有切换")
        start = time.perf_counter()
        click(handle, pos)
        while header.GetCurrentPropertyValue(ui.UIA_ValueValuePropertyId) != target:
            if elapsed(start) > 5000:
                raise TimeoutError(f"未得到黄金样本标题 {case}")
            time.sleep(.001)
        times.append(elapsed(start))
    return times


def sample(work, args, desktop):
    cmd = subprocess.list2cmdline(prepare(work, args.exe, args.onedir))
    env = {k: v for k, v in os.environ.items() if not k.startswith("QMDJ_LEGACY_")}
    env.update(TEMP=str(work), TMP=str(work), APPDATA=str(work), QT_QPA_PLATFORM="windows",
               PYTHONPATH=str(HERE.parent / "python"))
    startup = win32process.STARTUPINFO()
    startup.lpDesktop = desktop
    start = time.perf_counter()
    _, _, pid, _ = win32process.CreateProcess(
        None, cmd, None, None, False, win32con.CREATE_NO_WINDOW, env, str(work), startup)
    process = psutil.Process(pid)
    try:
        login = window(process, TITLE + "登录")
        cold = elapsed(start)
        pos = controls(login, "登录")[1]
        start = time.perf_counter()
        click(login, pos)
        main = window(process, TITLE)
        opened = elapsed(start)
        times = chart_times(main, args.repeat)
        time.sleep(.2)
        owner = win32process.GetWindowThreadProcessId(main)[1]
        rss = sum(psutil.Process(p).memory_info().rss for p in {pid, owner})
        win32gui.PostMessage(main, win32con.WM_CLOSE, 0, 0)
        process.wait(10)
        return dict(login_ms=cold, main_ms=opened, first_ms=times[0],
                    repeat_ms=median(times[1:]), rss_mib=rss / 2**20)
    finally:
        if process.is_running():
            for child in process.children():
                if child.name() == process.name():
                    child.terminate()
            try:
                process.wait(5)
            except psutil.TimeoutExpired:
                process.terminate()
                process.wait(5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exe", type=Path, help="只复制指定的 exe，默认测源码")
    parser.add_argument("--onedir", action="store_true", help="另复制同目录的 _internal")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--repeat", type=int, default=6)
    parser.add_argument("--core-sample", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.core_sample:
        print(json.dumps(core_sample()))
        return
    if args.runs < 1 or args.repeat < 1 or (args.onedir and not args.exe):
        parser.error("轮数和重复次数必须为正数，--onedir 需要 --exe")
    if args.exe:
        files = [args.exe]
        if args.onedir:
            files.extend(p for p in (args.exe.parent / "_internal").rglob("*") if p.is_file())
        print("bytes", sum(p.stat().st_size for p in files))
    # COM 会创建窗口，必须先让本线程进入专用桌面，不切换用户的桌面。
    desktop = "legacy-" + secrets.token_hex(8)
    desk = win32service.CreateDesktop(desktop, 0, win32con.GENERIC_ALL, None)
    desk.SetThreadDesktop()
    import comtypes.client

    global ui, automation
    ui = comtypes.client.GetModule("UIAutomationCore.dll")
    automation = comtypes.client.CreateObject(ui.CUIAutomation, interface=ui.IUIAutomation)
    (HERE / "build").mkdir(exist_ok=True)
    results = []
    for i in range(args.runs):
        with tempfile.TemporaryDirectory(dir=HERE / "build") as path:
            result = sample(Path(path), args, desktop)
        if not args.exe:
            data = subprocess.check_output([sys.executable, __file__, "--core-sample"])
            result["core_first_ms"], result["core_repeat_ms"] = json.loads(data)
        results.append(result)
        print(i + 1, json.dumps(result), flush=True)
    print("中位数", {key: round(median(r[key] for r in results), 4) for key in results[0]})


if __name__ == "__main__":
    main()
