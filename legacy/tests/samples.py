"""从黄金样本还原旧版显示格式，不调用被测代码来生成期望值。"""
import json
import sys
from pathlib import Path

LEGACY = Path(__file__).resolve().parents[1]
SOURCE = LEGACY / "spadigix"
sys.path.insert(0, str(SOURCE))
GOLDEN = LEGACY.parent / "golden"
BOARDS = json.loads((GOLDEN / "boards.json").read_text("utf-8"))
GRID = (("巽四", "离九", "坤二"), ("震三", "中五", "兑七"), ("艮八", "坎一", "乾六"))
PALACES = ("坎一", "坤二", "震三", "巽四", "中五", "乾六", "兑七", "艮八", "离九")


def rows(filename):
    with (GOLDEN / filename).open(encoding="utf-8") as data:
        yield from map(json.loads, data)


def plate(lines):
    return "\n".join(s.center(3, "　") for s in lines)


def boxes(key):
    palaces = {p["palace"]: p for p in BOARDS[key]}
    expected = {}
    for row, names in enumerate(GRID):
        for col, name in enumerate(names):
            p = palaces[name]
            if name == "中五":
                values = (p["star"], plate(p["earth"]))
            else:
                door = p["door"] + ("(使)" if p["is_zhishi"] else "")
                values = (p["god"], door, p["star"], plate(p["earth"]), plate(p["heaven"]), "+")
            for index, value in enumerate(values, 1):
                expected[f"output_{row}_{col}_{index}"] = value
    return expected


def info(row):
    return "你输入的时间是：{}年{}月{}日{}时{}分".format(*row["solar"])
