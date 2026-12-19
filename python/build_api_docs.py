"""生成 docs/api/fields.json（每个值的含义）和 docs/api/samples.jsonl（核对用的请求与结果）。

    python python/build_api_docs.py          重新生成
    python python/build_api_docs.py --check  只检查是否与代码一致
"""
import json
import sys
from pathlib import Path

import qmdj_paipan as q
import qmdj_steps as s

OUT = Path(__file__).resolve().parent.parent / "docs" / "api"

STEM = {"text": "天干", "index": "天干序号，甲为 1，癸为 10", "yinyang": "天干的阴阳", "wuxing": "天干的五行"}
TERM = {"name": "节气名", "index": "节气序号，立春为 1，大寒为 24", "kind": "节或气",
        "start": "交节时刻，北京时间，精确到分；超出历表范围时为 null"}


def prefixed(head, names, what=""):
    return {f"{head}.{k}": what + v for k, v in names.items()}


def plate(head, what):
    return {
        f"{head}.text": f"{what}上的一项，例如“甲子戊”或“丁”。坤二原有两项，随天盘一起转动",
        f"{head}.from_palace": "这一项在地盘上的宫号",
        **prefixed(f"{head}.stem", STEM, "这一项用来排盘的"),
        f"{head}.order": "在六仪三奇次序里的位置，甲子戊为 1，乙为 9",
        f"{head}.kind": "六仪或三奇",
    }


