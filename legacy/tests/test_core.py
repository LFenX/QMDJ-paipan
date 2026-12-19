import datetime
import unittest

from samples import BOARDS, PALACES, boxes, info, rows
import spadigix_core as core
import qmdj_paipan as qmdj


def board_key(chart):
    return f"{chart.yinyang_dun}{PALACES.index(chart.qiju) + 1}局-{chart.hour_ganzhi}"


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
        for row in rows("solar.jsonl"):
            with self.subTest(solar=row["solar"]):
                solar = row["solar"]
                chart = core.build_chart_from_solar(*solar)
                self.check_chart(chart, row)
                lunar = qmdj.solar_to_lunar(datetime.date(*solar[:3]))
                self.assertEqual([lunar[k] for k in ("year", "month", "day", "is_leap_month")], row["lunar"])
                if not row["lunar"][3]:
                    other = core.build_chart_from_lunar_date(*row["lunar"][:3], *solar[3:])
                    self.assertEqual(chart, other)

    def test_leap_months_by_lunar_input(self):
        dates = list(rows("leap_months.jsonl"))
        self.assertEqual(len(dates), 2166)
        self.assertEqual(len({tuple(row["lunar"][:2]) for row in dates}), 74)
        for row in dates:
            with self.subTest(lunar=row["lunar"]):
                year, month, day, leap = row["lunar"]
                chart = core.build_chart_from_lunar_date(year, month, day, *row["solar"][3:], is_leap_month=leap)
                self.check_chart(chart, row)
                self.assertEqual(chart, core.build_chart_from_solar(*row["solar"]))

    def test_invalid_inputs(self):
        for row in rows("invalid.jsonl"):
            args = row["input"]
            with self.subTest(row=row), self.assertRaises(qmdj.PaipanError):
                if row["kind"] == "solar":
                    core.build_chart_from_solar(*args)
                elif row["kind"] == "ganzhi":
                    core.build_chart_from_ganzhi(*args)
                else:
                    core.build_chart_from_lunar_date(*args[:3], *args[4:], is_leap_month=args[3])

    def test_leap_flag_is_boolean(self):
        for flag in (1, "否", None):
            with self.subTest(flag=flag), self.assertRaises(qmdj.PaipanError):
                core.build_chart_from_lunar_date(2025, 6, 8, 20, 0, is_leap_month=flag)
