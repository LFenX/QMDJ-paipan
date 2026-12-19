import json
import subprocess
import sys
import unittest
from pathlib import Path

import qmdj_paipan as q
import qmdj_steps as s

ROOT = Path(__file__).resolve().parent.parent
BOARDS = json.loads((ROOT / "golden/boards.json").read_text("utf-8"))


def plain(cell):
    god, door = cell["god"] or {"text": ""}, cell["door"] or {"text": "", "is_zhishi": False}
    return {
        "palace": cell["palace"], "god": god["text"], "door": door["text"], "is_zhishi": door["is_zhishi"],
        "star": cell["star"]["text"], "earth": [i["text"] for i in cell["earth"]], "heaven": [i["text"] for i in cell["heaven"]],
    }


class StepsTest(unittest.TestCase):
    def test_all_1080_boards_match_the_golden_samples(self):
        seen = {}
        for term in ("冬至", "夏至"):
            for ju in range(1, 10):
                for hour in q.GANZHI:
                    result = s.detail("ganzhi", {"ju": ju}, year="甲子", month="丙寅", day="甲子", hour=hour, jieqi=term)
                    seen[result["key"]] = [plain(cell) for cell in result["palaces"]]
        self.assertEqual(seen, BOARDS)

    def test_the_steps_agree_with_the_chart(self):
        for minute in range(0, 60 * 24 * 30, 173):
            day, rest = divmod(minute, 1440)
            values = {"year": 2025, "month": 6, "day": day + 1, "hour": rest // 60, "minute": rest % 60}
            chart, result = q.paipan_solar(**values), s.detail("solar", **values)
            self.assertEqual(result["key"], chart["board_key"])
            self.assertTrue(result["standard"])
            self.assertEqual(result["xunshou"]["text"], chart["xunshou"])
            self.assertEqual(result["jiuxing"]["zhifu"], chart["zhifu"]["star"])
            self.assertEqual(q.PALACES[result["jiuxing"]["start_palace"] - 1], chart["zhifu"]["palace"])
            self.assertEqual(result["bamen"]["zhishi"], chart["zhishi"]["door"])
            self.assertEqual(q.PALACES[result["bamen"]["palace"] - 1], chart["zhishi"]["palace"])

    def test_changed_rules_do_not_leak_into_later_calls(self):
        before = s.default_rules()
        s.detail("now", {"ju_table": {"大雪": [9, 9, 9]}, "ring": [1, 6, 7, 2, 9, 4, 3, 8]})
        self.assertEqual(s.default_rules(), before)

    def test_published_fields_and_samples_are_current(self):
        done = subprocess.run([sys.executable, ROOT / "python/build_api_docs.py", "--check"], capture_output=True)
        self.assertEqual(done.returncode, 0, done.stderr.decode("utf-8", "replace"))

    def test_official_docs_page_is_current(self):
        done = subprocess.run([sys.executable, ROOT / "python/build_official_docs.py", "--check"], capture_output=True)
        self.assertEqual(done.returncode, 0, done.stderr.decode("utf-8", "replace"))


if __name__ == "__main__":
    unittest.main()
