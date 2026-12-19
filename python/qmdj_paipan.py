#!/usr/bin/env python3
"""温氏奇门遁甲（时家）排盘接口。单文件，只用 Python 3.9+ 标准库，复制走就能用。

作为模块：
    from qmdj_paipan import paipan_solar, paipan_lunar, paipan_ganzhi, paipan_now
    paipan_solar(2023, 11, 4, 15, 30)
    paipan_lunar(2025, 6, 8, 10, 0, is_leap_month=True)      # 闰六月初八
    paipan_ganzhi("癸卯", "壬戌", "丙寅", "丙申", "霜降")

命令行：
    python qmdj_paipan.py solar 2023 11 4 15 30
    python qmdj_paipan.py lunar 2025 6 8 10 --leap --json
    python qmdj_paipan.py ganzhi 癸卯 壬戌 丙寅 丙申 霜降
    python qmdj_paipan.py now

HTTP 服务（默认只监听本机）：
    python qmdj_paipan.py serve --port 8765
    GET  /api/paipan/solar?year=2023&month=11&day=4&hour=15&minute=30
    POST /api/paipan/lunar   {"year":2025,"month":6,"day":8,"hour":10,"is_leap_month":true}

返回结构见 docs/contract.md，排盘规则见 docs/rules.md。出错时抛 PaipanError，message 可直接给用户看。
"""
from __future__ import annotations

import datetime as _dt
import json
import sys
from functools import lru_cache
from urllib.parse import parse_qsl, urlsplit

__version__ = "1.0.0"
__all__ = [
    "PaipanError", "paipan_solar", "paipan_lunar", "paipan_ganzhi", "paipan_now",
    "solar_to_lunar", "lunar_to_solar", "leap_month", "lunar_month_days", "format_text",
]

STEMS = "甲乙丙丁戊己庚辛壬癸"
BRANCHES = "子丑寅卯辰巳午未申酉戌亥"
ZODIAC = "鼠牛虎兔龙蛇马羊猴鸡狗猪"
GANZHI = tuple(STEMS[i % 10] + BRANCHES[i % 12] for i in range(60))
# Calendar-year order, two per month; 夏至 (index 11) to 大雪 (index 22) is the 阴遁 half.
TERMS = (
    "小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
    "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至",
)
YUAN = ("上元", "中元", "下元")
# 定局: the 局 number for 上元/中元/下元 of each term.
JU = dict(zip(TERMS, (
    "285", "396", "852", "963", "174", "396", "417", "528", "417", "528", "639", "936",
    "825", "714", "258", "147", "936", "714", "693", "582", "693", "582", "471", "174",
)))

# Palaces are indexed 0-8 for 1-9 throughout.
PALACES = ("坎一", "坤二", "震三", "巽四", "中五", "乾六", "兑七", "艮八", "离九")
GRID = ((2, 1), (0, 2), (1, 0), (0, 0), (1, 1), (2, 2), (1, 2), (2, 0), (0, 1))
RING = (0, 7, 2, 3, 8, 1, 6, 5)  # clockwise, without the centre
RING_AT = {palace: i for i, palace in enumerate(RING)}
CENTRE, KUN = 4, 1
YIQI = ("甲子戊", "甲戌己", "甲申庚", "甲午辛", "甲辰壬", "甲寅癸", "丁", "丙", "乙")
GODS = ("值符", "螣蛇", "太阴", "六合", "白虎", "玄武", "九地", "九天")
STARS = ("天蓬", "天芮", "天冲", "天辅", "天禽", "天心", "天柱", "天任", "天英")
DOORS = ("休", "生", "伤", "杜", "景", "死", "惊", "开")  # in RING order

