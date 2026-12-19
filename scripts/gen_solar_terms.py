"""生成精确节气和日期样本。需要保留旧核心提交的 Git 历史。

验证环境为 Python 3.12、skyfield==1.55、jplephem==2.24、numpy==1.26.2、
ephem==4.1.5、zhdate==0.1。独立复核另用 pyswisseph==2.10.3.2。
从 https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp
取得星历，放在工作区外或忽略目录。生成和字节校验不访问网络。

python scripts/gen_solar_terms.py de440s.bsp --check
python scripts/gen_solar_terms.py de440s.bsp --verify --edges
python scripts/gen_solar_terms.py de440s.bsp --write

1972 年前用 UT1，之后用 UTC，均固定加八小时。未来闰秒冻结在当前已发布
的 TAI−UTC = 37 秒，不能把现代闰秒表倒推到 1900 年。北京时间舍秒取分。
"""
import argparse
from bisect import bisect_right
import datetime as dt
import hashlib
import json
from pathlib import Path
import subprocess
import types

import numpy as np
import skyfield
from skyfield.api import load, load_file
from skyfield.framelib import ecliptic_frame

ROOT = Path(__file__).resolve().parents[1]
# 每次从固定输入重新生成，避免重复追加边界样本或把被测实现反用作标准。
BASE = "a5b38958753a90f67aa12d0e7ca649042606b5be"
DE440S = "c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2"
CALENDAR = "data/calendar_1900_2100.json"
BOUNDARY_YEARS = (1900, 1984, 2000, 2023, 2024, 2025, 2026, 2033, 2100)
HKO = "https://www.hko.gov.hk/en/gts/astronomy/data/files/24SolarTerms_{}.xml"
CASES = [(year, index) for year in range(1900, 2101) for index in range(24)]


