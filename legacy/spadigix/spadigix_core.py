from dataclasses import dataclass
from pathlib import Path
import sys


# 从源码直接启动时，共享模块与旧客户端不在同一个目录。打包时由 PyInstaller 收入。
if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

import qmdj_paipan as qmdj


SIXTY_GANZHI = list(qmdj.GANZHI)
SOLAR_TERMS = list(qmdj.TERMS[2:] + qmdj.TERMS[:2])

LUNAR_MONTH_TEXT_TO_NUMBER = {
    "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6,
    "七": 7, "八": 8, "九": 9, "十": 10, "十一": 11, "十二": 12,
}
LUNAR_DAY_TEXT_TO_NUMBER = {
    "初一": 1, "初二": 2, "初三": 3, "初四": 4, "初五": 5,
    "初六": 6, "初七": 7, "初八": 8, "初九": 9, "初十": 10,
    "十一": 11, "十二": 12, "十三": 13, "十四": 14, "十五": 15,
    "十六": 16, "十七": 17, "十八": 18, "十九": 19, "二十": 20,
    "廿一": 21, "廿二": 22, "廿三": 23, "廿四": 24, "廿五": 25,
    "廿六": 26, "廿七": 27, "廿八": 28, "廿九": 29, "三十": 30,
}


@dataclass
class ChartResult:
    header_text: str
    info_text: str
    output_boxes: dict
    year_ganzhi: str
    month_ganzhi: str
    day_ganzhi: str
    hour_ganzhi: str
    jieqi: str
    yinyang_dun: str
    yuanri: str
    qiju: str
    xuntou: str


def _plate_text(items):
    # 旧版为单字三奇保留两侧全角空格，双行地盘和天盘用换行分隔。
    return "\n".join(f"　{s}　" if len(s) == 1 else s for s in items)


def _legacy_result(chart):
    pillars = chart["pillars"]
    solar = chart["solar"]
    if solar is None:
        when = "{year}年{month}月{day}日{hour}时".format(**pillars) + chart["jieqi"]
    else:
        when = "{year}年{month}月{day}日{hour}时{minute}分".format(**solar)

    boxes = {}
    for cell in chart["palaces"]:
        prefix = f"output_{cell['row']}_{cell['col']}"
        earth = _plate_text(cell["earth"])
        if cell["number"] == 5:
            texts = (cell["star"], earth)
        else:
            door = cell["door"] + ("(使)" if cell["is_zhishi"] else "")
            texts = (cell["god"], door, cell["star"], earth, _plate_text(cell["heaven"]), "+")
        for index, text in enumerate(texts, 1):
            boxes[f"{prefix}_{index}"] = text

    return ChartResult(
        header_text=" " + chart["header"].replace(" ", "\t"),
        info_text="你输入的时间是：" + when,
        output_boxes=boxes,
        year_ganzhi=pillars["year"],
        month_ganzhi=pillars["month"],
        day_ganzhi=pillars["day"],
        hour_ganzhi=pillars["hour"],
        jieqi=chart["jieqi"],
        yinyang_dun=chart["dun"],
        yuanri=chart["yuan"],
        qiju=chart["ju"]["palace"],
        xuntou=chart["xunshou"],
    )


def build_chart_from_solar(year, month, day, hour, minute):
    return _legacy_result(qmdj.paipan_solar(year, month, day, hour, minute))


def build_chart_from_lunar_date(year, lunar_month, lunar_day, hour, minute, is_leap_month=False):
    return _legacy_result(qmdj.paipan_lunar(
        year, lunar_month, lunar_day, hour, minute, is_leap_month=is_leap_month
    ))


def build_chart_from_ganzhi(year_gz, month_gz, day_gz, hour_gz, jieqi):
    return _legacy_result(qmdj.paipan_ganzhi(year_gz, month_gz, day_gz, hour_gz, jieqi))
