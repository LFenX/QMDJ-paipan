"""保留各模块的正文、注释和行序，生成可直接阅读和运行的单文件。"""
import ast
import base64
from pathlib import Path
from textwrap import indent

HERE = Path(__file__).resolve().parent
CORE = HERE.parent / "python" / "qmdj_paipan.py"
SOURCE = HERE / "spadigix"
LOCAL = {p.stem for p in SOURCE.glob("*.py")} | {CORE.stem}
PICTURES = '''def picture(name):
    pixmap = QPixmap()
    if not pixmap.loadFromData(base64.b64decode(_IMAGES[name]), "PNG"):
        raise ValueError("内嵌图片损坏")
    return pixmap


def _variants(name):
    return [key for key in _IMAGES if key.startswith(name + "-")]'''


def section(title, body):
    return f"# ===== {title} =====\n\n{body.strip()}"


def replace_block(text, start, end, replacement):
    if text.count(start) != 1 or text.count(end) != 1:
        raise ValueError("模块结构已变化，请检查单文件的分段位置。")
    i = text.index(start)
    j = text.index(end, i)
    return text[:i] + replacement + "\n\n\n" + text[j:]


def read_module(path, imports):
    text = path.read_text("utf-8")
    lines = text.splitlines(keepends=True)
    tree = ast.parse(text)
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Import, ast.ImportFrom)):
            continue
        module = node.module if isinstance(node, ast.ImportFrom) else node.names[0].name
        # 单文件只复用排盘部分。命令行、HTTP 接口仍在原样提供的 qmdj_paipan.py 中。
        if module not in LOCAL and module not in {"__future__", "urllib.parse"}:
            if node not in tree.body:
                continue
            prefix = f"from {module} import " if isinstance(node, ast.ImportFrom) else "import "
            imports.setdefault(prefix, set()).update(ast.unparse(alias) for alias in node.names)
        elif node not in tree.body and lines[node.lineno - 2].lstrip().startswith("#"):
            lines[node.lineno - 2] = ""
        lines[node.lineno - 1:node.end_lineno] = [""] * (node.end_lineno - node.lineno + 1)
    return "".join(lines).strip()


def image_table(folder, no_login):
    lines = ["_IMAGES = {"]
    for image in sorted(folder.glob("*.png")):
        if no_login and image.name.startswith(("BJJ.", "YHM.", "MIM.", "YJ.")):
            continue
        lines.append(f'    "{image.name}": (')
        data = base64.b64encode(image.read_bytes()).decode("ascii")
        lines.extend(f'        b"{data[i:i + 96]}"' for i in range(0, len(data), 96))
        lines.append("    ),")
    return "\n".join([*lines, "}"])


def generate(folder, no_login):
    imports = {"import ": {"base64"}}

    def read(name):
        return read_module(SOURCE / (name + ".py"), imports)

    core = read_module(CORE, imports)
    core = core[core.index("STEMS = "):core.index("def format_text(")]
    adapter = read("spadigix_core")
    adapter = adapter[adapter.index("SIXTY_GANZHI = "):].replace("qmdj.", "")
    widgets = replace_block(read("widgets"), "IMAGES = ", "@lru_cache", PICTURES)
    sections = [
        section("历法与奇门遁甲排盘", core),
        section("旧版的盘面文字格式", adapter),
        section("界面样式", "class styles:\n" + indent(read("styles"), "    ")),
        section("图标与通用控件", widgets),
        section("公历、干支和农历输入", read("input_panel")),
        section("九宫与盘面显示", read("board")),
    ]
    if no_login:
        sections.append(section("免登录启动", "LoginDialog = None"))
    else:
        access, _ = read("builtin_auth").split("def _builtin():")
        access += "def _builtin():\n    return None, ()"
        sections.extend([
            section("登录校验（公开版无内置账号）", access),
            section("本机登录信息", read("legacy_settings")),
            section("登录窗口", read("login")),
        ])
    entry = read_module(next(SOURCE.glob("SpaDigiX_*.py")), imports)
    main, guard = entry.split('if __name__ == "__main__":')
    sections.extend([
        section("排盘主窗口", read("main_window")),
        section("启动程序", main),
        section("内嵌图片（PNG，Base64 编码）", image_table(folder, no_login)),
        'if __name__ == "__main__":' + guard,
    ])
    header = '"""奇门遁甲排盘（旧版）。由 legacy/bundle.ps1 生成，修改请回到原模块。"""\n'
    header += "from __future__ import annotations\n\n"
    header += "\n".join("import " + name for name in sorted(imports.pop("import ")))
    for prefix, names in sorted(imports.items()):
        line = prefix + ", ".join(sorted(names))
        if len(line) > 100:
            line = prefix + "(\n    " + ",\n    ".join(sorted(names)) + ",\n)"
        header += "\n" + line
    result = "\n\n\n".join([header, *sections]) + "\n"
    compile(result, "SpaDigiX.py", "exec")
    return result