def crossings(ts, eph):
    earth, sun = eph["earth"], eph["sun"]
    year, index = np.array(CASES).T
    target = (285 + 15 * index) % 360

    def error(tt):
        apparent = earth.at(ts.tt_jd(tt)).observe(sun).apparent()
        lon = apparent.frame_latlon(ecliptic_frame)[1].degrees
        return (lon - target + 180) % 360 - 180

    # 每月的两个交节时刻从 5、20 日开始求根，割线法只在根附近才需要精确速度。
    tt = ts.tt(year, 1 + index // 2, 5 + 15 * (index % 2), 12).tt
    delta = error(tt)
    step = -delta  # 视黄经的初始速度约为每天一度。
    for _ in range(6):
        tt = tt + step
        next_delta = error(tt)
        if np.max(np.abs(next_delta)) < 1e-9:
            return tt
        speed = np.divide(next_delta - delta, step, out=np.ones_like(step), where=np.abs(step) > 1e-7)
        step, delta = -next_delta / speed, next_delta
    raise ArithmeticError("视黄经未收敛")


def baseline(name):
    return subprocess.check_output(["git", "show", f"{BASE}:{name}"], cwd=ROOT).decode("utf-8")


def legacy_core():
    path = "legacy/spadigix/spadigix_core.py"
    module = types.ModuleType("reference_core")
    exec(compile(baseline(path), f"{BASE}:{path}", "exec"), module.__dict__)
    return module


def beijing(ts, tt):
    t = ts.tt_jd(tt)
    times = []
    for (year, _), ut1, utc in zip(CASES, t.ut1, t.utc_datetime()):
        if year < 1972:
            value = dt.datetime(2000, 1, 1, 12) + dt.timedelta(days=float(ut1 - 2451545))
        else:
            value = utc.replace(tzinfo=None)
        times.append(value + dt.timedelta(hours=8))
    return times


def verify(ts, tt, times, names):
    import swisseph as swe
    import urllib.request
    from xml.etree import ElementTree

    # 两种独立星历都先在 TT 下求交点，再统一转换民用时间，以免混入 ΔT 模型差异。
    independent = np.array([
        swe.solcross((285 + 15 * i) % 360, swe.julday(y, 1 + i // 2, 1), swe.FLG_MOSEPH)
        for y, i in CASES
    ])
    errors = np.abs(independent - tt) * 86400
    worst = int(np.argmax(errors))
    diffs = np.abs(np.array([
        (a.replace(second=0, microsecond=0) - b.replace(second=0, microsecond=0)).total_seconds() / 60
        for a, b in zip(times, beijing(ts, independent))
    ]))
    print(f"Moshier 最大时差 {errors[worst]:.4f} 秒，{times[worst]} {names[worst % 24]}，"
          f"舍秒后不同 {np.count_nonzero(diffs)} 项，超过 1 分钟 {np.count_nonzero(diffs > 1)} 项")
    for i in np.flatnonzero((errors > 60) | (diffs > 1)):
        print(times[i], names[i % 24], errors[i])

    # 天文台公开表按分钟刊印，另报舍秒差和按最近分钟比较的结果。
    for y in (2023, 2024, 2025, 2026):
        with urllib.request.urlopen(HKO.format(y), timeout=30) as response:
            rows = ElementTree.fromstring(response.read()).findall("Data")
        if len(rows) != 24:
            raise ValueError(f"{y} 年天文台条目不齐")
        errors = []
        for i, row in enumerate(rows):
            date = f"{y}-{row.findtext('M')}-{row.findtext('D')} {row.findtext('hm')}"
            ref = dt.datetime.strptime(date, "%Y-%m-%d %H:%M")
            value = times[(y - 1900) * 24 + i]
            seconds = (value - ref).total_seconds()
            if abs(seconds) >= 30:
                print("复核", names[i], value, ref)
            errors.append(seconds)
        print(f"天文台 {y} 年，最大差 {max(map(abs, errors)):.3f} 秒，"
              f"舍秒后差一分钟 {sum(-60 <= s < 0 or 60 <= s < 120 for s in errors)} 项，"
              f"按最近分钟不同 {sum(abs(s) >= 30 for s in errors)} 项")


def edges(times, names):
    for period, threshold, label in ((86400, 120, "午夜两分钟内"), (60, 5, "整分前后五秒内")):
        lines = {}
        for (year, i), t in zip(CASES, times):
            seconds = (t - dt.datetime.combine(t.date(), dt.time())).total_seconds() % period
            if min(seconds, period - seconds) <= threshold:
                text = f"{names[i]} {t:%m-%d %H:%M:%S}.{t.microsecond // 1000:03d}"
                lines.setdefault(year, []).append(text)
        print(f"**{label}，共 {sum(map(len, lines.values()))} 项**\n")
        for year, entries in lines.items():
            print(f"- {year} 年 " + "，".join(entries))
        print()


def calendar_text(original, data, minutes):
    changes = []
    for key, old in data["solar_terms"].items():
        new = [t.strftime("%m-%d %H:%M") for t in minutes[int(key)]]
        for name, before, after in zip(data["solar_term_names"], old, new):
            if before != after[:5]:
                changes.append((int(key), name, before, after))
        # 旧文件各部分的空白格式不同，只替换节气行，农历部分逐字节保留。
        prefix = f'"{key}":'
        line = prefix + compact(old)
        if original.count(line) != 1:
            raise ValueError(f"无法识别 {key} 年的原始节气日期")
        original = original.replace(line, prefix + compact(new))
    print("跨日", changes)
    if changes != [(1951, "冬至", "12-22", "12-23 00:00")]:
        raise ValueError("跨日条目与已核对的清单不符")
    return original


def compact(row):
    return json.dumps(row, ensure_ascii=False, separators=(",", ":"))


def sample(core, solar, names, minutes):
    year, month, day, hour, minute = solar
    term = names[bisect_right(minutes[year], dt.datetime(*solar)) - 1]
    # 旧版只把日期传给节气函数。用该行的完整时刻判定节气，其余完全走旧版。
    core._solar_term_for_date = lambda *_: term
    result = core.build_chart_from_solar(year, month, day, hour, minute)
    lunar = core.ZhDate.from_datetime(dt.datetime(year, month, day))
    number = core._GONGHAO[result.qiju] + 1
    return {
        "solar": solar,
        "lunar": [lunar.lunar_year, lunar.lunar_month, lunar.lunar_day, lunar.leap_month],
        "header": result.header_text,
        "board": f"{result.yinyang_dun}{number}局-{result.hour_ganzhi}",
    }


def samples(path, core, names, minutes):
    lines = []
    changes = 0
    for line in baseline(path).splitlines():
        old = json.loads(line)
        solar = old["solar"]
        value = dt.datetime(*solar)
        row = sample(core, solar, names, minutes)
        if old.keys() != row.keys() or old["lunar"] != row["lunar"]:
            raise ValueError(f"字段或农历变化 {solar}")
        if (value.year, value.month, value.day) in (
            (1951, 12, 22), (1951, 12, 23), (2084, 3, 19), (2084, 3, 20)
        ):
            print("跨日附近原样本", old, row)
        if row != old:
            changes += 1
            if not any(t.date() == value.date() and value < t for t in minutes[value.year]):
                raise ValueError(f"交节日交节之前以外的旧样本变化 {solar}")
        lines.append(compact(row))
    count = len(lines)
    if path == "golden/solar.jsonl":
        for year in BOUNDARY_YEARS:
            for t in minutes[year][2 if year == 1900 else 0:]:
                for instant in (t - dt.timedelta(minutes=1), t):
                    solar = list(instant.timetuple()[:5])
                    lines.append(compact(sample(core, solar, names, minutes)))
    print(f"{path} 原 {count} 行，变化 {changes} 行，新增 {len(lines) - count} 行")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ephemeris", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="更新三份数据文件")
    mode.add_argument("--check", action="store_true", help="核对工作区文件是否逐字节一致")
    parser.add_argument("--verify", action="store_true", help="用 Moshier 和香港天文台在线资料复核")
    parser.add_argument("--edges", action="store_true", help="列出靠近午夜和分钟边界的时刻")
    args = parser.parse_args()
    if hashlib.sha256(args.ephemeris.read_bytes()).hexdigest() != DE440S:
        raise ValueError("请使用核对过的 JPL DE440s 星历")
    ts = load.timescale(builtin=True)
    if skyfield.__version__ != "1.55" or ts.leap_offsets[-1] != 37:
        raise ValueError("请按脚本说明固定 Skyfield 版本与闰秒表")
    eph = load_file(str(args.ephemeris))
    try:
        tt = crossings(ts, eph)
    finally:
        eph.close()
    times = beijing(ts, tt)
    original = baseline(CALENDAR)
    data = json.loads(original)
    names = data["solar_term_names"]
    if args.verify:
        verify(ts, tt, times, names)
    if args.edges:
        edges(times, names)
    minutes = {year: [] for year in range(1900, 2101)}
    for (year, _), t in zip(CASES, times):
        minutes[year].append(t.replace(second=0, microsecond=0))
    # 唯一例外（#15）。冻结闰秒得 2084-03-20 00:00:47.097，未来自转和闰秒有不确定性。
    # 香港天文台公布的春分和旧表均为 19 日，按裁定取当天最后一分钟，不改变全局时间模型。
    # https://www.hko.gov.hk/tc/gts/time/calendar/pdf/files/2084.pdf
    spring = names.index("春分")
    if minutes[2084][spring] != dt.datetime(2084, 3, 20, 0, 0):
        raise ValueError("2084 年春分计算值发生变化，请重新核对例外")
    minutes[2084][spring] = dt.datetime(2084, 3, 19, 23, 59)
    print("唯一例外：2084 年春分采用 03-19 23:59，独立核对及边界清单仍列原始时刻")
    files = {CALENDAR: calendar_text(original, data, minutes)}
    core = legacy_core()
    for path in ("golden/solar.jsonl", "golden/leap_months.jsonl"):
        files[path] = samples(path, core, names, minutes)
    for path, text in files.items():
        expected = text.encode("utf-8")
        if args.write:
            (ROOT / path).write_bytes(expected)
        if args.check and (ROOT / path).read_bytes() != expected:
            raise ValueError(f"工作区内容和生成内容不同 {path}")
        print(path, hashlib.sha256(expected).hexdigest())


if __name__ == "__main__":
    main()