MEANINGS = {
    "key": "这张盘的唯一标识：遁、局数、时柱",
    "standard": "是否完全按本程序的规则计算。rules 改过任何一项就是 false",
    "calendar.solar.year": "公历年", "calendar.solar.month": "公历月", "calendar.solar.day": "公历日",
    "calendar.solar.hour": "时，0 到 23", "calendar.solar.minute": "分",
    "calendar.solar.weekday": "星期几", "calendar.solar.day_of_year": "当年第几天，1 月 1 日为 1",
    "calendar.solar.is_leap_year": "公历是否闰年",
    "calendar.lunar.year": "农历年", "calendar.lunar.month": "农历月，闰月写它所闰的月份", "calendar.lunar.day": "农历日",
    "calendar.lunar.is_leap_month": "是否闰月", "calendar.lunar.text": "农历日期的写法", "calendar.lunar.zodiac": "农历年的生肖",
    "calendar.lunar.month_days": "这个农历月有几天，29 或 30", "calendar.lunar.year_leap_month": "这个农历年闰几月，没有闰月为 0",
    **prefixed("calendar.jieqi", TERM, "当前"),
    "calendar.jieqi.minutes_since_start": "距当前节气开始过了多少分钟",
    **prefixed("calendar.jieqi.next", TERM, "下一个"),
    "calendar.jieqi.next.minutes_until": "离下一个节气还有多少分钟",
    "calendar.shichen.branch": "时辰", "calendar.shichen.index": "时辰序号，子时为 1",
    "calendar.shichen.start_hour": "时辰从几点开始，子时为 23", "calendar.shichen.end_hour": "时辰到几点结束（不含）",
    "dingju.day_index": "日柱在六十甲子里的序号，甲子为 1", "dingju.yuan": "上元、中元或下元",
    "dingju.yuan_index": "元的序号，上元 1、中元 2、下元 3", "dingju.day_in_yuan": "这一元的第几天，1 到 5",
    "dingju.jieqi": "定局用的节气", "dingju.dun": "阳遁或阴遁", "dingju.direction": "飞布方向，阳遁 1，阴遁 -1",
    "dingju.ju_options": "这个节气上、中、下元各是几局", "dingju.ju": "最终的局数，1 到 9",
    "dingju.ju_palace": "局数对应的宫", "dingju.ju_name": "局的汉字名称，例如“阴遁巽四局”",
    "dipan.start_palace": "甲子戊落在哪一宫，等于局数", "dipan.flight": "六仪三奇依次落入的宫号",
    "dipan.sequence": "布地盘的次序：六仪，然后丁、丙、乙",
    "dipan.by_palace": "地盘，依次是 1 到 9 宫", "dipan.lodge_palace": "中五寄在哪一宫",
    "xunshou.xun": "时柱所在的旬", "xunshou.text": "旬首，例如“甲辰壬”", "xunshou.xun_index": "第几旬，甲子旬为 1",
    "xunshou.elapsed": "时辰距旬首几个时辰，0 到 9", "xunshou.palace": "旬首在地盘的宫号",
    "xunshou.lodged_palace": "旬首宫，中五换成所寄的宫",
    "shigan.stem": "时柱的天干", "shigan.is_jia": "是否六甲时。是的话时干宫就是旬首宫",
    "shigan.palace": "时干在地盘的宫号", "shigan.lodged_palace": "时干宫，中五换成所寄的宫",
    "tianpan.rotation": "天盘顺时针转了几格，0 到 7",
    "tianpan.moves[].from": "从哪一宫", "tianpan.moves[].to": "转到哪一宫", "tianpan.moves[].items": "带过去的内容",
    "bashen.start_palace": "八神的值符从哪一宫排起", "bashen.direction": "排列方向，顺时针 1，逆时针 -1",
    "bashen.by_palace": "八神，依次是 1 到 9 宫，中五为 null",
    "jiuxing.zhifu": "值符星：旬首宫原本的星", "jiuxing.start_palace": "值符星落在哪一宫",
    "jiuxing.shift": "九星按宫号整体前移几宫，0 到 8", "jiuxing.by_palace": "九星，依次是 1 到 9 宫",
    "bamen.zhishi": "值使门：旬首宫原本的门", "bamen.start_palace": "值使从哪一宫起飞", "bamen.steps": "飞几步",
    "bamen.direction": "飞的方向，宫号增加 1，减少 -1", "bamen.path": "每一步经过的宫号，第一个是起点",
    "bamen.raw_palace": "飞到的宫号，可能是 5", "bamen.palace": "值使最终落的宫号",
    "bamen.lodged": "是否因为落在中五而改寄", "bamen.rotation": "八门顺时针转了几格，0 到 7",
    "bamen.by_palace": "八门，依次是 1 到 9 宫，中五为 null",
    "palaces[].number": "宫号，1 到 9", "palaces[].palace": "宫名", "palaces[].row": "在九宫格的第几行，从 0 起，上南下北",
    "palaces[].col": "在九宫格的第几列，从 0 起，左东右西", "palaces[].trigram": "卦名", "palaces[].direction": "方位",
    "palaces[].wuxing": "宫的五行", "palaces[].ring_position": "在外圈转动次序里的位置，坎一为 1，中五为 null",
    "palaces[].flight_order": "布地盘时第几个落到这一宫",
    "palaces[].god": "八神，中五整项为 null", "palaces[].god.text": "八神", "palaces[].god.index": "八神序号，值符为 1",
    "palaces[].star.text": "九星", "palaces[].star.index": "九星序号，天蓬为 1，天英为 9",
    "palaces[].star.home_palace": "这颗星原本的宫号", "palaces[].star.is_zhifu": "是不是值符星",
    "palaces[].star.wuxing": "星的五行，改了星名则为 null", "palaces[].star.to_palace": "星对宫的五行关系：同、生、克、被克、被生",
    "palaces[].star.at_home": "是否在原本的宫",
    "palaces[].door": "八门，中五整项为 null", "palaces[].door.text": "八门", "palaces[].door.index": "八门序号，休门为 1，开门为 8",
    "palaces[].door.home_palace": "这道门原本的宫号", "palaces[].door.is_zhishi": "是不是值使门",
    "palaces[].door.wuxing": "门的五行，改了门名则为 null", "palaces[].door.to_palace": "门对宫的五行关系：同、生、克、被克、被生",
    "palaces[].door.at_home": "是否在原本的宫", "palaces[].door.at_opposite": "是否在原本的宫的对面",
    **plate("palaces[].earth[]", "地盘"), **plate("palaces[].heaven[]", "天盘"),
    "palaces[].heaven": "天盘，中五为空数组",
    "palaces[].heaven_from_palace": "天盘从哪一宫转来，中五为 null",
    "grids.palace": "宫号", "grids.god": "八神", "grids.god_index": "八神序号", "grids.star": "九星", "grids.star_index": "九星序号",
    "grids.door": "八门", "grids.door_index": "八门序号", "grids.heaven": "天盘", "grids.heaven_stem_index": "天盘天干序号",
    "grids.earth": "地盘", "grids.earth_stem_index": "地盘天干序号",
}
for _key, _name in (("year", "年柱"), ("month", "月柱"), ("day", "日柱"), ("hour", "时柱")):
    MEANINGS.update({
        f"pillars.{_key}.text": _name, f"pillars.{_key}.index": f"{_name}在六十甲子里的序号，甲子为 1",
        **prefixed(f"pillars.{_key}.stem", STEM, f"{_name}的"),
        f"pillars.{_key}.branch.text": f"{_name}的地支", f"pillars.{_key}.branch.index": f"{_name}的地支序号，子为 1，亥为 12",
        f"pillars.{_key}.branch.yinyang": f"{_name}的地支的阴阳", f"pillars.{_key}.branch.wuxing": f"{_name}的地支的五行",
        f"pillars.{_key}.branch.zodiac": f"{_name}的地支对应的生肖", f"pillars.{_key}.nayin": f"{_name}的纳音",
        f"pillars.{_key}.xun": f"{_name}所在的旬", f"pillars.{_key}.xunkong": f"{_name}的旬空，两个地支",
    })

