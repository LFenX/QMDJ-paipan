#!/usr/bin/env python3
"""排盘每一步的计算值，以及改规则重算。与 qmdj_paipan.py 放在一起就能用，只用标准库。

    from qmdj_steps import detail
    detail("solar", year=2026, month=12, day=20, hour=0, minute=10)
    detail("ganzhi", year="丙午", month="庚子", day="戊辰", hour="壬子", jieqi="大雪", rules={"ju": 5})

客户端的 API 服务（Go）必须与这里逐项一致，用 docs/api/samples.json 核对。
每个值的含义见 docs/api/fields.json，接口见 docs/api-service.md。
"""
from __future__ import annotations

import datetime as _dt
from bisect import bisect_right

import qmdj_paipan as q

MAX_ROWS = 1000

_YINYANG = "阳阴"
_STEM_WUXING = "木木火火土土金金水水"
_BRANCH_WUXING = "水土木木土火火土金金土水"
_PALACE_WUXING = "水土木木土金金土火"
_STAR_WUXING = dict(zip(q.STARS, "水土木木土金金土火"))
_DOOR_WUXING = dict(zip(q.DOORS, "水土木木火土金金"))
_TRIGRAMS = "坎坤震巽中乾兑艮离"
_DIRECTIONS = ("北", "西南", "东", "东南", "中", "西北", "西", "东北", "南")
_NAYIN = (
    "海中金", "炉中火", "大林木", "路旁土", "剑锋金", "山头火", "涧下水", "城头土", "白蜡金", "杨柳木",
    "泉中水", "屋上土", "霹雳火", "松柏木", "长流水", "沙中金", "山下火", "平地木", "壁上土", "金箔金",
    "覆灯火", "天河水", "大驿土", "钗钏金", "桑柘木", "大溪水", "沙中土", "天上火", "石榴木", "大海水",
)
_WEEKDAYS = "一二三四五六日"
_WUXING = "木火土金水"

_LISTS = {"yiqi": 9, "gods": 8, "stars": 9, "doors": 8, "ring": 8}
_PALACE_RULES = ("lodge", "ju", "lead_palace", "target_palace", "zhishi_palace")


def _bad(message: str) -> q.PaipanError:
    return q.PaipanError("invalid_rules", message)


def default_rules() -> dict:
    """本程序用的全部规则数据。detail(rules=…) 可以换掉其中任意几项。"""
    return {
        "day_change_hour": 0,
        "ju_table": {term: [int(n) for n in q.JU[term]] for term in q.TERMS},
        "yiqi": list(q.YIQI),
        "gods": list(q.GODS),
        "stars": list(q.STARS),
        "doors": list(q.DOORS),
        "ring": [i + 1 for i in q.RING],
        "lodge": q.KUN + 1,
        # 下面几项平时由前一步算出，填了就用填的值，后面的步骤照此继续。
        "dun": None, "yuan": None, "ju": None, "lead_palace": None, "target_palace": None, "zhishi_palace": None,
    }


def _merge(changes) -> dict:
    rules = default_rules()
    if changes is None:
        return rules
    if not isinstance(changes, dict):
        raise _bad("rules 必须是对象")
    for name, value in changes.items():
        if name not in rules:
            raise _bad(f"不认识的规则：{name}")
        if value is None:
            if rules[name] is None:
                continue
            raise _bad(f"{name} 不能是 null")
        if name in _LISTS:
            size = _LISTS[name]
            if not isinstance(value, list) or len(value) != size:
                raise _bad(f"{name} 必须有 {size} 项")
            if name == "ring":
                if any(type(n) is not int for n in value) or sorted(value) != [1, 2, 3, 4, 6, 7, 8, 9]:
                    raise _bad("ring 必须是 1、2、3、4、6、7、8、9 的一种排列")
            elif name == "yiqi":
                if any(not isinstance(n, str) for n in value) or sorted(value) != sorted(q.YIQI):
                    raise _bad("yiqi 只能调整九项的先后次序")
            elif any(not isinstance(n, str) or not 1 <= len(n) <= 8 for n in value) or len(set(value)) != size:
                raise _bad(f"{name} 的每一项必须是 1 到 8 个字，不能重复")
            value = list(value)
        elif name == "ju_table":
            if not isinstance(value, dict):
                raise _bad("ju_table 必须是对象")
            table = rules["ju_table"]
            for term, row in value.items():
                if term not in table:
                    raise _bad(f"ju_table 里的“{term}”不是二十四节气")
                if not isinstance(row, list) or len(row) != 3 or any(type(n) is not int or not 1 <= n <= 9 for n in row):
                    raise _bad(f"ju_table 里“{term}”必须是三个 1 到 9 的整数")
                table[term] = list(row)
            continue
        elif name == "dun":
            if value not in ("阳遁", "阴遁"):
                raise _bad("dun 只能是阳遁或阴遁")
        elif name == "yuan":
            if value not in q.YUAN:
                raise _bad("yuan 只能是上元、中元或下元")
        elif name == "day_change_hour":
            if type(value) is not int or value not in (0, 23):
                raise _bad("day_change_hour 只能是 0 或 23")
        elif name in _PALACE_RULES:
            if type(value) is not int or not 1 <= value <= 9 or (value == 5 and name in ("lodge", "zhishi_palace")):
                raise _bad(f"{name} 必须是 1 到 9 的整数" + ("，不能是 5" if name in ("lodge", "zhishi_palace") else ""))
        rules[name] = value
    return rules