FIRST_YEAR, LAST_YEAR = 1900, 2100
_FIRST_SOLAR, _LAST_SOLAR = _dt.date(1900, 2, 1), _dt.date(2100, 12, 31)
_B32 = "0123456789abcdefghijklmnopqrstuv"
# One word per year from 1900, packed from data/calendar_1900_2100.json (the tests compare them):
# 24 days of the month on which the terms fall, MMDD of 正月初一, the leap month (0 none, a-c for 10-12),
# then each lunar month in order, 1 for 30 days and 0 for 29, the leap month right after its namesake.
_CALENDAR = """
    6k4j6l5k6l6m7n8n8n9o8n7m013180100101101101 6l4j6l5l6m6m8n8o8o9o8n8m02190010010101110
    6l5j6l6l6m7m8o8o8o9o8n8n02080101001010111 6l5k7m6l7m7m8o9o9o9o8n8n012950101001001101
    7l5k6l5k6l6m7n8n8n9o8n7m02160110100100110 6l4j6l5l6m6m8n8o8o9o8n8m02040110110010101
    6l5j6l6l6m6m8o8o8o9o8n8n012540110101010101 6l5k7m6l7m7m8o9o9o9o8n8n02130010101101010
    7l5k6l5k6l6m7n8n8n9o8n7m02020100110101101 6l4j6l5l6m6m8n8o8o9o8n8m012220100101011101
    6l5j6l6l6m6m8o8o8o9o8n8n02100010010101110 6l5k7m6l7m7m8o9o9o9o8n8n013061010010011011
    7l5k6l5k6l6m7n8n8n9o8m7m02180101001001101 6k4j6l5l6m6m8n8o8n9o8n8m02060110100100101
    6l4j6l5l6m6m8o8o8o9o8n8n012651101010100101 6l5k6m6l6m7m8o8o9o9o8n8n02140101101010100
    6l5k6l5k6l6m7n8n8n8o8m7m02030110101101010 6k4j6l5l6l6m8n8o8n9o8n8m012321001011011010
    6l4j6l5l6m6m8o8o8o9o8n8m02110100101011011 6l5k6m6l6m7m8o8o9o9o8n8n020170100100110111
    6l5k6l5k6l6m7n8n8n8o8m7m02200010010010111 6k4j6l5k6l6m8n8o8n9o8n7m02080101001001011
    6l4j6l5l6m6m8o8o8o9o8n8m012851011001001011 6l5j6l6l6m7m8o8o9o9o8n8n02160011010100101
    6l5k6l5k6l6m7n8n8n8o8m7m02050011011010100 6k4j6l5k6l6m8n8o8n9o8n7m012441010110110101
    6l4j6l5l6m6m8n8o8o9o8n8m02130001010110110 6l5j6l6l6m7m8o8o9o9o8n8n02020100101010111
    6l5k6l5k6l6m7n8n8n8n7m7m012320100100101111 6k4j6l5k6l6m7n8n8n9o8n7m02100010010010111
    6l4j6l5l6m6m8n8o8o9o8n8m013060110010010110 6l5j6l6l6m7m8o8o8o9o8n8n02170110101001010
    6l5k6l5k6l6l7n8n8n8n7m7m02060111010100101 6k4j6l5k6l6m7n8n8n9o8n7m012650110110101001
    6l4j6l5l6m6m8n8o8o9o8n8m02140010110101101 6l5j6l6l6m6m8o8o8o9o8n8n02040001010110110
    6l5k6l5k6l6l7n8n8n8n7m7m012431001001101110 6k4j6l5k6l6m7n8n8n9o8n7m02110100100101110
    6l4j6l5l6m6m8n8o8o9o8n8m013171100100101101 6l5j6l6l6m6m8o8o8o9o8n8n02190110010010101
    6l5k6l5k6l6l7n8n8n8n7m7m02080110101001010 6k4j6l5k6l6m7n8n8n9o8n7m012761101101001010
    6l4j6l5l6m6m8n8o8o9o8n8m02150101101010101 6l5j6l6l6m6m8o8o8o9o8n8n02050010101101010
    6l5k6l5k5l6l7n8n8n8n7m7m012541010101011011 6k4j6l5k6l6m7n8n8n8o8m7m02130001001011101
    6k4j6l5l6m6m8n8o8n9o8n8m02020100100101101 6l4j6l5l6m6m8o8o8o9o8n8n012221100100101011
    6l5k5l5k5l6l7n7n8n8n7m7m02100101010010101 5k4j6l5k6l6m7n8n8n8o8m7m012971011010010101
    6k4j6l5k6l6m8n8o8n9o8n8m02170011011001010 6l4j6l5l6m6m8o8o8o9o8n8m02060101101010101
    6l5k5l5k5l6l7n7n8n8n7m7m012750101010110101 5k4j6l5k6l6m7n8n8n8o8m7m02140010011011010
    6k4j6l5k6l6m8n8o8n9o8n7m02030101001011011 6l4j6l5l6m6m8n8o8o9o8n8m012430101001010111
    6l5k5k5k5l6l7n7n8n8n7m7m02120010100101011 5k4j6l5k6l6m7n8n8n8o8m7m013181010100101010
    6k4j6l5k6l6m7n8n8n9o8n7m02180111010010101 6l4j6l5l6m6m8n8o8o9o8n8m02080011010101010
    6l5j5k5k5l6l7n7n7n8n7m7m012861010110101010 5k4j6l5k6l6l7n8n8n8n7m7m02150101010110101
    6k4j6l5k6l6m7n8n8n9o8n7m02050010010110110 6l4j6l5l6m6m8n8o8o9o8n8m012541010010101110
    6l5j5k5k5l6l7n7n7n8n7m7m02130101001010111 5k4j6l5k6l6l7n8n8n8n7m7m02020010100100110
    6k4j6l5k6l6m7n8n8n9o8n7m012131110100100110 6l4j6l5l6m6m8n8o8o9o8n8m02090110110010101
    6l5j5k5k5l5l7n7n7n8n7m7m013070101101010101 5k4j6l5k6l6l7n8n8n8n7m7m02170010101101010
    6k4j6l5k6l6m7n8n8n9o8n7m02060100101101101 6l4j6l5l6m6m8n8o8o9o8n8m012750100101011101
    6l5j5k5k5l5l7n7n7n8n7m7m02150010010101101 5k4j6l5k5l6l7n8n8n8n7m7m02030101001001101
    6k4j6l5k6l6m7n8n8n9o8n7m012341101001001101 6l4j6l5l6m6m8n8o8n9o8n8m02110110100100101
    6l5j5k4k5l5l7n7n7n8n7m7m013181101010100101 5k4j6l5k5l6l7n7n8n8n7m7m02180101101010100
    6k4j6l5k6l6m7n8n8n8o8n7m02070101101101010 6k4j6l5l6l6m8n8o8n9o8n8m012861001011011010
    6l5j5k4k5l5l7n7n7n8n7m7m02160100101011011 5k4j6l5k5l6l7n7n8n8n7m7m02050010010011011
    6k4j6l5k6l6m7n8n8n8o8m7m012541010010010111 6k4j6l5k6l6m8n8o8n9o8n8m02130101001001011
    6l4j5k4k5l5l7m7n7n8n7m7m0202a1011001001011 5k4j5l5k5l6l7n7n8n8n7m7m02200011010100101
    5k4j6l5k6l6m7n8n8n8o8m7m02090011011010100 6k4j6l5k6l6m7n8o8n9o8n7m012961010110110100
    6l4j5k4k5l5l7m7n7n8n7m7l02170101010110110 5k4j5k5k5l6l7n7n7n8n7m7m02060100101010111
    5k4j6l5k6l6l7n8n8n8o8m7m012750100100101111 6k4j6l5k6l6m7n8n8n9o8n7m02150010010010111
    6l4j5k4k5l5l7m7n7n8n7m7l02040011001001011 5k4i5k5k5l6l7n7n7n8n7m7m012330110101001010
    5k4j6l5k6l6l7n8n8n8n7m7m02100111010100101 6k4j6l5k6l6m7n8n8n9o8n7m013180110101100101
    6l4j5k4k5l5l7m7n7n8n7m7l02190010110101100 5k4i5k5k5l5l7n7n7n8n7m7m02070101010110110
    5k4j6l5k6l6l7n8n8n8n7m7m012851001001101101 6k4j6l5k6l6m7n8n8n9o8n7m02160100100101110
    6l4j5k4k5l5l7m7n7n8n7m7l02050110010010110 5k4i5k5k5l5l7n7n7n8n7m7m012441101010010101
    5k4j6l5k6l6l7n8n8n8n7m7m02120110101001010 6k4j6l5k6l6m7n8n8n9o8n7m02010110110100101
    6l4j5k4k5l5l7m7n7n8n7m7l012220101101010101 5k4i5k5k5l5l7n7n7n8n7m7m02090010101101010
    5k4j6l5k5l6l7n7n8n8n7m7m012971010101011011 6k4j6l5k6l6m7n8n8n9o8n7m02180001001011101
    6l4j5k4k5l5l7m7n7m8n7m7l02070100100101101 5k4i5k4k5l5l7n7n7n8n7m7m012651100100101011
    5k4j6l5k5l6l7n7n8n8n7m7m02140101010010101 6k4j6l5k6l6m7n8n8n8o8n7m02030101101001010
    6l4j5k4k5k5l7m7n7m8n7m7l012341011010101010 5k4i5k4k5l5l7m7n7n8n7m7m02100101011010101
    5k4j6l5k5l6l7n7n8n8n7m7m013190101010110101 6k4j6l5k6l6m7n8n8n8o8m7m02190010010111010
    6k4j5k4j5k5l7m7n7m8n7m7l02080101001011011 5k3i5k4k5l5l7m7n7n8n7m7m012860101001010111
    5k4j5l5k5l6l7n7n8n8n7m7m02160010100101011 5k4j6l5k6l6l7n8n8n8o8m7m02050101010010011
    6k4j5k4j5k5l6m7m7m8n7m7l012540111010010101 5k3i5k4k5l5l7m7n7n8n7m7l02120011010101010
    5k4j5k5k5l6l7n7n7n8n7m7m02010101011010101 5k4j6l5k6l6l7n8n8n8o8m7m012220100110110101
    6k4j5k4j5k5l6m7m7m8n7m6l02100010010110110 5k3i5k4k5l5l7m7n7n8n7m7l012961010010101110
    5k4i5k5k5l5l7n7n7n8n7m7m02170101001001110 5k4j6l5k6l6l7n8n8n8n7m7m02060110100100110
    6k4j5k4j5k5l6m7m7m8n7m6l012651110100100110 5k3i5k4k5l5l7m7n7n8n7m7l02130110101010011
    5k4i5k5k5l5l7n7n7n8n7m7m02030010110101010 5k4j6l5k6l6l7n8n8n8n7m7m012330110101101010
    6k4j5k4j5k5l6m7m7m8n7m6l02110100101101101 5k3i5k4k5l5l7m7n7n8n7m7l0131b0100101011101
    5k4i5k5k5l5l7n7n7n8n7m7m02190010010101101 5k4j6l5k5l6l7n7n8n8n7m7m02080101001001101
    6k4j5k4j5k5l6m7m7m8n7m6l012861101001001011 5k3i5k4k5l5l7m7n7n8n7m7l02150110100100101
    5k4i5k5k5l5l7n7n7n8n7m7m02040110101010010 5k4j6l5k5l6l7n7n8n8n7m7m012451101101010100
    6k4j5k4j5k5l6m7m7m8n7m6l02120101101011010 5k3i5k4k5k5l7m7n7m8n7m7l02010010101101101
    5k4i5k4k5l5l7n7n7n8n7m7m012220100101011011 5k4j6l5k5l6l7n7n8n8n7m7m02100010010011011
    6k4j5k4j5k5l6m7m7m7n7m6l013071010010010111 5k3i5k4j5k5l7m7n7m8n7m7l02170101001001011
    5k4i5k4k5l5l7m7n7n8n7m7m02060101010100101 5k4j6l5k5l6l7n7n8n8n7m7m012651011010100101
    6k4j5k4j5k5k6m7m7m7n7l6l02140011011010010 5j3i5k4j5k5l6m7m7m8n7m7l02020101011011010
    5k3i5k4k5l5l7m7n7n8n7m7m012330101010110110 5k4j5k5k5l6l7n7n7n8n7m7m02110100100110111
    5k4j5k4j5k5k6m7m7m7n7l6l020180100100101111 5j3i5k4j5k5l6m7m7m8n7m7l02190010010010111
    5k3i5k4k5l5l7m7n7n8n7m7m02080011001001011 5k4j5k5k5l5l7n7n7n8n7m7m012860110101001010
    5k4j5k4j5k5k6m7m7m7n7l6l02150111010100101 5j3i5k4j5k5l6m7m7m8n7m6l02040011010101010
    5k3i5k4k5l5l7m7n7n8n7m7l012441010101101100 5k4j5k5k5l5l7n7n7n8n7m7m02120101010101110
    5k4j5k4j5k5k6m7m7m7m6l6l02020100100101110 5j3i5k4j5k5l6m7m7m8n7m6l012131100100101110
    5k3i5k4k5l5l7m7n7n8n7m7l02090110010010110 5k4i5k5k5l5l7n7n7n8n7m7m012971101010010101
    5k4j5k4j5k5k6m7m7m7m6l6l02170110101001010 5j3i5k4j5k5l6m7m7m8n7m6l02050110110100101
    5k3i5k4k5l5l7m7n7n8n7m7l012650101101010101 5k4i5k5k5l5l7n7n7n8n7m7m02140010101101010
    5k4j5k4j4k5k6m6m7m7m6l6l02030101001101101 5j3i5k4j5k5l6m7m7m8n7m6l012340101001011101
    5k3i5k4k5k5l7m7n7m8n7m7l02110010100101101 5k4i5k5k5l5l7n7n7n8n7m7m013181010100101011
    5k4j5k4j4k5k6m6m7m7m6l6l02190101010010101 5j3i5k4j5k5l6m7m7m7n7m6l02070101101001010
    5k3i5k4k5k5l7m7n7m8n7m7l012761011010101010 5k4i5k4k5l5l7m7n7n8n7m7m02150101011010101
    5k4j5k4j4k5k6m6m7m7m6l6l02050010101011010 5j3i5k4j5k5l6m7m7m7n7m6l012441010010111010
    5k3i5k4j5k5l6m7n7m8n7m7l02120101001011011 5k4i5k4k5l5l7m7n7n8n7m7m02020010100101011
    5k4j5k4j4k5k6m6m7m7m6l6l012231010100100111 5j3i5k4j5k5k6m7m7m7n7l6l02090011010010011
    5k3i5k4j5k5l6m7m7m8n7m7l012970111001010011 5k3i5k4k5l5l7m7n7n8n7m7m02170011010101010
    5k4j4j4j4k5k6m6m6m7m6l6l02060101011010101 4j3i5k4j5k5k6m7m7m7n7l6l012650100110110101
    5j3i5k4j5k5l6m7m7m8n7m7l02140010010110110 5k3i5k4k5l5l7m7n7n8n7m7m02030101001010111
    5k4j4j4j4k4k6m6m6m7m6l6l012440101001001110 4j3i5k4j5k5k6m7m7m7n7l6l02100110100010110
    5j3i5k4j5k5l6m7m7m8n7m6l013081110100100110 5k3i5k4k5l5l7m7n7n8n7m7l02180110101010010
    5k4j4j4j4k4k6m6m6m7m6l6l02070110110101010 4j3i5k4j5k5k6m7m7m7m6l6l012760110101101010
    5j3i5k4j5k5l6m7m7m8n7m6l02150010101101101 5k3i5k4k5l5l7m7n7n8n7m7l02050010010101110
    5k4i4j4j4k4k6m6m6m7m6l6l012541010010011101 4j3i5k4j5k5k6m6m7m7m6l6l02120101000101101
    5j3i5k4j5k5l6m7m7m8n7m6l02010110100010101 5k3i5k4k5l5l7m7n7n8n7m7l012121101100100101
    5k4i5k5k5l5l7n7n7n8n7m7m02090110101010010
""".split()

