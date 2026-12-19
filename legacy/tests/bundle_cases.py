"""用三种输入逐格比对全部黄金样本，可以只给解压出的 SpaDigiX.py。"""
import datetime
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from samples import BOARDS, boxes, info, rows

MONTHS = "一 二 三 四 五 六 七 八 九 十 十一 十二".split()
DAYS = ("初一 初二 初三 初四 初五 初六 初七 初八 初九 初十 十一 十二 十三 十四 十五 "
        "十六 十七 十八 十九 二十 廿一 廿二 廿三 廿四 廿五 廿六 廿七 廿八 廿九 三十").split()


def dates():
    samples = [*rows("solar.jsonl"), *rows("leap_months.jsonl")]
    yield from samples
    # 日期样本未覆盖的局，用同日干的时分补齐。避开交节日，仍只从 boards.json 取期望盘面。
    for key in sorted(BOARDS.keys() - {r["board"] for r in samples}):
        reference = next(r for r in samples if r["board"][-2:] == key[-2:])
        day = reference["header"].split("\t")[2][0]
        base = next(r for r in samples if r["board"][:4] == key[:4] and
                    r["header"].split("\t")[2][0] == day and
                    (10 <= r["solar"][2] <= 15 or 25 <= r["solar"][2] <= 28))
        parts = base["header"].split("\t")
        parts[3] = key[-2:] + "时"
        yield dict(base, board=key, solar=base["solar"][:3] + reference["solar"][3:], header="\t".join(parts))


def lunar_values(lunar, clock):
    year, month, day, leap = lunar
    m = MONTHS[month - 1] if 1 <= month <= 12 else str(month)
    d = DAYS[day - 1] if 1 <= day <= 30 else str(day)
    return [year, ("闰" if leap else "") + m, d, *clock]


def expected(row, mode):
    header = row["header"]
    if mode == 1:
        parts = header.strip().split("\t")
        parts[0] = parts[0][:2] + "年"
        return [s[:2] for s in parts[:4]] + [parts[4]], " " + "\t".join(parts), "你输入的时间是：" + "".join(parts[:5])
    values = row["solar"] if mode == 0 else lunar_values(row["lunar"], row["solar"][3:])
    return values, header, info(row)


def verify(app, window):
    from ui_helpers import fill, inputs, read_boxes

    samples = list(dates())
    if {s["board"] for s in samples} != BOARDS.keys() or len(BOARDS) != 1080:
        raise AssertionError("盘面样本不全")
    warnings = []
    window._show_warning = warnings.append
    for mode, name in enumerate(("公历", "干支", "农历")):
        fields = inputs(window, mode)
        for i, row in enumerate(samples):
            values, header, message = expected(row, mode)
            if mode == 2 and row["lunar"][3]:
                window.stacked_widget.now = lambda: datetime.datetime(*row["solar"])
                window.time_buttons.currentWidget().click()
            else:
                fill(window, mode, values)
            strings = list(map(str, values))
            if ([f.input_text.text() for f in fields] != strings or
                    [f.combo_box.currentText() for f in fields] != strings):
                raise AssertionError((name, "输入或下拉回显错误", values))
            window.show_info_button.click()
            if i % 100 == 0:
                app.processEvents()
            if warnings or window.lunar_output1.text() != header or window.info_label.text() != message:
                raise AssertionError((name, "标题或时间错误", values, warnings, header, window.lunar_output1.text()))
            actual = read_boxes(window)
            correct = boxes(row["board"])
            if len(actual) != 50 or actual != correct:
                raise AssertionError((name, values, row["board"], actual.items() ^ correct.items()))
        print(name, len(samples), "次，标题、时间和 50 格一致，覆盖", len(BOARDS), "种组合", flush=True)

    rejected = 0
    for row in rows("invalid.jsonl"):
        mode = ("solar", "ganzhi", "lunar").index(row["kind"])
        values = row["input"]
        if mode == 2:
            values = lunar_values(values[:4], values[4:])
        fill(window, mode, values)
        before = read_boxes(window)
        warnings.clear()
        window.show_info_button.click()
        if len(warnings) != 1 or not warnings[0] or before != read_boxes(window):
            raise AssertionError(("未正确拒绝无效输入", row))
        rejected += 1
    print(rejected, "个异常输入都有提示且未改变盘面")
