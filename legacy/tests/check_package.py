"""用随机登录值打包，再把成品单独复制到隔离目录。仅父进程使用测试工具。"""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

import psutil
import win32api
import win32con
import win32gui
import win32process
import win32service

from samples import LEGACY, boxes, rows

sys.path.insert(0, str(LEGACY))
import benchmark as bench


def check_archive(exe, credentials):
    from PyInstaller.archive.readers import CArchiveReader

    values = [credentials["username"], credentials["password"], *credentials["codes"]]
    needles = [s.encode(encoding) for s in values for encoding in ("utf-8", "utf-16le")]

    def check(data):
        if data and any(s in data for s in needles):
            raise AssertionError("包内发现未保护的测试登录信息")

    archive = CArchiveReader(str(exe))
    pyz_name = next(k for k, v in archive.toc.items() if v[-1] == "z")
    pyz = archive.open_embedded_archive(pyz_name)
    banned = {"skyfield", "zhdate", "ephem", "unittest", "tests", "pytest", "test"}
    if "qmdj_paipan" not in pyz.toc or banned.intersection(n.split(".")[0] for n in pyz.toc):
        raise AssertionError("程序依赖与预期不符")
    for name in pyz.toc:
        check(pyz.extract(name, raw=True))
    for name in archive.toc:
        if name != pyz_name:
            check(archive.extract(name))
    for file in (exe.parent / "_internal").rglob("*"):
        if file.is_file():
            check(file.read_bytes())
    print(exe.name, "依赖和明文检查通过")


def clean_env(work):
    windows = os.environ["SystemRoot"]
    return dict(SystemRoot=windows, windir=windows, PATH=windows + "\\System32;" + windows,
                USERPROFILE=str(work), TEMP=str(work), TMP=str(work), APPDATA=str(work), LOCALAPPDATA=str(work))


def modules(process, work, *, login=True):
    windows = Path(os.environ["SystemRoot"])
    packaged, external = set(), set()
    for proc in [process, *process.children()]:
        flags = win32con.PROCESS_QUERY_INFORMATION | win32con.PROCESS_VM_READ
        handle = win32api.OpenProcess(flags, False, proc.pid)
        try:
            for module in win32process.EnumProcessModules(handle):
                path = Path(win32process.GetModuleFileNameEx(handle, module))
                name = path.name.lower()
                if path.is_relative_to(work):
                    packaged.add(name)
                elif path.is_relative_to(windows) and not name.startswith(("vcruntime", "msvcp140", "concrt")):
                    external.add(name)
                else:
                    raise AssertionError(f"从包外加载了 {name}")
        finally:
            handle.Close()
    required = {"msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "vcruntime140.dll", "vcruntime140_1.dll",
                "python312.dll", "qt6core.dll", "qt6widgets.dll", "qt6gui.dll"}
    if login:
        required.update({"win32crypt.pyd", "pywintypes312.dll"})
    if required - packaged:
        raise AssertionError(f"未从包内加载 {required - packaged}")
    print("包内", " ".join(sorted(packaged)))
    print("Windows", " ".join(sorted(external)))


def set_values(items, values):
    fields = [e for e in items if e.CurrentControlType == bench.ui.UIA_EditControlTypeId]
    for field, value in zip(fields, values, strict=True):
        pattern = field.GetCurrentPattern(bench.ui.UIA_ValuePatternId)
        pattern.QueryInterface(bench.ui.IUIAutomationValuePattern).SetValue(value)


def register(process, login, code):
    bench.click(login, bench.controls(login, "注册")[1])
    for value in (code, secrets.token_hex(10), secrets.token_hex(15)):
        dialog = bench.window(process, "注册")
        items, confirm = bench.controls(dialog, "OK")
        set_values(items, [value])
        bench.click(dialog, confirm)
        deadline = time.monotonic() + 10
        while win32gui.IsWindowVisible(dialog):
            if time.monotonic() > deadline:
                raise TimeoutError("注册输入没有提交")
            time.sleep(.02)


