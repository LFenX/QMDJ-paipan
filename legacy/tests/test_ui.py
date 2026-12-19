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

    @unittest.expectedFailure
    def test_lunar_now(self):
        row = next(row for row in rows("leap_months.jsonl") if row["solar"][:3] == [2025, 8, 1])
        fields = inputs(self.window, 2)
        fixed = SimpleNamespace(now=lambda: datetime.datetime(*row["solar"]))
        with patch.object(self.ui, "datetime", SimpleNamespace(datetime=fixed)):
            self.window.current_time_lunar_button_nongli.click()
        self.assertEqual([entry.input_text.text() for entry in fields], ["2025", "闰六", "初八", "20", "0"])
        self.check_display(row["board"], row["header"], info(row))