SOLAR = [
    (2026, 12, 20, 0, 10), (2023, 11, 4, 15, 30), (2026, 12, 7, 10, 51), (2026, 12, 7, 10, 52), (1900, 2, 1, 0, 0),
    (1901, 1, 1, 12, 0), (2100, 12, 31, 23, 59), (2024, 2, 4, 16, 26), (2024, 2, 4, 16, 27), (2024, 6, 21, 4, 0),
    (2025, 8, 1, 10, 0), (2000, 2, 29, 23, 30), (1999, 12, 22, 23, 59),
]
BASE = {"year": 2026, "month": 12, "day": 20, "hour": 0, "minute": 10}
LATE = {"year": 2026, "month": 12, "day": 20, "hour": 23, "minute": 30}
RULES = [
    ("solar", BASE, {"ju": 5}), ("solar", BASE, {"dun": "阳遁"}), ("solar", BASE, {"yuan": "下元"}),
    ("solar", BASE, {"lodge": 8}), ("solar", BASE, {"lead_palace": 5}), ("solar", BASE, {"target_palace": 5}),
    ("solar", BASE, {"zhishi_palace": 7}), ("solar", BASE, {"ring": [1, 6, 7, 2, 9, 4, 3, 8]}),
    ("solar", BASE, {"gods": ["值符", "螣蛇", "太阴", "六合", "勾陈", "朱雀", "九地", "九天"]}),
    ("solar", BASE, {"stars": ["一", "二", "三", "四", "五", "六", "七", "八", "九"], "doors": list("甲乙丙丁戊己庚辛")}),
    ("solar", BASE, {"yiqi": ["甲子戊", "甲戌己", "甲申庚", "甲午辛", "甲辰壬", "甲寅癸", "乙", "丙", "丁"]}),
    ("solar", BASE, {"ju_table": {"大雪": [9, 9, 9]}}), ("solar", BASE, {}), ("solar", LATE, {"day_change_hour": 23}),
    ("solar", LATE, {"day_change_hour": 0}), ("solar", BASE, {"day_change_hour": 23}), ("solar", BASE, {"ju": None}),
]
BAD = [
    {"没有": 1}, {"ju": 0}, {"ju": 10}, {"ju": True}, {"ju": "4"}, {"lodge": 5}, {"zhishi_palace": 5}, {"lodge": None},
    {"dun": "阳"}, {"yuan": "上"}, {"day_change_hour": 1}, {"ring": [1, 2, 3]}, {"ring": [1, 1, 2, 3, 4, 6, 7, 8]},
    {"yiqi": ["甲子戊"] * 9}, {"gods": ["值符"] * 8}, {"stars": ["一二三四五六七八九"] * 9}, {"ju_table": {"大雪": [1, 2]}},
    {"ju_table": {"大学": [1, 2, 3]}}, {"ju_table": []},
]
FIELDS = ["key", "dingju.ju", "pillars.hour.stem.index", "palaces[].star.text", "palaces[].god.text", "palaces[].heaven[].stem.index",
          "grids.door_index", "calendar.jieqi.next.start"]
GANZHI = {"year": "丙午", "month": "庚子", "day": "戊辰", "hour": "壬子", "jieqi": "大雪"}


