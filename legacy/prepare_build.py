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


def prepare_images(source, dest):
    from PyQt6.QtCore import QSize
    from PyQt6.QtGui import QIcon, QPixmap
    from PyQt6.QtWidgets import QApplication

    app = QApplication(["prepare", "-platform", "offscreen"])
    dest.mkdir(parents=True, exist_ok=True)

    def save(pixmap, name):
        if pixmap.isNull() or not pixmap.save(str(dest / name), "PNG", 0):
            raise OSError(f"无法生成图片 {name}")

    # 登录窗在设定最终尺寸前已经把背景缩到了 QDialog 默认的 640×480。
    background = QPixmap(str(source / "BJJ.png")).scaled(640, 480)
    save(background, "BJJ.png")
    # 交给同版本 Qt 预渲染各档物理像素，避免先缩小再放大图标。
    sizes = {"YHM.png": 16, "MIM.jpg": 16, "YJ.png": 16, "TTB.png": 19, "TGDI.png": 25, "YHTB.jpg": 33}
    for name, edge in sizes.items():
        icon = QIcon(str(source / name))
        for factor in (1, 1.25, 1.5, 2):
            pixmap = icon.pixmap(QSize(edge, edge), factor)
            save(pixmap, f"{name}-dpr{int(factor * 100)}.png")
    for name in ("TTB.jpg", "JGT.png"):
        icon = QIcon(str(source / name))
        for edge in (16, 20, 24, 32, 48, 64, 128, 256):
            save(icon.pixmap(QSize(edge, edge), 1.0), f"{name}-{edge}.png")
    app.quit()


def build(local):
    from datetime import datetime
    import os
    import subprocess
    import tempfile

    folder = HERE / "build"
    folder.mkdir(exist_ok=True)
    output = HERE / "dist" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    with tempfile.TemporaryDirectory(dir=folder, prefix="package-") as tmp:
        stage = Path(tmp)
        prepare_access(local, stage)
        prepare_images(HERE / "spadigix" / "资源图片", stage / "资源图片")
        env = dict(os.environ, SPADIGIX_STAGE=tmp, PYINSTALLER_CONFIG_DIR=str(folder / "pyinstaller-cache"))
        subprocess.run([sys.executable, "-I", "-m", "PyInstaller", "--log-level", "WARN",
                        "--distpath", output, "--workpath", stage / "work", HERE / "SpaDigiX.spec"],
                       env=env, cwd=HERE, check=True)
    print(f"单文件版 {output / 'SpaDigiX-single.exe'}")
    print(f"目录版   {output / 'SpaDigiX' / 'SpaDigiX.exe'}")


if __name__ == "__main__":
    try:
        build(Path(sys.argv[1]))
    except ValueError as error:
        sys.exit(str(error))
