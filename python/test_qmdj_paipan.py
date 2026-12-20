import datetime as dt
import json
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import qmdj_paipan as q

ROOT = Path(__file__).resolve().parent.parent
BOARDS = json.loads((ROOT / "golden/boards.json").read_text("utf-8"))


def rows(name):
    with open(ROOT / "golden" / name, encoding="utf-8") as file:
        return [json.loads(line) for line in file]


def plain(chart):
    return [{k: v for k, v in cell.items() if k not in ("number", "row", "col")} for cell in chart["palaces"]]


class GoldenTest(unittest.TestCase):
    def check(self, chart, row):
        self.assertEqual(chart["header"], " ".join(row["header"].split()))
        self.assertEqual(chart["board_key"], row["board"])
        self.assertEqual(plain(chart), BOARDS[row["board"]])
        lunar = chart["lunar"]
        self.assertEqual([lunar[k] for k in ("year", "month", "day", "is_leap_month")], row["lunar"])

    def test_all_1080_boards(self):
        seen = {}
        for term in q.TERMS:
            for yuan, day in (("上元", "甲子"), ("中元", "己巳"), ("下元", "甲戌")):
                for hour in q.GANZHI:
                    chart = q.paipan_ganzhi("甲子", "丙寅", day, hour, term)
                    self.assertEqual(chart["yuan"], yuan)
                    seen[chart["board_key"]] = plain(chart)
        self.assertEqual(len(BOARDS), 1080)
        self.assertEqual(seen, BOARDS)

    def test_solar(self):
        for row in rows("solar.jsonl"):
            with self.subTest(row["solar"]):
                self.check(q.paipan_solar(*row["solar"]), row)

    def test_leap_months_by_lunar_and_solar_input(self):
        for row in rows("leap_months.jsonl"):
            with self.subTest(row["lunar"]):
                year, month, day, leap = row["lunar"]
                chart = q.paipan_lunar(year, month, day, *row["solar"][3:], is_leap_month=leap)
                self.check(chart, row)
                self.assertEqual(chart, q.paipan_solar(*row["solar"]))

    def test_invalid(self):
        for row in rows("invalid.jsonl"):
            with self.subTest(row), self.assertRaises(q.PaipanError):
                value = row["input"]
                if row["kind"] == "lunar":
                    q.paipan_lunar(*value[:3], *value[4:], is_leap_month=value[3])
                else:
                    getattr(q, "paipan_" + row["kind"])(*value)


class CalendarTest(unittest.TestCase):
    def test_table_matches_shared_data(self):
        data = json.loads((ROOT / "data/calendar_1900_2100.json").read_text("utf-8"))
        self.assertEqual(list(q.TERMS), data["solar_term_names"])
        for year in range(1900, 2101):
            terms, new_year, leap, months = q._year(year)
            self.assertEqual([f"{t:%m-%d %H:%M}" for t in terms], data["solar_terms"][str(year)])
            self.assertEqual(
                {"new_year": str(new_year), "leap": leap, "months": [m[2] for m in months]},
                data["lunar"][str(year)],
            )

    def test_every_day_round_trips(self):
        date = dt.date(1900, 1, 31)
        while date <= dt.date(2100, 12, 31):
            lunar = q.solar_to_lunar(date)
            self.assertEqual(q.lunar_to_solar(*(lunar[k] for k in ("year", "month", "day", "is_leap_month"))), date)
            date += dt.timedelta(1)

    def test_now_in_a_leap_month(self):
        chart = q.paipan_now(dt.datetime(2025, 8, 1, 10, 0))
        self.assertEqual((chart["lunar"]["text"], chart["jieqi"]), ("二〇二五年闰六月初八", "大暑"))

    def test_a_term_begins_at_its_minute_for_every_input(self):
        before, after = (q.paipan_solar(2025, 6, 21, 10, minute) for minute in (41, 42))
        self.assertEqual((before["jieqi"], before["dun"]), ("芒种", "阳遁"))
        self.assertEqual((after["jieqi"], after["dun"]), ("夏至", "阴遁"))
        self.assertEqual(before["pillars"], after["pillars"])
        for chart, minute in ((before, 41), (after, 42)):
            self.assertEqual(q.paipan_now(dt.datetime(2025, 6, 21, 10, minute, 59)), chart)
            lunar = q.solar_to_lunar(dt.date(2025, 6, 21))
            self.assertEqual(q.paipan_lunar(lunar["year"], lunar["month"], lunar["day"], 10, minute), chart)
            again = q.paipan_ganzhi(*chart["pillars"].values(), chart["jieqi"])
            self.assertEqual((again["board_key"], again["palaces"]), (chart["board_key"], chart["palaces"]))

    def test_now_is_beijing_time(self):
        for zone, hour in ((0, 2), (-5, 21), (8, 10)):
            day = 20 if hour == 21 else 21
            now = dt.datetime(2025, 6, day, hour, 42, tzinfo=dt.timezone(dt.timedelta(hours=zone)))
            self.assertEqual(q.paipan_now(now), q.paipan_solar(2025, 6, 21, 10, 42))

    def test_day_names(self):
        picked = [q._DAY_NAMES[d - 1] for d in (1, 10, 11, 19, 20, 21, 29, 30)]
        self.assertEqual(picked, ["初一", "初十", "十一", "十九", "二十", "廿一", "廿九", "三十"])