def check_board(handle):
    # 一次首盘、两次交替排盘后，最后停在样本对的第一盘。标题由计时脚本每次核对。
    bench.chart_times(handle, 2)
    row = next(r for r in rows("solar.jsonl") if r["solar"] == bench.CASES[0])
    expected = list(boxes(row["board"]).values())
    actual = read_board(bench.controls(handle, "一键排盘")[0], row["header"])
    if actual != expected:
        raise AssertionError(f"读取 {len(actual)} 格，与黄金样本不符")
    print("标题和 50 个格子均匹配")


def read_board(items, header):
    # Qt 按宫位创建控件，标题以后的非空输出依次对应黄金样本的 50 格。
    actual = []
    reading = False
    for item in items:
        if item.CurrentClassName == "QLineEdit":
            value = item.GetCurrentPropertyValue(bench.ui.UIA_ValueValuePropertyId)
            if value == header:
                reading = True
            elif reading and value:
                actual.append(value)
        elif reading and item.CurrentClassName == "QTextBrowser":
            text = item.GetCurrentPattern(bench.ui.UIA_TextPatternId).QueryInterface(bench.ui.IUIAutomationTextPattern)
            actual.append(text.DocumentRange.GetText(-1).replace("\r\n", "\n"))
    return actual


def verify(exe, desktop, credentials, *, signup=False):
    print(exe.name, "注册" if signup else "内置登录")
    with tempfile.TemporaryDirectory(dir=LEGACY / "build") as tmp:
        work = Path(tmp)
        program = shutil.copyfile(exe, work / exe.name)
        if (exe.parent / "_internal").is_dir():
            shutil.copytree(exe.parent / "_internal", work / "_internal")
        start = win32process.STARTUPINFO()
        start.lpDesktop = desktop
        _, _, pid, _ = win32process.CreateProcess(
            None, subprocess.list2cmdline([program]), None, None, False,
            win32con.CREATE_NO_WINDOW, clean_env(work), str(work), start)
        process = psutil.Process(pid)
        try:
            login = bench.window(process, bench.TITLE + "登录")
            if signup:
                register(process, login, credentials["codes"][0])
            items, submit = bench.controls(login, "登录")
            if not signup:
                set_values(items, [credentials["username"], credentials["password"]])
            remember = next(e for e in items if e.CurrentControlType == bench.ui.UIA_CheckBoxControlTypeId)
            bench.click(login, bench.button_position(login, remember))
            bench.click(login, submit)
            main = bench.window(process, bench.TITLE)
            if not (work / "配置" / "credentials.ini").is_file():
                raise AssertionError("未保存加密登录信息")
            check_board(main)
            modules(process, work)
            win32gui.PostMessage(main, win32con.WM_CLOSE, 0, 0)
            process.wait(10)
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


def test_packages(output, credentials):
    desktop = "smoke-" + secrets.token_hex(8)
    desk = win32service.CreateDesktop(desktop, 0, win32con.GENERIC_ALL, None)
    desk.SetThreadDesktop()
    import comtypes.client
    bench.ui = comtypes.client.GetModule("UIAutomationCore.dll")
    bench.automation = comtypes.client.CreateObject(bench.ui.CUIAutomation, interface=bench.ui.IUIAutomation)
    for exe in (output / "SpaDigiX-single.exe", output / "SpaDigiX/SpaDigiX.exe"):
        check_archive(exe, credentials)
        verify(exe, desktop, credentials)
        verify(exe, desktop, credentials, signup=True)


def main():
    (LEGACY / "build").mkdir(exist_ok=True)
    dist = LEGACY / "dist"
    previous = set(dist.glob("*"))
    credentials = {"username": secrets.token_hex(12), "password": secrets.token_hex(16),
                   "codes": [secrets.token_hex(16) for _ in range(2)]}
    with tempfile.TemporaryDirectory(dir=LEGACY / "build") as tmp:
        local = Path(tmp) / "builtin.local.json"
        local.write_text(json.dumps(credentials), "utf-8")
        subprocess.run([shutil.which("pwsh") or "powershell.exe", "-NoProfile", "-File",
                        LEGACY / "build.ps1", "-LocalFile", local], check=True)
    output, = set(dist.glob("*")) - previous
    test_packages(output, credentials)


if __name__ == "__main__":
    main()
