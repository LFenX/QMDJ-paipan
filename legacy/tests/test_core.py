import datetime
import unittest

from samples import BOARDS, PALACES, boxes, info, rows
import spadigix_core as core


def board_key(chart):
    return f"{chart.yinyang_dun}{PALACES.index(chart.qiju) + 1}局-{chart.hour_ganzhi}"


def invalid_input(row):
    args = row["input"]
    if row["kind"] == "solar":
        return core.build_chart_from_solar(*args)
    if row["kind"] == "ganzhi":
        return core.build_chart_from_ganzhi(*args)
    # 旧界面会把闰月当普通月传进来。
    return core.build_chart_from_lunar_date(*args[:3], *args[4:])


class GoldenTests(unittest.TestCase):
    def check_chart(self, chart, row):
        self.assertEqual(chart.header_text, row["header"])
        self.assertEqual(chart.info_text, info(row))
        self.assertEqual(board_key(chart), row["board"])
        self.assertEqual(chart.output_boxes, boxes(row["board"]))

    def test_all_boards(self):
        seen = set()
        self.assertEqual(len(BOARDS), 1080)
        for term in core.SOLAR_TERMS:
            for yuan, day in (("上元", "甲子"), ("中元", "己巳"), ("下元", "甲戌")):
                for hour in core.SIXTY_GANZHI:
                    chart = core.build_chart_from_ganzhi("甲子", "丙寅", day, hour, term)
                    key = board_key(chart)
                    self.assertEqual(chart.yuanri, yuan)
                    self.assertEqual(chart.output_boxes, boxes(key), key)
                    seen.add(key)
        self.assertEqual(seen, BOARDS.keys())

    def test_solar_and_regular_lunar_dates(self):
        for filename in ("solar.jsonl", "leap_months.jsonl"):
            for row in rows(filename):
                with self.subTest(solar=row["solar"]):
                    solar = row["solar"]
                    chart = core.build_chart_from_solar(*solar)
                    self.check_chart(chart, row)
                    # ChartResult 没有农历字段，另核对标题所用的农历转换。
                    lunar = core.ZhDate.from_datetime(datetime.datetime(*solar[:3]))
                    self.assertEqual([lunar.lunar_year, lunar.lunar_month, lunar.lunar_day,
                                      lunar.leap_month], row["lunar"])
                    if not row["lunar"][3]:
                        other = core.build_chart_from_lunar_date(*row["lunar"][:3], *solar[3:])
                        self.assertEqual(chart, other)

    @unittest.expectedFailure
    def test_leap_months_by_lunar_input(self):
        # 先跑完全部日期再断言，避免 expectedFailure 在第一天就结束。
        mismatches = 0
        for row in rows("leap_months.jsonl"):
            try:
                chart = core.build_chart_from_lunar_date(*row["lunar"][:3], *row["solar"][3:])
            except TypeError:  # 普通月为小月时，zhdate 会拒绝闰月的三十。
                mismatches += 1
            else:
                mismatches += chart != core.build_chart_from_solar(*row["solar"])
        self.assertEqual(mismatches, 0)


def invalid_test(row):
    def test(self):
        with self.assertRaises((ValueError, TypeError, IndexError, KeyError), msg=row):
            invalid_input(row)

    # 逐例标记，避免旧版漏检的输入掩盖新回归。
    if row["input"] in (
        [2023, 1, 1, 24, 0], [2023, 1, 1, 23, 61], [1900, 1, 31, 23, 0],
        [2023, 6, 1, True, 0, 0], [2024, 2, 1, True, 0, 0], [2023, 2, 30, True, 0, 0],
        ["甲丑", "丙寅", "甲子", "甲子", "立春"],
    ):
        return unittest.expectedFailure(test)
    return test


for index, case in enumerate(rows("invalid.jsonl"), 1):
    setattr(GoldenTests, f"test_invalid_{case['kind']}_{index:02d}", invalid_test(case))
