import datetime
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from samples import boxes, info, rows
from ui_helpers import client, fill, inputs


def read_boxes(window):
    return {name: widget.toPlainText() if hasattr(widget, "toPlainText") else widget.text()
            for name, widget in window.output_boxes.items()}


class WidgetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app, cls.ui, cls.window = cls.enterClassContext(client())
        cls.warnings = []
        cls.window._show_warning = lambda text, *args: cls.warnings.append(text)

    def setUp(self):
        self.window.clear_button.click()
        self.warnings.clear()

    def check_display(self, key, header, message):
        self.window.show_info_button.click()
        self.app.processEvents()
        self.assertEqual(self.warnings, [])
        self.assertEqual(self.window.lunar_output1.text(), header)
        self.assertEqual(self.window.info_label.text(), message)
        actual = read_boxes(self.window)
        self.assertEqual(len(actual), 50)
        self.assertEqual(actual, boxes(key))

    def test_three_modes(self):
        cases = {
            (2023, 11, 7, 21, 26): ("九", "廿四"),
            (2024, 2, 4, 2, 58): ("十二", "廿五"),
        }
        samples = [row for row in rows("solar.jsonl") if tuple(row["solar"]) in cases]
        self.assertEqual(len(samples), len(cases))
        for row in samples:
            solar, header, key = row["solar"], row["header"], row["board"]
            fill(self.window, 0, solar)
            self.check_display(key, header, info(row))

            fields = header.strip().split("\t")
            pillars = [s[:2] for s in fields[:4]]
            fill(self.window, 1, [*pillars, fields[4]])
            fields[0] = pillars[0] + "年"
            self.check_display(key, " " + "\t".join(fields), "你输入的时间是：" + "".join(fields[:5]))

            fill(self.window, 2, [row["lunar"][0], *cases[tuple(solar)], *solar[3:]])
            self.check_display(key, header, info(row))

    def test_lunar_now(self):
        fields = inputs(self.window, 2)
        for row in rows("leap_months.jsonl"):
            with self.subTest(lunar=row["lunar"]):
                now = datetime.datetime(*row["solar"])
                fixed = SimpleNamespace(now=lambda: now)
                with patch.object(self.ui, "datetime", SimpleNamespace(datetime=fixed)):
                    self.window.current_time_lunar_button_nongli.click()
                values = [entry.input_text.text() for entry in fields]
                self.assertEqual([entry.combo_box.currentText() for entry in fields], values)
                self.assertTrue(values[1].startswith("闰"))
                if row["solar"][:3] == [2025, 8, 1]:
                    self.assertEqual(values, ["2025", "闰六", "初八", "20", "0"])
                self.check_display(row["board"], row["header"], info(row))

    def test_lunar_dropdowns_by_year(self):
        year, month, day, *_ = inputs(self.window, 2)
        expected = {}
        for row in rows("leap_months.jsonl"):
            y, m, d, _ = row["lunar"]
            expected[y] = (m, d)
        names = ("一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")
        self.assertEqual(year.combo_box.itemText(year.combo_box.count() - 1), "2100")
        for y in range(1900, 2101):
            with self.subTest(year=y):
                year.input_text.setText(str(y))
                options = list(names)
                if y in expected:
                    m, days = expected[y]
                    options.insert(m, "闰" + names[m - 1])
                combo = month.combo_box
                self.assertEqual([combo.itemText(i) for i in range(combo.count())], options)
                if y in expected:
                    combo.setCurrentIndex(m)
                    self.assertEqual(month.input_text.text(), options[m])
                    self.assertEqual(day.combo_box.count(), days)

    def test_day_limits_and_manual_input(self):
        year, month, day, *_ = inputs(self.window, 2)
        fill(self.window, 2, (2023, "二", "三十", 8, 0))
        self.assertEqual(day.combo_box.count(), 30)
        month.right_arrow_button.click()
        self.assertEqual(month.input_text.text(), "闰二")
        self.assertEqual(day.combo_box.count(), 29)
        self.assertEqual(day.input_text.text(), "三十")
        self.window.show_info_button.click()
        self.assertIn("小月", self.warnings.pop())
        year.input_text.setText("2024")
        self.assertEqual(month.combo_box.findText("闰二"), -1)
        self.window.show_info_button.click()
        self.assertIn("没有闰月", self.warnings.pop())
        fill(self.window, 2, (2100, "十二", "初一", 23, 9))
        self.assertEqual(day.combo_box.count(), 1)
        row = next(r for r in rows("solar.jsonl") if r["solar"] == [2100, 12, 31, 23, 9])
        self.check_display(row["board"], row["header"], info(row))

        year, month, day, *_ = inputs(self.window, 0)
        fill(self.window, 0, (2024, 2, 29, 16, 19))
        self.assertEqual(day.combo_box.count(), 29)
        year.input_text.setText("2023")
        self.assertEqual(day.combo_box.count(), 28)
        month.input_text.setText("4")
        self.assertEqual(day.combo_box.count(), 30)
        year.input_text.setText("1900")
        self.assertEqual(month.combo_box.findText("1"), -1)

    def test_rejected_input_keeps_the_previous_chart(self):
        for mode, valid, invalid in (
            (0, (2024, 2, 29, 16, 19), (
                ("abc", 1, 1, 0, 0), ("abc2024", 1, 1, 0, 0), (2023, "abc", 1, 0, 0),
                (2023, 2, 29, 1, 0), (2023, 1, 1, 0, 60), (1900, 1, 31, 0, 0),
            )),
            (2, (2025, "闰六", "初八", 20, 0), (
                (2023, "一", "三十", 0, 0), (2024, "闰二", "初一", 0, 0),
                (2025, "闰闰六", "初八", 0, 0), (2100, "十二", "初二", 0, 0),
            )),
        ):
            fill(self.window, mode, valid)
            self.window.show_info_button.click()
            previous = read_boxes(self.window)
            self.assertEqual(self.warnings, [])
            self.assertTrue(self.window.lunar_output1.text())
            for date in invalid:
                with self.subTest(date=date):
                    fill(self.window, mode, date)
                    self.window.show_info_button.click()
                    self.assertEqual(len(self.warnings), 1)
                    self.assertRegex(self.warnings.pop(), "[一-龥]")
                    self.assertEqual(read_boxes(self.window), previous)
