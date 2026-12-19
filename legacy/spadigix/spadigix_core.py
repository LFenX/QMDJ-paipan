from dataclasses import dataclass
from functools import lru_cache
import calendar
import datetime
import math
from pathlib import Path
import sys

from ephem import Date, Ecliptic, Equatorial, Sun
from zhdate import ZhDate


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


# 干支“获取当前时间”以农历年和交节小时为准，不能直接套用公历的日末口径。
TIANGAN = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"]
DIZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"]
SHENGXIAO = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"]
YUE_DIZHI = ["寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥", "子", "丑"]

_DIZHI_INDEX = {ch: i for i, ch in enumerate(DIZHI)}

_JIEQI_LIST_25 = (
    "冬至", "小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨",
    "立夏", "小满", "芒种", "夏至", "小暑", "大暑", "立秋", "处暑", "白露",
    "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至", "小寒",
)

def _make_jieqi_month_number():
    order = (
        "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种",
        "夏至", "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降",
        "立冬", "小雪", "大雪", "冬至", "小寒", "大寒",
    )
    result = {}
    for i, term in enumerate(order):
        result[term] = (i + 2) // 2 if i % 2 == 0 else (i + 1) // 2
    return result


_JIEQI_MONTH_NUMBER = _make_jieqi_month_number()

_MONTH_TIANGAN_BY_STEM = {}
for _stems, _seq in (
    (("甲", "己"), ("丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "甲", "乙")),
    (("乙", "庚"), ("戊", "己", "庚", "辛", "壬", "癸", "甲", "乙", "丙", "丁")),
    (("丙", "辛"), ("庚", "辛", "壬", "癸", "甲", "乙", "丙", "丁", "戊", "己")),
    (("丁", "壬"), ("壬", "癸", "甲", "乙", "丙", "丁", "戊", "己", "庚", "辛")),
    (("戊", "癸"), ("甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸")),
):
    for _stem in _stems:
        _MONTH_TIANGAN_BY_STEM[_stem] = _seq

_HOUR_TIANGAN_BY_STEM = {}
for _stems, _seq in (
    (("甲", "己"), ("甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸")),
    (("乙", "庚"), ("丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "甲", "乙")),
    (("丙", "辛"), ("戊", "己", "庚", "辛", "壬", "癸", "甲", "乙", "丙", "丁")),
    (("丁", "壬"), ("庚", "辛", "壬", "癸", "甲", "乙", "丙", "丁", "戊", "己")),
    (("戊", "癸"), ("壬", "癸", "甲", "乙", "丙", "丁", "戊", "己", "庚", "辛")),
):
    for _stem in _stems:
        _HOUR_TIANGAN_BY_STEM[_stem] = _seq

_DAY_GANZHI_TIANGAN_OFFSETS = (-1, 0, -2, -1, -1, 0, 0, 1, 2, 2, 3, 3)
_DAY_GANZHI_DIZHI_OFFSETS = (-1, 6, 10, 5, -1, 6, 0, 7, 2, 8, 3, 9)


def fields_for_lunar_input_button(year, month, day, hour):
    """复刻原始主程序"获取当前时间.阴"按钮的五字段填充。

    与 build_chart_from_solar 的差异：年干支取 lunar_year，而非节气调整后的太阳年。
    其余字段（月/日/时干支与节气）均与 _ganzhi_from_solar 等价。
    返回 (年干支, 月干支, 日干支, 时干支, 节气) 五元字符串组。
    """
    year = int(year)
    month = int(month)
    day = int(day)
    hour = int(hour)
    lunar = ZhDate.from_datetime(datetime.datetime(year, month, day))
    ly = int(lunar.lunar_year)
    year_tg = TIANGAN[(ly - 4) % 10]
    year_dz = DIZHI[(ly - 4) % 12]
    jieqi = _solar_term_for_date(year, month, day, hour, 0)
    month_num = _JIEQI_MONTH_NUMBER[jieqi]
    month_tg = _MONTH_TIANGAN_BY_STEM[year_tg][(month_num - 1) % 10]
    month_dz = YUE_DIZHI[month_num - 1]
    day_tg, day_dz = _day_ganzhi(year, month, day)
    hour_dz = _hour_dizhi(hour)
    hour_tg = _HOUR_TIANGAN_BY_STEM[day_tg][_DIZHI_INDEX[hour_dz] % 10]
    return (
        f"{year_tg}{year_dz}",
        f"{month_tg}{month_dz}",
        f"{day_tg}{day_dz}",
        f"{hour_tg}{hour_dz}",
        jieqi,
    )


@lru_cache(maxsize=256)
def _year_jieqi_boundaries(year):
    """返回该年的 26 个节气分界点（含跨年），结果按年缓存。

    与原始 jq(year) 完全等价：以 (year-1, 12, 15) 为起点二分迭代，每个边界
    再加 1/3 天平移并截取到小时。
    """
    def ecliptic_lon(jd_utc):
        sun = Sun(jd_utc)
        equ = Equatorial(sun.ra, sun.dec, epoch=jd_utc)
        return Ecliptic(equ).lon

    def sta(jd):
        return int(ecliptic_lon(jd) * 180.0 / math.pi / 15)

    def iteration(jd):
        s1 = sta(jd)
        s0 = s1
        dt = datetime.timedelta(days=1.0)
        while True:
            jd += dt
            s = sta(jd)
            if s0 != s:
                s0 = s
                dt = -dt / 2
            if abs(dt.total_seconds()) < 0.0000001 and s != s1:
                break
        return jd

    jd = datetime.datetime(year - 1, 12, 15, 0, 0, 0)
    n = int(ecliptic_lon(jd) * 180.0 / math.pi / 15) + 1
    boundaries = []
    third_day = datetime.timedelta(days=1 / 3)
    for _ in range(26):
        if n >= 24:
            n -= 24
        jd = iteration(jd)
        d = Date(jd + third_day).tuple()
        boundaries.append(datetime.datetime(d[0], d[1], d[2], d[3], 0, 0))
        n += 1
    return tuple(boundaries)


def _solar_term_for_date(year, month, day, hour=23, minute=59):
    boundaries = _year_jieqi_boundaries(year)
    v = datetime.datetime(year, month, day, hour, minute, 0)
    jieqi_index = 0
    for i in range(25):
        if boundaries[i] <= v <= boundaries[i + 1]:
            jieqi_index = i
            break
    return _JIEQI_LIST_25[jieqi_index]


@lru_cache(maxsize=256)
def _new_year_ganzhi_indexes(year):
    index = 0
    for i in range(1900, year):
        index += 6 if calendar.isleap(i) else 5
    return index % 10, (10 + index) % 12


def _day_ganzhi(year, month, day):
    y_tiangan_index, y_dizhi_index = _new_year_ganzhi_indexes(year)
    base_tg = y_tiangan_index + 1 + day + _DAY_GANZHI_TIANGAN_OFFSETS[month - 1]
    base_dz = y_dizhi_index + 1 + day + _DAY_GANZHI_DIZHI_OFFSETS[month - 1]
    if calendar.isleap(year) and month > 2:
        day_tiangan_index = base_tg % 10 + 1
        day_dizhi_index = base_dz % 12 + 1
    else:
        day_tiangan_index = base_tg % 10
        day_dizhi_index = base_dz % 12
    return TIANGAN[day_tiangan_index - 1], DIZHI[day_dizhi_index - 1]


def _hour_dizhi(hour):
    x = 1 if hour in (23, 0) else hour + 2
    return DIZHI[((x - 1) // 2) % 12]
