"""公开包从指定的源码和图片构建，不复用自用 exe 或内置校验模块。"""
import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from standalone import CORE, SOURCE, generate
from prepare_build import prepare_images

FOLDER = "奇门遁甲排盘-旧版/"
PACKAGE = "qmdj-legacy.zip"
FILES = (CORE.name, "SpaDigiX.py", "SpaDigiX.exe", "使用说明.txt")


def instructions(no_login):
    login = ("打开后直接进入排盘窗口，不需要登录，也不读写账号文件。" if no_login else
             "打开后请用这台电脑上已注册的旧版账号登录。包内不提供账号或注册码，未注册的电脑无法直接登录。")
    text = f"""奇门遁甲排盘（旧版）

一、在 Windows 电脑上排盘
请先把压缩包全部解压，打开“奇门遁甲排盘-旧版”文件夹，双击 SpaDigiX.exe。
适用于 64 位 Windows 10 或 11，无需安装 Python，断网也能排盘。
如果 Windows 提示“已保护你的电脑”，请先确认文件来自可信的下载页面，再点“更多信息 → 仍要运行”。
{login}
点击“获取当前时间”或填写北京时间，再点“一键排盘”。用“切换输入历法”切换阳历、阴历干支和农历。
输入农历时请先填年，再选月份。例如 2025 年的闰六月要选“闰六”。

二、给想看源码的人
SpaDigiX.py 是带界面的完整程序源码，可以单独复制使用。建议使用 Python 3.12。
在文件夹内打开终端，依次运行下面两行。
python -m pip install PyQt6 pywin32
python SpaDigiX.py

三、给想在自己的程序里排盘的人
qmdj_paipan.py 是独立的排盘函数，只需要 Python 3.9 或更高版本。把它放到自己的脚本旁边。
下面两次调用对应同一时刻，返回的字典里有四柱、节气和九宫等整张盘的信息。
from qmdj_paipan import paipan_solar, paipan_lunar
chart = paipan_solar(2025, 8, 1, 20, 0)
chart = paipan_lunar(2025, 6, 8, 20, 0, is_leap_month=True)

旧版不再添加新功能。
"""
    return text.replace("\n", "\r\n").encode("utf-8-sig")


def forbidden(local):
    # 本机设置仅作为泄漏检查的比对项，既不生成校验值，也不传给打包子进程。
    values = ["_spadigix_builtin", "builtin.local.json", "[Credentials]", "current_password=",
              os.getenv("QMDJ_LEGACY_USER"), os.getenv("QMDJ_LEGACY_PASSWORD"),
              *os.getenv("QMDJ_LEGACY_CODES", "").split(",")]
    if local.exists():
        try:
            data = json.loads(local.read_text("utf-8-sig"))
            credentials = [data["username"], data["password"], *data["codes"]]
            if not isinstance(data["codes"], list) or not data["codes"] or not all(
                    isinstance(v, str) and v.strip() for v in credentials):
                raise ValueError
            values.extend(credentials)
        except (KeyError, TypeError, ValueError, OSError):
            raise ValueError("无法校验本机登录文件，已停止打包。") from None
    return {v.encode(enc) for v in values if v for enc in ("utf-8", "utf-16le", "gb18030")}


def check_data(data, needles):
    if data and any(needle in data for needle in needles):
        raise ValueError("成品中发现疑似登录信息，已停止打包。")


def check_name(name):
    path = Path(name)
    if ("配置" in path.parts or path.suffix.lower() in {".ini", ".json"} or
            path.stem in {"_spadigix_builtin", "builtin_auth", "legacy_settings", "qmdj_paipan"}):
        raise ValueError("成品包含额外的配置或应用模块，已停止打包。")


def check_exe(exe, needles):
    from PyInstaller.archive.readers import CArchiveReader

    archive = CArchiveReader(str(exe))
    if "SpaDigiX" not in archive.toc or not any(v[-1] == "z" for v in archive.toc.values()):
        raise ValueError("单文件程序结构异常，无法完成检查。")
    for name, item in archive.toc.items():
        check_name(name)
        if item[-1] == "z":
            pyz = archive.open_embedded_archive(name)
            for module in pyz.toc:
                check_name(module)
                check_data(pyz.extract(module, raw=True), needles)
        else:
            data = archive.extract(name)
            check_data(data, needles)
            if name.lower().endswith(".zip"):
                with ZipFile(BytesIO(data)) as lib:
                    for filename in lib.namelist():
                        check_name(filename)
                        check_data(lib.read(filename), needles)


def package(stage, dest, needles):
    pending = stage / PACKAGE
    with ZipFile(pending, "w") as out:
        for name in FILES:
            # ZipInfo 默认时间为 1980-01-01，避免构建时钟进入包内。
            out.writestr(ZipInfo(FOLDER + name), (stage / name).read_bytes(), ZIP_DEFLATED)
    with ZipFile(pending) as result:
        if result.namelist() != [FOLDER + name for name in FILES]:
            raise ValueError("压缩包内的文件与约定不符。")
        for name in FILES:
            data = result.read(FOLDER + name)
            check_data(data, needles)
            if data != (stage / name).read_bytes():
                raise ValueError("压缩包内容校验失败。")
    check_exe(stage / "SpaDigiX.exe", needles)
    dest.parent.mkdir(exist_ok=True)
    pending.replace(dest)


def build(no_login):
    tmp = HERE / "build"
    tmp.mkdir(exist_ok=True)
    dest = HERE / "dist" / PACKAGE
    needles = forbidden(HERE / "builtin.local.json")
    with TemporaryDirectory(dir=tmp, prefix="public-") as folder:
        stage = Path(folder)
        images = stage / "images"
        prepare_images(SOURCE / "资源图片", images)
        if no_login:
            needles.update((b"config.ini", b"credentials.ini", b"remember_password.ini", b"QMDJ_LEGACY_"))
        source = generate(images, no_login).encode("utf-8")
        check_data(source, needles)
        (stage / "SpaDigiX.py").write_bytes(source)
        (stage / CORE.name).write_bytes(CORE.read_bytes())
        (stage / "使用说明.txt").write_bytes(instructions(no_login))
        env = {k: v for k, v in os.environ.items() if not k.startswith(("QMDJ_", "PYTHON"))}
        env.update(SPADIGIX_STAGE=folder, PYINSTALLER_CONFIG_DIR=str(tmp / "pyinstaller-cache"),
                   PYTHONHASHSEED="0", SOURCE_DATE_EPOCH="315532800")
        subprocess.run([sys.executable, "-s", "-P", "-X", "utf8", "-m", "PyInstaller", "--log-level", "WARN",
                        "--distpath", stage, "--workpath", stage / "work", HERE / "SpaDigiX.spec"],
                       env=env, cwd=stage, check=True)
        package(stage, dest, needles)
    print("免登录版" if no_login else "登录版", dest, dest.stat().st_size, "字节")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-login", action="store_true")
    try:
        build(parser.parse_args().no_login)
    except ValueError as error:
        sys.exit(str(error))