# ---- 单个概念的取值 ----

def _stem(index: int) -> dict:
    return {"text": q.STEMS[index], "index": index + 1, "yinyang": _YINYANG[index % 2], "wuxing": _STEM_WUXING[index]}


def _pillar(text: str) -> dict:
    index = q.GANZHI.index(text)
    stem, branch = index % 10, index % 12
    xun = index // 10
    empty = (10 - 2 * xun) % 12
    return {
        "text": text, "index": index + 1, "stem": _stem(stem),
        "branch": {"text": q.BRANCHES[branch], "index": branch + 1, "yinyang": _YINYANG[branch % 2],
                   "wuxing": _BRANCH_WUXING[branch], "zodiac": q.ZODIAC[branch]},
        "nayin": _NAYIN[index // 2],
        "xun": q.GANZHI[xun * 10],
        "xunkong": [q.BRANCHES[empty], q.BRANCHES[empty + 1]],
    }


def _palace(index: int) -> dict:
    return {
        "number": index + 1, "palace": q.PALACES[index], "row": q.GRID[index][0], "col": q.GRID[index][1],
        "trigram": _TRIGRAMS[index], "direction": _DIRECTIONS[index], "wuxing": _PALACE_WUXING[index],
    }


def _relation(one, other):
    """one 对 other 的五行关系，从 one 的角度说。"""
    if one is None or other is None:
        return None
    step = (_WUXING.index(other) - _WUXING.index(one)) % 5
    return ("同", "生", "克", "被克", "被生")[step]


def _item(text: str, number: int) -> dict:
    stem = q.STEMS.index(text[-1])
    return {"text": text, "from_palace": number, "stem": _stem(stem), "order": q.YIQI.index(text) + 1,
            "kind": "三奇" if text in "乙丙丁" else "六仪"}


# ---- 历法 ----

def _stamp(moment: _dt.datetime) -> str:
    return moment.strftime("%Y-%m-%d %H:%M") if moment.year >= 1000 else ""


def _term_at(moment: _dt.datetime):
    terms = q._year(moment.year)[0]
    index = bisect_right(terms, moment) - 1
    if index < 0:
        start, follow = q._year(moment.year - 1)[0][23] if moment.year > q.FIRST_YEAR else None, terms[0]
    elif index == 23:
        start, follow = terms[23], q._year(moment.year + 1)[0][0] if moment.year < q.LAST_YEAR else None
    else:
        start, follow = terms[index], terms[index + 1]
    return index % 24, start, follow


def _term(index: int) -> dict:
    return {"name": q.TERMS[index], "index": (index - 2) % 24 + 1, "kind": "节" if index % 2 == 0 else "气"}


def _calendar(chart: dict) -> dict:
    solar, lunar = chart["solar"], chart["lunar"]
    date = _dt.date(solar["year"], solar["month"], solar["day"])
    moment = _dt.datetime(*(solar[k] for k in ("year", "month", "day", "hour", "minute")))
    index, start, follow = _term_at(moment)
    minutes = lambda span: int(span.total_seconds()) // 60
    slot = (solar["hour"] + 1) // 2 % 12
    return {
        "solar": {**solar, "weekday": "星期" + _WEEKDAYS[date.weekday()], "day_of_year": date.timetuple().tm_yday,
                  "is_leap_year": (_dt.date(date.year + 1, 1, 1) - _dt.date(date.year, 1, 1)).days == 366},
        "lunar": {**lunar, "month_days": q.lunar_month_days(lunar["year"], lunar["month"], lunar["is_leap_month"]),
                  "year_leap_month": q.leap_month(lunar["year"])},
        "jieqi": {
            **_term(index),
            "start": _stamp(start) if start else None,
            "minutes_since_start": minutes(moment - start) if start else None,
            "next": {**_term((index + 1) % 24), "start": _stamp(follow) if follow else None,
                     "minutes_until": minutes(follow - moment) if follow else None},
        },
        "shichen": {"branch": q.BRANCHES[slot], "index": slot + 1,
                    "start_hour": (slot * 2 - 1) % 24, "end_hour": slot * 2 + 1},
    }


# ---- 定局与布盘 ----

def _steps(pillars: list, jieqi: str, rules: dict) -> dict:
    day, hour = q.GANZHI.index(pillars[2]), q.GANZHI.index(pillars[3])
    ring = [n - 1 for n in rules["ring"]]
    at = {palace: i for i, palace in enumerate(ring)}
    lodge = rules["lodge"] - 1
    lodged = lambda n: lodge if n == q.CENTRE else n
    yiqi, gods, stars, doors = (rules[k] for k in ("yiqi", "gods", "stars", "doors"))

    # 1 定局
    yuan = q.YUAN.index(rules["yuan"]) if rules["yuan"] else day // 5 % 3
    term = q.TERMS.index(jieqi)
    dun = rules["dun"] or ("阴遁" if 11 <= term <= 22 else "阳遁")
    step = 1 if dun == "阳遁" else -1
    row = rules["ju_table"][jieqi]
    ju = rules["ju"] or row[yuan]

    # 2 地盘
    earth = [""] * 9
    flight = [(ju - 1 + step * i) % 9 for i in range(9)]
    for palace, item in zip(flight, yiqi):
        earth[palace] = item
    plates = [[i] for i in range(9)]
    plates[lodge] = [lodge, q.CENTRE]

    # 3 旬首与时干
    xun, elapsed = divmod(hour, 10)
    lead = rules["lead_palace"] - 1 if rules["lead_palace"] else earth.index(q.YIQI[xun])
    stem = q.STEMS[elapsed]
    if rules["target_palace"]:
        target = rules["target_palace"] - 1
    else:
        target = lead if elapsed == 0 else next(i for i, item in enumerate(earth) if item[-1] == stem)

    # 4 天盘、5 八神
    source_at, target_at = at[lodged(lead)], at[lodged(target)]
    heaven_from, god = {}, {}
    for i in range(8):
        palace = ring[(target_at + i) % 8]
        heaven_from[palace] = ring[(source_at + i) % 8]
        god[palace] = i if step > 0 else -i % 8

    # 6 九星
    star = {(target + i) % 9: (lead + i) % 9 for i in range(9)}

    # 7 八门
    path = [(lead + step * i) % 9 for i in range(elapsed + 1)]
    zhishi = rules["zhishi_palace"] - 1 if rules["zhishi_palace"] else lodged(path[-1])
    door = {ring[(at[zhishi] + i) % 8]: (source_at + i) % 8 for i in range(8)}

    items = lambda number: [_item(earth[i], i + 1) for i in plates[number]]
    cells = []
    for n in range(9):
        cell = _palace(n)
        ground = cell["wuxing"]
        outer = n != q.CENTRE
        name = stars[star[n]]
        cell["ring_position"] = at[n] + 1 if outer else None
        cell["flight_order"] = flight.index(n) + 1
        cell["god"] = {"text": gods[god[n]], "index": god[n] + 1} if outer else None
        cell["star"] = {
            "text": name, "index": star[n] + 1, "home_palace": star[n] + 1, "is_zhifu": n == target,
            "wuxing": _STAR_WUXING.get(name), "to_palace": _relation(_STAR_WUXING.get(name), ground),
            "at_home": star[n] == n,
        }
        if outer:
            name = doors[door[n]]
            home = ring[door[n]]
            cell["door"] = {
                "text": name, "index": door[n] + 1, "home_palace": home + 1, "is_zhishi": n == zhishi,
                "wuxing": _DOOR_WUXING.get(name), "to_palace": _relation(_DOOR_WUXING.get(name), ground),
                "at_home": home == n, "at_opposite": (at[home] - at[n]) % 8 == 4,
            }
        else:
            cell["door"] = None
        cell["earth"] = items(n)
        cell["heaven"] = items(heaven_from[n]) if outer else []
        cell["heaven_from_palace"] = heaven_from[n] + 1 if outer else None
        cells.append(cell)

    grid = lambda pick: [[pick(cells[next(i for i in range(9) if q.GRID[i] == (r, c))]) for c in range(3)] for r in range(3)]
    texts = lambda values: [v["text"] for v in values]
    return {
        "dingju": {
            "day_index": day + 1, "yuan": q.YUAN[yuan], "yuan_index": yuan + 1, "day_in_yuan": day % 5 + 1,
            "jieqi": jieqi, "dun": dun, "direction": step, "ju_options": list(row),
            "ju": ju, "ju_palace": q.PALACES[ju - 1], "ju_name": f"{dun}{q.PALACES[ju - 1]}局",
        },
        "dipan": {"start_palace": ju, "flight": [n + 1 for n in flight], "sequence": list(yiqi),
                  "by_palace": list(earth), "lodge_palace": lodge + 1},
        "xunshou": {"xun": q.GANZHI[xun * 10], "text": q.YIQI[xun], "xun_index": xun + 1, "elapsed": elapsed,
                    "palace": lead + 1, "lodged_palace": lodged(lead) + 1},
        "shigan": {"stem": stem, "is_jia": elapsed == 0, "palace": target + 1, "lodged_palace": lodged(target) + 1},
        "tianpan": {"rotation": (target_at - source_at) % 8,
                    "moves": [{"from": heaven_from[n] + 1, "to": n + 1, "items": texts(items(heaven_from[n]))} for n in ring]},
        "bashen": {"start_palace": lodged(target) + 1, "direction": step,
                   "by_palace": [gods[god[n]] if n in god else None for n in range(9)]},
        "jiuxing": {"zhifu": stars[lead], "start_palace": target + 1, "shift": (target - lead) % 9,
                    "by_palace": [stars[star[n]] for n in range(9)]},
        "bamen": {"zhishi": doors[source_at], "start_palace": lead + 1, "steps": elapsed, "direction": step,
                  "path": [n + 1 for n in path], "raw_palace": path[-1] + 1, "palace": zhishi + 1,
                  "lodged": path[-1] == q.CENTRE and not rules["zhishi_palace"],
                  "rotation": (at[zhishi] - source_at) % 8,
                  "by_palace": [doors[door[n]] if n in door else None for n in range(9)]},
        "palaces": cells,
        "grids": {
            "palace": grid(lambda c: c["number"]),
            "god": grid(lambda c: c["god"] and c["god"]["text"]),
            "god_index": grid(lambda c: c["god"] and c["god"]["index"]),
            "star": grid(lambda c: c["star"]["text"]),
            "star_index": grid(lambda c: c["star"]["index"]),
            "door": grid(lambda c: c["door"] and c["door"]["text"]),
            "door_index": grid(lambda c: c["door"] and c["door"]["index"]),
            "heaven": grid(lambda c: texts(c["heaven"])),
            "heaven_stem_index": grid(lambda c: [v["stem"]["index"] for v in c["heaven"]]),
            "earth": grid(lambda c: texts(c["earth"])),
            "earth_stem_index": grid(lambda c: [v["stem"]["index"] for v in c["earth"]]),
        },
    }


# ---- 对外接口 ----

_CALLS = {"solar": q.paipan_solar, "lunar": q.paipan_lunar, "ganzhi": q.paipan_ganzhi, "now": q.paipan_now}


def detail(kind: str, rules: dict | None = None, **values) -> dict:
    """kind 是 solar、lunar、ganzhi 或 now，其余参数与 paipan_* 相同。"""
    merged = _merge(rules)
    chart = _CALLS[kind](**values)
    texts = [chart["pillars"][k] for k in ("year", "month", "day", "hour")]
    if merged["day_change_hour"] == 23 and chart["solar"] and chart["solar"]["hour"] == 23:
        day = (q.GANZHI.index(texts[2]) + 1) % 60
        texts[2], texts[3] = q.GANZHI[day], q.STEMS[day % 10 * 2 % 10] + "子"
    steps = _steps(texts, chart["jieqi"], merged)
    pillars = {k: _pillar(text) for k, text in zip(("year", "month", "day", "hour"), texts)}
    ju = steps["dingju"]
    return {
        "key": f"{ju['dun']}{ju['ju']}局-{texts[3]}",
        "standard": all(merged[k] == v for k, v in default_rules().items()),
        "calendar": _calendar(chart) if chart["solar"] else None,
        "pillars": pillars,
        **steps,
    }


def select(result: dict, fields: list) -> dict:
    """只留下要的值。路径用点分隔，[] 表示数组的每一项，例如 palaces[].star.text。"""
    if not isinstance(fields, list) or not 1 <= len(fields) <= 200 or any(not isinstance(f, str) for f in fields):
        raise q.PaipanError("invalid_fields", "fields 必须是 1 到 200 个路径")

    def walk(value, parts, path):
        for i, part in enumerate(parts):
            if value is None:
                return None
            each = part.endswith("[]")
            name = part[:-2] if each else part
            if not isinstance(value, dict) or name not in value:
                raise q.PaipanError("invalid_fields", f"没有这个值：{path}")
            value = value[name]
            if each:
                if value is None:
                    return None
                if not isinstance(value, list):
                    raise q.PaipanError("invalid_fields", f"没有这个值：{path}")
                return [walk(item, parts[i + 1:], path) for item in value]
        return value

    return {path: walk(result, path.split("."), path) for path in fields}