class InterfaceTest(unittest.TestCase):
    def test_results_are_independent(self):
        before = json.dumps(q.paipan_solar(2023, 11, 4, 15))
        first = q.paipan_solar(2023, 11, 4, 15)
        first["palaces"][0]["earth"].append("x")
        first["palaces"][0]["star"] = "x"
        first["zhifu"]["star"] = "x"
        self.assertEqual(json.dumps(q.paipan_solar(2023, 11, 4, 15)), before)

    def test_zhifu_and_zhishi(self):
        chart = q.paipan_solar(2023, 11, 4, 15, 30)
        self.assertEqual(chart["zhifu"], {"star": "天芮", "palace": "兑七"})
        self.assertEqual(chart["zhishi"], {"door": "死", "palace": "离九"})
        for key in BOARDS:
            board = q._board(key[0] == "阳", int(key[2]), q.GANZHI.index(key[-2:]))
            by_name = {cell["palace"]: cell for cell in board["palaces"]}
            self.assertEqual(by_name[board["zhifu"]["palace"]]["star"], board["zhifu"]["star"])
            self.assertEqual(by_name[board["zhishi"]["palace"]]["door"], board["zhishi"]["door"])

    def test_wrong_types_are_reported(self):
        for call in (
            lambda: q.paipan_solar("2023", 1, 1),
            lambda: q.paipan_solar(2023, 1, True),
            lambda: q.paipan_solar(2023, 1, 10**30),
            lambda: q.paipan_lunar(2023, 2, 1, is_leap_month=1),
            lambda: q.paipan_ganzhi(None, "", "", "", ""),
            lambda: q.paipan_ganzhi(["甲子"], "", "", "", ""),
        ):
            with self.assertRaises(q.PaipanError):
                call()

    def test_text(self):
        text = q.format_text(q.paipan_solar(2023, 11, 4, 15, 30))
        self.assertIn("死(使) 离九", text)
        self.assertIn("值符 天芮", text)

    def test_http(self):
        server = q.make_server(port=0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def call(path, body=None):
            data = body if body is None or isinstance(body, bytes) else json.dumps(body).encode()
            try:
                with direct.open(base + path, data, timeout=10) as reply:
                    return reply.status, json.load(reply)
            except urllib.error.HTTPError as error:
                with error:
                    return error.code, json.load(error)

        try:
            status, chart = call("/api/paipan/solar?year=2023&month=11&day=4&hour=15&minute=30")
            self.assertEqual((status, chart), (200, q.paipan_solar(2023, 11, 4, 15, 30)))
            leap = {"year": 2025, "month": 6, "day": 8, "hour": 10, "is_leap_month": True}
            self.assertEqual(call("/api/paipan/lunar", leap)[1]["solar"]["month"], 8)
            query = "/api/paipan/lunar?year=2025&month=6&day=8&hour=10&is_leap_month=true"
            self.assertEqual(call(query)[1]["solar"]["month"], 8)
            self.assertEqual(call("/api/calendar/leap-month?year=2025")[1], {"year": 2025, "leap_month": 6})
            self.assertEqual(call("/api/paipan/now")[0], 200)
            self.assertEqual(call("/health")[0], 200)
            for path, body, code, status in (
                ("/api/paipan/solar?year=2023&month=2&day=29", None, "invalid_date", 400),
                ("/api/paipan/solar?year=2023", None, "bad_request", 400),
                ("/api/paipan/solar?year=x&month=1&day=1", None, "bad_request", 400),
                ("/api/paipan/solar?year=2023&month=1&day=1&leap=1", None, "bad_request", 400),
                ("/api/paipan/lunar", {"year": 2024, "month": 2, "day": 1, "is_leap_month": True}, "not_leap_month", 400),
                ("/api/paipan/lunar", b"{", "bad_request", 400),
                ("/api/paipan/lunar", b"[]", "bad_request", 400),
                ("/api/paipan/lunar", b" " * 20000, "bad_request", 400),
                ("/api/paipan/lunar", {"\ud800": 1}, "bad_request", 400),
                ("/api/paipan/ganzhi", dict.fromkeys(("year", "month", "day", "hour", "jieqi"), "\ud800"), "invalid_ganzhi", 400),
                ("/nope", None, "not_found", 404),
            ):
                with self.subTest(path, body=body):
                    got, payload = call(path, body)
                    self.assertEqual((got, payload["error"]["code"]), (status, code))
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