def requests():
    for row in SOLAR:
        yield {"type": "solar", **dict(zip(BASE, row))}
    yield {"type": "lunar", "year": 2025, "month": 6, "day": 8, "hour": 10, "minute": 0, "is_leap_month": True}
    yield {"type": "lunar", "year": 2025, "month": 6, "day": 8, "hour": 10, "minute": 0, "is_leap_month": False}
    for day, hour, term in (("甲子", "甲子", "冬至"), ("己巳", "甲辰", "冬至"), ("甲戌", "壬申", "冬至"), ("甲子", "戊辰", "冬至"),
                            ("己卯", "丙戌", "夏至"), ("壬戌", "癸亥", "芒种"), ("戊辰", "壬子", "大雪")):
        yield {"type": "ganzhi", "year": "甲子", "month": "丙寅", "day": day, "hour": hour, "jieqi": term}
    for kind, values, rules in RULES:
        yield {"type": kind, **values, "rules": rules}
    for rules in BAD:
        yield {"type": "solar", **BASE, "rules": rules}
    yield {"type": "solar", **BASE, "fields": FIELDS}
    yield {"type": "ganzhi", **GANZHI, "fields": FIELDS}
    for fields in ([], ["没有"], ["palaces.star"], ["palaces[].星"], ["key[]"], [1]):
        yield {"type": "solar", **BASE, "fields": fields}
    yield {"type": "solar", "year": 2023, "month": 2, "day": 30}
    yield {"type": "lunar", "year": 2023, "month": 6, "day": 1, "is_leap_month": True}


def answer(request):
    values = dict(request)
    kind, rules = values.pop("type"), values.pop("rules", None)
    wanted = "fields" in values
    fields = values.pop("fields", None)
    try:
        result = s.detail(kind, rules, **values)
        return 200, s.select(result, fields) if wanted else result
    except q.PaipanError as error:
        return 400, {"error": {"code": error.code, "message": error.message}}


def leaves(value, path=""):
    """每个值的路径。可能为 null 的对象自己也算一个值。"""
    if isinstance(value, dict):
        for key, item in value.items():
            yield from leaves(item, f"{path}.{key}" if path else key)
    elif isinstance(value, list) and value and isinstance(value[0], dict):
        for item in value:
            yield from leaves(item, path + "[]")
    else:
        yield path, value


def type_of(value):
    if isinstance(value, bool):
        return "布尔"
    if isinstance(value, int):
        return "整数"
    if isinstance(value, str):
        return "文字"
    if isinstance(value, list):
        inner = [t for t in (type_of(v) for v in value) if t]
        return f"{inner[0]}数组" if inner else "数组"
    return None


def build():
    rows, types, examples, nullable = [], {}, {}, set()
    for request in requests():
        status, body = answer(request)
        rows.append({"request": request, "status": status, "body": body})
        if status != 200 or "fields" in request:
            continue
        for path, value in leaves(body):
            if value is None:
                nullable.add(path)
            elif path not in types or types[path] == "数组":
                types[path] = type_of(value)
            if value not in (None, []):
                examples.setdefault(path, value)
    nullable -= {"calendar"}
    paths = [p for p in MEANINGS if p in types or p in nullable]
    missing = (set(types) | nullable) - set(MEANINGS)
    unused = set(MEANINGS) - set(types) - nullable
    if missing or unused:
        raise SystemExit(f"缺说明：{sorted(missing)}\n多余：{sorted(unused)}")
    fields = []
    for path in paths:
        row = {"path": path, "type": types.get(path, "对象"), "meaning": MEANINGS[path]}
        if path.startswith("grids."):
            row["meaning"] += "，三行三列，与屏幕上的九宫位置相同"
            row["type"] = "三行三列数组"
        if path in nullable or path.startswith("calendar."):
            row["nullable"] = True
        if path in examples and not isinstance(examples[path], dict):
            row["example"] = examples[path]
        fields.append(row)
    dump = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    return {
        "fields.json": "[\n" + ",\n".join(dump(f) for f in fields) + "\n]\n",
        "rules.json": json.dumps(s.default_rules(), ensure_ascii=False, indent=1) + "\n",
        "samples.jsonl": "".join(dump(r) + "\n" for r in rows),
    }


def main():
    stale = []
    for name, text in build().items():
        path = OUT / name
        if "--check" in sys.argv:
            if not path.exists() or path.read_text("utf-8") != text:
                stale.append(name)
        else:
            path.write_text(text, "utf-8", newline="\n")
    if stale:
        raise SystemExit("需要重新生成：" + "、".join(stale))


if __name__ == "__main__":
    main()