_DIGITS = "〇一二三四五六七八九"
_MONTH_NAMES = ("正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")
_DAY_NAMES = tuple(
    [f"初{c}" for c in "一二三四五六七八九十"]
    + [f"十{c}" for c in "一二三四五六七八九"] + ["二十"]
    + [f"廿{c}" for c in "一二三四五六七八九"] + ["三十"]
)


class PaipanError(ValueError):
    """输入有误。`code` 给程序判断，`message` 给用户看。"""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


# ---- 历法 ----

@lru_cache(maxsize=None)
def _year(year: int):
    word = _CALENDAR[year - FIRST_YEAR]
    terms = tuple(_dt.date(year, i // 2 + 1, _B32.index(c)) for i, c in enumerate(word[:24]))
    new_year = _dt.date(year, int(word[24:26]), int(word[26:28]))
    leap = int(word[28], 16)
    months = []
    for i, big in enumerate(word[29:]):
        number = i + 1 if not leap or i < leap else i
        months.append((number, bool(leap) and i == leap, 29 + int(big)))
    return terms, new_year, leap, tuple(months)


def _integer(name: str, value) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise PaipanError("bad_request", f"{name}必须是整数")
    return value


def _clock(hour, minute) -> None:
    if not 0 <= _integer("时", hour) <= 23:
        raise PaipanError("invalid_date", "小时应在 0 到 23 之间")
    if not 0 <= _integer("分", minute) <= 59:
        raise PaipanError("invalid_date", "分钟应在 0 到 59 之间")


def leap_month(year: int) -> int:
    """该农历年闰几月，没有闰月返回 0。"""
    if not FIRST_YEAR <= _integer("年", year) <= LAST_YEAR:
        raise PaipanError("out_of_range", f"农历年份应在 {FIRST_YEAR} 到 {LAST_YEAR} 之间")
    return _year(year)[2]


def lunar_month_days(year: int, month: int, is_leap_month: bool = False) -> int:
    """该农历月有几天（29 或 30）。"""
    leap = leap_month(year)
    if not 1 <= _integer("月", month) <= 12:
        raise PaipanError("invalid_date", "农历月份应在 1 到 12 之间")
    if not isinstance(is_leap_month, bool):
        raise PaipanError("bad_request", "是否闰月必须是布尔值")
    if is_leap_month and month != leap:
        had = f"闰的是{_MONTH_NAMES[leap - 1]}月" if leap else "没有闰月"
        raise PaipanError("not_leap_month", f"{year}年{had}，没有闰{_MONTH_NAMES[month - 1]}月")
    return next(days for number, is_leap, days in _year(year)[3] if (number, is_leap) == (month, is_leap_month))


def lunar_to_solar(year: int, month: int, day: int, is_leap_month: bool = False) -> _dt.date:
    days = lunar_month_days(year, month, is_leap_month)
    if not 1 <= _integer("日", day) <= 30:
        raise PaipanError("invalid_date", "农历日期应在初一到三十之间")
    if day > days:
        name = ("闰" if is_leap_month else "") + _MONTH_NAMES[month - 1]
        raise PaipanError("invalid_date", f"{year}年{name}月是小月，没有三十")
    _, date, _, months = _year(year)
    for number, is_leap, length in months:
        if (number, is_leap) == (month, is_leap_month):
            break
        date += _dt.timedelta(length)
    date += _dt.timedelta(day - 1)
    if date > _LAST_SOLAR:
        raise PaipanError("out_of_range", f"超出支持范围，最晚到公历 {_LAST_SOLAR}")
    return date


def solar_to_lunar(date: _dt.date) -> dict:
    if not _year(FIRST_YEAR)[1] <= date <= _LAST_SOLAR:
        raise PaipanError("out_of_range", f"日期应在 {_year(FIRST_YEAR)[1]} 到 {_LAST_SOLAR} 之间")
    year = date.year if date >= _year(date.year)[1] else date.year - 1
    _, start, _, months = _year(year)
    left = (date - start).days
    for number, is_leap, length in months:
        if left < length:
            break
        left -= length
    digits = "".join(_DIGITS[int(c)] for c in str(year))
    return {
        "year": year, "month": number, "day": left + 1, "is_leap_month": is_leap,
        "text": f"{digits}年{'闰' if is_leap else ''}{_MONTH_NAMES[number - 1]}月{_DAY_NAMES[left]}",
        "zodiac": ZODIAC[(year - 4) % 12],
    }


def _pillars(date: _dt.date, hour: int):
    terms = _year(date.year)[0]
    # A term counts from the start of its day, as the original program judges every date at 23:59.
    index = sum(1 for day in terms if day <= date) - 1
    jieqi = TERMS[index]  # -1, before 小寒, wraps to last year's 冬至
    year = date.year if index >= 2 else date.year - 1
    month = (index // 2 - 1) % 12  # 0 is 寅月, which 立春 opens
    year_stem = (year - 4) % 10
    day = (date.toordinal() + 14) % 60  # 23:00 is 子时 but does not start a new day here
    hour_branch = (hour + 1) // 2 % 12
    return (
        GANZHI[(year - 4) % 60],
        STEMS[(year_stem * 2 + 2 + month) % 10] + BRANCHES[(month + 2) % 12],
        GANZHI[day],
        STEMS[(day % 10 * 2 + hour_branch) % 10] + BRANCHES[hour_branch],
    ), jieqi


# ---- 布盘 ----

def _lodged(palace: int) -> int:
    return KUN if palace == CENTRE else palace


@lru_cache(maxsize=1080)
def _board(yang: bool, ju: int, hour_index: int) -> dict:
    step = 1 if yang else -1
    earth = [""] * 9
    for i, item in enumerate(YIQI):
        earth[(ju - 1 + step * i) % 9] = item
    plates = [(item,) for item in earth]
    plates[KUN] = (earth[KUN], earth[CENTRE])

    xun, elapsed = divmod(hour_index, 10)
    lead = earth.index(YIQI[xun])
    stem = STEMS[hour_index % 10]
    target = lead if stem == "甲" else next(i for i, item in enumerate(earth) if item[-1] == stem)

    source_at, target_at = RING_AT[_lodged(lead)], RING_AT[_lodged(target)]
    # 值使 counts from the real palace of 旬首, the centre included; only its landing is lodged in 坤二.
    door_palace = _lodged((lead + step * elapsed) % 9)
    door_at = RING_AT[door_palace]

    cells = [
        {"number": i + 1, "palace": name, "row": GRID[i][0], "col": GRID[i][1], "god": "", "door": "",
         "is_zhishi": i == door_palace, "star": "", "earth": plates[i] if i == KUN else (earth[i],), "heaven": ()}
        for i, name in enumerate(PALACES)
    ]
    for i in range(8):
        cell = cells[RING[(target_at + i) % 8]]
        cell["god"] = GODS[i if yang else -i % 8]
        cell["heaven"] = plates[RING[(source_at + i) % 8]]
        cells[RING[(door_at + i) % 8]]["door"] = DOORS[(source_at + i) % 8]
    for i in range(9):
        cells[(target + i) % 9]["star"] = STARS[(lead + i) % 9]
    return {
        "xunshou": YIQI[xun],
        "zhifu": {"star": STARS[lead], "palace": PALACES[target]},
        "zhishi": {"door": DOORS[source_at], "palace": PALACES[door_palace]},
        "palaces": cells,
    }


def _chart(pillars, jieqi: str, year_note: str, solar, lunar) -> dict:
    yuan = GANZHI.index(pillars[2]) // 5 % 3
    yang = not TERMS.index("夏至") <= TERMS.index(jieqi) <= TERMS.index("大雪")
    dun = "阳遁" if yang else "阴遁"
    ju = int(JU[jieqi][yuan])
    board = _board(yang, ju, GANZHI.index(pillars[3]))
    year, month, day, hour = pillars
    return {
        "board_key": f"{dun}{ju}局-{hour}",
        "header": f"{year}年{year_note} {month}月 {day}日 {hour}时 {jieqi} {dun} {YUAN[yuan]}日",
        "pillars": {"year": year, "month": month, "day": day, "hour": hour},
        "jieqi": jieqi, "dun": dun, "yuan": YUAN[yuan],
        "ju": {"number": ju, "palace": PALACES[ju - 1]},
        "xunshou": board["xunshou"],
        "zhifu": dict(board["zhifu"]),
        "zhishi": dict(board["zhishi"]),
        "solar": solar,
        "lunar": lunar,
        # The board is cached, so callers get their own copies.
        "palaces": [{**cell, "earth": list(cell["earth"]), "heaven": list(cell["heaven"])} for cell in board["palaces"]],
    }


def _chart_for_date(date: _dt.date, hour: int, minute: int) -> dict:
    pillars, jieqi = _pillars(date, hour)
    lunar = solar_to_lunar(date)
    leap_year = date.year % 4 == 0 and (date.year % 100 != 0 or date.year % 400 == 0)
    note = f"(属{lunar['zodiac']},{'闰年' if leap_year else '平年'})"
    solar = {"year": date.year, "month": date.month, "day": date.day, "hour": hour, "minute": minute}
    return _chart(pillars, jieqi, note, solar, lunar)


# ---- 对外接口 ----

def paipan_solar(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> dict:
    """公历排盘，1900-02-01 至 2100-12-31。"""
    for name, value in (("年", year), ("月", month), ("日", day)):
        _integer(name, value)
    if not FIRST_YEAR <= year <= LAST_YEAR:
        raise PaipanError("out_of_range", f"公历日期应在 {_FIRST_SOLAR} 到 {_LAST_SOLAR} 之间")
    if not 1 <= month <= 12:
        raise PaipanError("invalid_date", "公历月份应在 1 到 12 之间")
    try:
        date = _dt.date(year, month, day)
    except (ValueError, OverflowError):
        raise PaipanError("invalid_date", f"{year}年{month}月没有{day}日") from None
    _clock(hour, minute)
    if date < _FIRST_SOLAR:
        raise PaipanError("out_of_range", f"公历日期应在 {_FIRST_SOLAR} 到 {_LAST_SOLAR} 之间")
    return _chart_for_date(date, hour, minute)


def paipan_lunar(year: int, month: int, day: int, hour: int = 0, minute: int = 0, is_leap_month: bool = False) -> dict:
    """农历排盘。闰月传 is_leap_month=True，月份写它所闰的那个月。"""
    date = lunar_to_solar(year, month, day, is_leap_month)
    _clock(hour, minute)
    return _chart_for_date(date, hour, minute)


def paipan_ganzhi(year: str, month: str, day: str, hour: str, jieqi: str) -> dict:
    """四柱加节气直接排盘。与原程序一样，不检查四柱之间是否自洽。"""
    for name, value in (("年", year), ("月", month), ("日", day), ("时", hour)):
        if value not in GANZHI:
            raise PaipanError("invalid_ganzhi", f"{name}柱“{value}”不在六十甲子里")
    if jieqi not in TERMS:
        raise PaipanError("invalid_jieqi", f"“{jieqi}”不是二十四节气")
    return _chart((year, month, day, hour), jieqi, "", None, None)


def paipan_now(now: _dt.datetime | None = None) -> dict:
    """按本机当前时间排盘。"""
    now = now or _dt.datetime.now()
    return paipan_solar(now.year, now.month, now.day, now.hour, now.minute)


def format_text(chart: dict) -> str:
    """终端里看的九宫盘。"""
    def width(text):
        return sum(1 if ord(c) < 0x2E80 else 2 for c in text)

    rows = [[None] * 3 for _ in range(3)]
    for cell in chart["palaces"]:
        door = cell["door"] + ("(使)" if cell["is_zhishi"] else "")
        heaven, earth = "/".join(cell["heaven"]), "/".join(cell["earth"])
        rows[cell["row"]][cell["col"]] = (
            f"{cell['god']} {cell['star']}".strip(),
            f"{heaven} + {earth}" if heaven else earth,
            f"{door} {cell['palace']}".strip(),
        )
    size = 1 + max(width(line) for row in rows for cell in row for line in cell)
    rule = "+" + ("-" * (size + 1) + "+") * 3
    lines = [chart["header"]]
    if chart["lunar"]:
        lines.append(f"农历 {chart['lunar']['text']}")
    lines.append(
        f"{chart['dun']}{chart['ju']['number']}局（{chart['ju']['palace']}） 旬首 {chart['xunshou']}"
        f" 值符 {chart['zhifu']['star']} 值使 {chart['zhishi']['door']}门"
    )
    for row in rows:
        lines.append(rule)
        for i in range(3):
            lines.append("|" + "|".join(" " + cell[i] + " " * (size - width(cell[i])) for cell in row) + "|")
    return "\n".join(lines + [rule])


# ---- HTTP ----

_DATE = {"year": int, "month": int, "day": int, "hour": int, "minute": int}
_ROUTES = {  # name: (function, accepted fields, how many of the first ones are required)
    "solar": (paipan_solar, _DATE, 3),
    "lunar": (paipan_lunar, {**_DATE, "is_leap_month": bool}, 3),
    "ganzhi": (paipan_ganzhi, {"year": str, "month": str, "day": str, "hour": str, "jieqi": str}, 5),
    "now": (paipan_now, {}, 0),
}
_PREFIX = "/api/paipan/"
_MAX_BODY = 16 * 1024


def _from_query(name: str, kind, text: str):
    if kind is int:
        try:
            return int(text)
        except ValueError:
            raise PaipanError("bad_request", f"{name} 必须是整数") from None
    if kind is bool:
        if text.lower() not in ("true", "false", "1", "0"):
            raise PaipanError("bad_request", f"{name} 必须是 true 或 false")
        return text.lower() in ("true", "1")
    return text


def _arguments(method: str, query: dict, body: bytes, fields: dict, required: int) -> dict:
    if method == "GET":
        values = {name: _from_query(name, fields[name], text) if name in fields else text for name, text in query.items()}
    else:
        try:
            values = json.loads(body or b"{}")
        except (ValueError, RecursionError):
            raise PaipanError("bad_request", "请求体不是合法的 JSON") from None
        if not isinstance(values, dict):
            raise PaipanError("bad_request", "请求体必须是 JSON 对象")
    unknown = [name for name in values if name not in fields]
    if unknown:
        raise PaipanError("bad_request", "不认识的参数：" + "、".join(unknown))
    missing = [name for name in list(fields)[:required] if name not in values]
    if missing:
        raise PaipanError("bad_request", "缺少参数：" + "、".join(missing))
    return values


def handle_request(method: str, target: str, body: bytes = b"") -> tuple[int, dict]:
    """处理一次请求，返回 (状态码, JSON 对象)。想接进别的 Web 框架时直接调用它。"""
    url = urlsplit(target)
    query = dict(parse_qsl(url.query, keep_blank_values=True))
    try:
        if method == "GET" and url.path == "/health":
            return 200, {"ok": True, "version": __version__}
        if method == "GET" and url.path == "/api/calendar/leap-month":
            year = _from_query("year", int, query.get("year", ""))
            return 200, {"year": year, "leap_month": leap_month(year)}
        route = _ROUTES.get(url.path[len(_PREFIX):]) if url.path.startswith(_PREFIX) else None
        if route is None:
            return 404, {"error": {"code": "not_found", "message": "没有这个接口"}}
        call, fields, required = route
        return 200, call(**_arguments(method, query, body, fields, required))
    except PaipanError as error:
        return 400, {"error": {"code": error.code, "message": error.message}}


def make_server(host: str = "127.0.0.1", port: int = 8765):
    """创建 HTTP 服务但不启动。"""
    # Imported here because it takes most of the load time, which the desktop client would pay at every start.
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class Handler(BaseHTTPRequestHandler):
        server_version = f"qmdj-paipan/{__version__}"
        protocol_version = "HTTP/1.1"
        timeout = 30

        def _reply(self, status: int, payload: dict) -> None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            self._reply(*handle_request("GET", self.path))

        def do_POST(self) -> None:
            length = self.headers.get("Content-Length", "")
            if not length.isdecimal() or int(length) > _MAX_BODY:
                self.close_connection = True  # the unread body would be taken for the next request
                self._reply(400, {"error": {"code": "bad_request", "message": "请求体缺少长度或超过 16 KB"}})
                return
            self._reply(*handle_request("POST", self.path, self.rfile.read(int(length))))

        def log_message(self, format: str, *args) -> None:
            pass  # request lines carry birth dates

    return ThreadingHTTPServer((host, port), Handler)


def serve(host: str = "127.0.0.1", port: int = 8765) -> None:
    with make_server(host, port) as server:
        print(f"排盘接口已启动：http://{host}:{server.server_address[1]}（Ctrl+C 停止）", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main(argv: list[str] | None = None) -> int:
    import argparse

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="温氏奇门遁甲排盘")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, text in (("solar", "公历"), ("lunar", "农历")):
        command = sub.add_parser(name, help=f"{text}排盘")
        for field in ("year", "month", "day"):
            command.add_argument(field, type=int)
        command.add_argument("hour", type=int, nargs="?", default=0)
        command.add_argument("minute", type=int, nargs="?", default=0)
        if name == "lunar":
            command.add_argument("--leap", action="store_true", help="闰月")
    command = sub.add_parser("ganzhi", help="四柱加节气排盘")
    for field in ("year", "month", "day", "hour", "jieqi"):
        command.add_argument(field)
    sub.add_parser("now", help="当前时间排盘")
    for command in list(sub.choices.values()):
        command.add_argument("--json", action="store_true", help="输出 JSON")
    command = sub.add_parser("serve", help="启动 HTTP 接口")
    command.add_argument("--host", default="127.0.0.1")
    command.add_argument("--port", type=int, default=8765)
    args = parser.parse_args(argv)
    try:
        if args.command == "serve":
            serve(args.host, args.port)
            return 0
        if args.command == "solar":
            chart = paipan_solar(args.year, args.month, args.day, args.hour, args.minute)
        elif args.command == "lunar":
            chart = paipan_lunar(args.year, args.month, args.day, args.hour, args.minute, args.leap)
        elif args.command == "ganzhi":
            chart = paipan_ganzhi(args.year, args.month, args.day, args.hour, args.jieqi)
        else:
            chart = paipan_now()
    except PaipanError as error:
        print(error.message, file=sys.stderr)
        return 2
    print(json.dumps(chart, ensure_ascii=False, indent=2) if args.json else format_text(chart))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
