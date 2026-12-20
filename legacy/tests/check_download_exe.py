"""在独立 Windows 桌面直接启动下载包的 exe 或单文件源码，核对真实窗口。"""
import argparse
from contextlib import contextmanager
from pathlib import Path
import secrets
import subprocess
from tempfile import TemporaryDirectory
import time
from zipfile import ZipFile

import ntsecuritycon as acl
import psutil
import win32api
import win32con
import win32gui
import win32process
import win32security as security
import win32service

from samples import LEGACY, boxes, rows
from check_package import bench, clean_env, modules, read_board
from bundle_cases import expected
from legacy_settings import ACCOUNT, SAVED, Settings


@contextmanager
def readonly(folder):
    # 仅限制这个新建的临时程序目录。属主仍可还原权限并清理测试副本。
    flags = security.DACL_SECURITY_INFORMATION
    original = security.GetFileSecurity(str(folder), flags)
    restricted = security.GetFileSecurity(str(folder), flags)
    dacl = restricted.GetSecurityDescriptorDacl()
    token = security.OpenProcessToken(win32api.GetCurrentProcess(), acl.TOKEN_QUERY)
    sid = security.GetTokenInformation(token, security.TokenUser)[0]
    dacl.AddAccessDeniedAce(security.ACL_REVISION, acl.FILE_ADD_FILE | acl.FILE_ADD_SUBDIRECTORY, sid)
    restricted.SetSecurityDescriptorDacl(1, dacl, 0)
    security.SetFileSecurity(str(folder), flags, restricted)
    try:
        try:
            (folder / "测试写入").mkdir()
        except PermissionError:
            yield
        else:
            raise AssertionError("未能将临时目录设为只读")
    finally:
        security.SetFileSecurity(str(folder), flags, original)


def verify(handle, process, no_login):
    cases = {(2024, 2, 4, 16, 26), (2024, 2, 4, 16, 27), (2024, 2, 29, 23, 19),
             (2025, 8, 1, 20, 0), (2033, 12, 22, 17, 0), (2100, 12, 31, 23, 9)}
    samples = {tuple(r["solar"]): r for file in ("solar.jsonl", "leap_months.jsonl")
               for r in rows(file) if tuple(r["solar"]) in cases}
    if samples.keys() != cases:
        raise AssertionError("缺少抽查样本")
    for mode, tag in enumerate("阳阴农"):
        if mode:
            bench.click(handle, bench.controls(handle, "切换输入历法")[1])
        items, _ = bench.controls(handle, "获取当前时间." + tag)
        edits = [e for e in items if e.CurrentControlType == bench.ui.UIA_EditControlTypeId]
        fields = [e.GetCurrentPattern(bench.ui.UIA_ValuePatternId).QueryInterface(bench.ui.IUIAutomationValuePattern)
                  for e in edits if not e.GetCurrentPropertyValue(bench.ui.UIA_ValueIsReadOnlyPropertyId)]
        header = max(edits, key=lambda e: e.CurrentBoundingRectangle.right - e.CurrentBoundingRectangle.left)
        button = bench.controls(handle, "一键排盘")[1]
        for key, row in sorted(samples.items()):
            values, title, _ = expected(row, mode)
            for field, value in zip(fields, values, strict=True):
                field.SetValue(str(value))
            bench.click(handle, button)
            deadline = time.monotonic() + 8
            while header.GetCurrentPropertyValue(bench.ui.UIA_ValueValuePropertyId) != title:
                if time.monotonic() > deadline:
                    raise TimeoutError((tag, key, "标题不一致"))
                time.sleep(.01)
            if read_board(items, title) != list(boxes(row["board"]).values()):
                raise AssertionError((tag, key, "盘面不一致"))
            if any(p.net_connections(kind="inet") for p in [process, *process.children()]):
                raise AssertionError("抽查发现联网或监听端口")
        print(tag, len(cases), "例标题及 50 格一致", flush=True)
    bench.controls(handle, "退出程序" if no_login else "退出登录")


def test_program(package, desktop, no_login, python):
    with TemporaryDirectory(dir=LEGACY / "build", prefix="下载测试-") as tmp:
        work = Path(tmp)
        folder = work / "奇门遁甲排盘-旧版"
        folder.mkdir()
        file = folder / ("SpaDigiX.py" if python else "SpaDigiX.exe")
        with ZipFile(package) as archive:
            file.write_bytes(archive.read(folder.name + "/" + file.name))
        cmd = [python, file] if python else [file]
        with readonly(folder):
            if not no_login:
                saved = Settings(folder, work, work)
                if saved.folder != work / "SpaDigiX" / "配置":
                    raise AssertionError("只读目录未切换到应用数据目录")
                pair = secrets.token_hex(8), secrets.token_hex(12)
                for name in (ACCOUNT, SAVED):
                    saved.save_pair(name, pair)
                saved.save_remember(True)
            start = win32process.STARTUPINFO()
            start.lpDesktop = desktop
            _, _, pid, _ = win32process.CreateProcess(
                None, subprocess.list2cmdline(cmd), None, None, False, win32con.CREATE_NO_WINDOW,
                clean_env(work), str(work), start)
            process = psutil.Process(pid)
            try:
                if not no_login:
                    login = bench.window(process, bench.TITLE + "登录")
                    bench.click(login, bench.controls(login, "登录")[1])
                main = bench.window(process, bench.TITLE)
                verify(main, process, no_login)
                if not python:
                    modules(process, work, login=not no_login)
                if no_login:
                    bench.click(main, bench.controls(main, "退出程序")[1])
                else:
                    win32gui.PostMessage(main, win32con.WM_CLOSE, 0, 0)
                process.wait(15)
                if no_login and (list(work.rglob("*.ini")) or list(work.rglob("配置"))):
                    raise AssertionError("免登录版产生了账号文件")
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
        print(file.name, "只读目录运行及退出通过")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--no-login", action="store_true")
    parser.add_argument("--python", type=Path, help="改用指定的干净解释器直接运行单文件源码")
    args = parser.parse_args()
    desktop = "download-" + secrets.token_hex(8)
    desk = win32service.CreateDesktop(desktop, 0, win32con.GENERIC_ALL, None)
    desk.SetThreadDesktop()
    import comtypes.client

    bench.ui = comtypes.client.GetModule("UIAutomationCore.dll")
    bench.automation = comtypes.client.CreateObject(bench.ui.CUIAutomation, interface=bench.ui.IUIAutomation)
    test_program(args.archive.resolve(), desktop, args.no_login, args.python.resolve() if args.python else None)
