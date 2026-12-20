"""生成官方 API 的说明文档网页 client/cmd/qmdj-api/site/index.html。

    python python/build_official_docs.py          重新生成
    python python/build_official_docs.py --check  只检查是否与代码一致

页面上的返回示例都由 qmdj_paipan、qmdj_steps 现算，不手写。
"""
import json
import sys
from html import escape
from pathlib import Path
from urllib.parse import quote

import qmdj_paipan as q
import qmdj_steps as s

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "client" / "cmd" / "qmdj-api" / "site" / "index.html"
ORIGIN = "https://qmdj.lfen.ink"
MARK = (ROOT / "assets" / "qmdj.svg").read_text("utf-8").strip()
QR = (ROOT / "assets" / "android-qr.svg").read_text("utf-8").strip().replace("<svg", '<svg role="img" aria-label="安卓版下载地址的二维码"', 1)
SOLAR = {"year": 2026, "month": 12, "day": 20, "hour": 10, "minute": 30}
LEGACY_CALL = f"""from qmdj_paipan import paipan_solar, paipan_lunar

# 公历：{SOLAR["year"]} 年 {SOLAR["month"]} 月 {SOLAR["day"]} 日 {SOLAR["hour"]}:{SOLAR["minute"]}
chart = paipan_solar({", ".join(map(str, SOLAR.values()))})
print(chart["header"])

# 九宫，从坎一到离九
for p in chart["palaces"]:
    print(p["palace"], p["god"], p["star"], p["door"], p["heaven"], p["earth"])

# 农历：2025 年闰六月初八 10:00
chart = paipan_lunar(2025, 6, 8, 10, 0, is_leap_month=True)"""
LUNAR = {"year": 2025, "month": 6, "day": 8, "is_leap_month": True, "hour": 10}
GANZHI = {"year": "丙午", "month": "庚子", "day": "戊辰", "hour": "丁巳", "jieqi": "大雪"}


def text_of(value):
    return json.dumps(value, ensure_ascii=False)


def pretty(value, pad=""):
    """短的数组和对象写在一行，其余分行。"""
    if not isinstance(value, (dict, list)) or not value:
        return text_of(value)
    listed = isinstance(value, list)
    items = [(None, v) for v in value] if listed else list(value.items())
    inner = pad + "  "
    parts = [("" if k is None else text_of(k) + ": ") + pretty(v, inner) for k, v in items]
    left, right = "[]" if listed else "{}"
    if len(text_of(value)) < 64 and not any(isinstance(v, (dict, list)) for _, v in items):
        return left + ", ".join(parts) + right
    return f"{left}\n{inner}" + f",\n{inner}".join(parts) + f"\n{pad}{right}"


def literal(value, python=False):
    """写成代码里的一行。Python 的 True、False、None 与 JSON 不同。"""
    if isinstance(value, dict):
        return "{" + ", ".join(f"{text_of(k)}: {literal(v, python)}" for k, v in value.items()) + "}"
    if isinstance(value, list):
        return "[" + ", ".join(literal(v, python) for v in value) + "]"
    return repr(value) if python and not isinstance(value, str) else text_of(value)


def source(body, python=False, pad=""):
    """请求内容在代码里的写法：一行放不下时折行，每行不超过 58 个字。"""
    line = literal(body, python)
    if len(line) <= 24:
        return line
    inner, lines = pad + "    ", [""]
    for key, value in body.items():
        part = f"{text_of(key)}: {literal(value, python)}"
        if isinstance(value, list) and value and isinstance(value[0], dict):
            part = f"{text_of(key)}: [\n" + "".join(f"{inner}    {literal(v, python)},\n" for v in value)[:-2] + f"\n{inner}]"
        if lines[-1] and len(lines[-1]) + len(part) > 58:
            lines.append("")
        lines[-1] += (", " if lines[-1] else "") + part
    return "{\n" + ",\n".join(inner + line for line in lines) + f"\n{pad}}}"


def call(path, body, whole=False):
    """同一个请求的三种写法。whole 为真时 Python 带上完整的 call 函数。"""
    python = f'result = call("{path}", {source(body, True)})\nprint(result)'
    if whole:
        python = f'''import json, urllib.request

KEY = "qmdj-sk-你的密钥"

def call(path, body):
    request = urllib.request.Request(
        "{ORIGIN}" + path,
        json.dumps(body).encode(),
        {{
            "Authorization": "Bearer " + KEY,
            "Content-Type": "application/json",
            "User-Agent": "my-app/1.0",
        }},
    )
    return json.load(urllib.request.urlopen(request))

{python}'''
    else:
        python = "# call 函数见“快速开始”\n" + python
    curl = f"""curl {ORIGIN}{path} \\
  -H "Authorization: Bearer qmdj-sk-你的密钥" \\
  -H "Content-Type: application/json" \\
  -d '{source(body)}'"""
    script = f"""const response = await fetch("{ORIGIN}{path}", {{
  method: "POST",
  headers: {{
    "Authorization": "Bearer qmdj-sk-你的密钥",
    "Content-Type": "application/json",
  }},
  body: JSON.stringify({source(body, pad="  ")}),
}});
console.log(await response.json());"""
    codes = (("python", "Python", python), ("curl", "curl", curl), ("js", "JavaScript", script))
    tabs = "".join(f'<button data-lang="{k}" aria-selected="{"true" if k == "python" else "false"}">{n}</button>' for k, n, _ in codes)
    blocks = "".join(f'<pre data-code="{k}"{"" if k == "python" else " hidden"}>{escape(v, False)}</pre>' for k, _, v in codes)
    return (f'<div class="block"><div class="bar tabs">{tabs}<span class="grow"></span>'
            f'<a href="#try" data-try="{path}">在线调试</a><button data-copy>复制</button></div>{blocks}</div>')


def reply(value, title="返回"):
    return (f'<div class="block"><div class="bar"><span>{title}</span><span class="grow"></span><button data-copy>复制</button></div>'
            f"<pre data-json>{escape(pretty(value), False)}</pre></div>")


def table(head, rows):
    line = lambda tag, row: "<tr>" + "".join(f"<{tag}>{c}</{tag}>" for c in row) + "</tr>"
    return f'<div class="wrap"><table>{line("th", head)}{"".join(line("td", row) for row in rows)}</table></div>'


def route(path, method="POST 或 GET"):
    return f'<div class="route"><b>{method}</b><span>{path}</span></div>'


def board(chart):
    cells = {(p["row"], p["col"]): p for p in chart["palaces"]}
    html = ""
    for p in (cells[row, col] for row in range(3) for col in range(3)):
        html += (f'<div><span class="god">{p["god"]}</span><span class="star">{p["star"]}</span>'
                 f'<span class="heaven">{"<br>".join(p["heaven"])}</span><span>{"<br>".join(p["earth"])}</span>'
                 f'<span class="door">{p["door"]}{"<small>使</small>" if p["is_zhishi"] else ""}</span><span class="name">{p["palace"]}</span></div>')
    return f'<div class="board" role="img" aria-label="用返回结果画出的九宫">{html}</div>'


PARAMS = ("参数", "类型", "说明")
NEED = '<span class="need">必填。</span>'
TIME = [
    ("<code>year</code> <code>month</code> <code>day</code>", "整数", NEED + "公历日期，1900-02-01 到 2100-12-31"),
    ("<code>hour</code>", "整数", "时，0 到 23，不填为 0"),
    ("<code>minute</code>", "整数", "分，0 到 59，不填为 0。交节当天用它判断在交节之前还是之后"),
]
ERRORS = [
    ("invalid_api_key", 401, "没有带密钥、写错了，或密钥已删除", "检查 <code>Authorization</code> 是不是 <code>Bearer</code> 加一个空格加完整密钥"),
    ("license_required", 403, "密钥所属账号没有有效的激活码", "在客户端里激活，密钥会自动恢复可用"),
    ("rate_limited", 429, "这一分钟的次数用完了", "等 <code>Retry-After</code> 写的秒数再试"),
    ("busy", 429, "同时进行的计算太多", "等前面的请求返回后再发"),
    ("invalid_date", 400, "没有这一天，例如 2 月 30 日", "改日期"),
    ("out_of_range", 400, "超出可以计算的日期", "改日期"),
    ("not_leap_month", 400, "这一年没有闰这个月", "把 <code>is_leap_month</code> 改为 <code>false</code>"),
    ("invalid_ganzhi", 400, "不是六十甲子里的干支", "改干支"),
    ("invalid_jieqi", 400, "不是二十四节气的名字", "改节气"),
    ("invalid_fields", 400, "没有这个值", '到 <a href="#values">计算值目录</a> 查路径'),
    ("invalid_rules", 400, "规则填得不对", "看 <code>message</code> 指出的那一项"),
    ("bad_request", 400, "内容不是正确的 JSON，或参数类型不对", "看 <code>message</code>"),
    ("not_found", 404, "没有这个接口", "检查网址"),
    ("method_not_allowed", 405, "这个接口不支持这种请求方式", "改用 <code>POST</code>"),
    ("body_too_large", 413, "请求内容超过 1 MB", "分几次发"),
    ("auth_unavailable", 503, "暂时无法核对密钥", "过一会儿再试"),
]
RULES = [
    ("<code>dun</code>", "直接指定遁", "<code>阳遁</code> 或 <code>阴遁</code>"),
    ("<code>yuan</code>", "直接指定元", "<code>上元</code>、<code>中元</code> 或 <code>下元</code>"),
    ("<code>ju</code>", "直接指定局数", "1 到 9"),
    ("<code>ju_table</code>", "定局表，只写要改的节气", '<code>{"大雪": [4, 7, 1]}</code>'),
    ("<code>lead_palace</code>", "旬首在哪一宫", "1 到 9"),
    ("<code>target_palace</code>", "时干在哪一宫", "1 到 9"),
    ("<code>zhishi_palace</code>", "值使落在哪一宫", "1 到 9，不能是 5"),
    ("<code>lodge</code>", "中五寄在哪一宫", "1 到 9，不能是 5"),
    ("<code>ring</code>", "外圈八宫的转动次序", "除 5 以外的八个宫号"),
    ("<code>yiqi</code>", "布地盘的次序", "六仪三奇九项重新排列"),
    ("<code>gods</code> <code>stars</code> <code>doors</code>", "换名称或次序", "8、9、8 个不重复的名字"),
    ("<code>day_change_hour</code>", "几点换日柱", "0 或 23"),
]
GROUPS = {
    "key": "整体", "standard": "整体", "calendar": "历法", "pillars": "四柱", "dingju": "定局", "dipan": "地盘", "xunshou": "旬首", "shigan": "时干",
    "tianpan": "天盘", "bashen": "八神", "jiuxing": "九星", "bamen": "八门", "palaces": "九宫", "grids": "九宫表格",
}


def values():
    """计算值目录，内容来自 docs/api/fields.json。"""
    groups = {}
    for field in json.loads((ROOT / "docs" / "api" / "fields.json").read_text("utf-8")):
        groups.setdefault(GROUPS[field["path"].split(".")[0].split("[")[0]], []).append(field)
    html = ""
    for name, fields in groups.items():
        rows = "".join(
            f'<tr data-row><td>{f["path"]}</td><td>{f["type"]}</td><td>{escape(f["meaning"])}</td>'
            f'<td>{escape(text_of(f["example"]), False) if "example" in f else ""}</td></tr>' for f in fields)
        html += (f'<section data-group><h3>{name}<small>{len(fields)} 个</small></h3><div class="wrap"><table class="values">'
                 f"<tr><th>路径</th><th>类型</th><th>含义</th><th>例子</th></tr>{rows}</table></div></section>")
    return html, sum(map(len, groups.values()))


def only(fields, kind="solar", rules=None, **time):
    return s.select(s.detail(kind, rules, **time), fields)


def content():
    """每一页：分组、编号、标题、一句话、正文、右侧。"""
    chart, steps = q.paipan_solar(**SOLAR), s.detail("solar", **SOLAR)
    catalog, count = values()
    some = ["key", "dingju.ju_name", "bamen.path", "palaces[].star.text"]
    wrong = {"year": 2023, "month": 2, "day": 30}
    try:
        s.detail("solar", **wrong)
    except q.PaipanError as error:
        problem = {"code": error.code, "message": error.message}
    batch = {"items": [{"type": "solar", **SOLAR}, {"type": "ganzhi", **GANZHI}, {"type": "solar", **wrong}], "fields": ["key"]}
    results = [{"ok": True, "data": only(["key"], **SOLAR)}, {"ok": True, "data": only(["key"], "ganzhi", **GANZHI)}, {"ok": False, "error": problem}]
    day = {"year": 2026, "month": 12, "day": 20}
    span = {"start": day, "end": {**day, "hour": 6}, "every_minutes": 120, "fields": ["key"]}
    moments = [{**day, "hour": hour, "minute": 0} for hour in (0, 2, 4)]
    changed = {**SOLAR, "rules": {"ju": 5}, "fields": ["key", "standard", "dingju.ju_name"]}
    lunar_day = {"type": "lunar", "year": 2025, "month": 6, "day": 8, "is_leap_month": True}
    terms = [{**s._term(i), "start": s._stamp(q._year(2026)[0][i])} for i in (0, 1)]
    when = f'{SOLAR["year"]} 年 {SOLAR["month"]} 月 {SOLAR["day"]} 日 {SOLAR["hour"]} 时 {SOLAR["minute"]} 分'

    pages = [
        ("开始", "start", "快速开始", "把时间发过来，就能得到一张排好的盘。",
         "<ol><li><a href="#download">下载客户端</a>，安装后登录并激活。</li><li>点右下角“API 服务”，选“官方 API”，创建一个密钥并保存好。</li>"
         "<li>把代码里的 <code>qmdj-sk-你的密钥</code> 换成你的密钥，运行。</li></ol>"
         '<p>不想写代码，可以先在 <a href="#try">在线调试</a> 里试。</p>'
         f'<h3>地址</h3>{route(ORIGIN, "HTTPS")}<p>发送和返回的内容都是 JSON，时间都是北京时间。</p>'
         f'<h3>这次请求算的是什么</h3><p>{when}：{steps["dingju"]["ju_name"]}，值符{chart["zhifu"]["star"]}，值使{chart["zhishi"]["door"]}门。'
         "旁边的九宫就是用返回的 <code>palaces</code> 画出来的。</p>",
         call("/v1/paipan/solar", SOLAR, True) + board(chart)),

        ("开始", "download", "下载客户端", "排盘、创建密钥都在客户端里。这里下载的始终是最新版。",
         '<div class="apps"><section><h3>Windows</h3><p>Windows 10 或 11（64 位），约 11 MB</p><a class="go" href="/download">下载 Windows 版</a></section>'
         '<section><h3>安卓</h3><p>安卓 8.0 以上</p><a class="go" href="/download/android">下载安卓版</a></section>'
         f'<figure>{QR}<figcaption>手机扫码下载安卓版</figcaption></figure></div>'
         "<h3>在电脑上安装</h3><ol><li>打开下载好的文件，按提示安装，不需要管理员权限。</li><li>用邮箱注册并登录。</li>"
         "<li>填入激活码，就可以排盘了。激活码由软件作者发放。</li></ol>"
         '<p class="note">如果 Windows 提示“已保护你的电脑”，点“更多信息”，再点“仍要运行”。出现这个提示，是因为安装包还没有数字签名。</p>'
         "<h3>在安卓手机上安装</h3><ol><li>用手机自带的相机或浏览器扫上面的二维码。微信里扫码打不开下载，请选“在浏览器打开”。</li>"
         "<li>下载完点开文件。手机询问时，允许浏览器“安装未知应用”。</li><li>用同一个邮箱登录，再填激活码。电脑和手机各占一台设备。</li></ol>"
         '<p>只想要排盘函数，或想用原来的旧客户端，请看 <a href="#legacy">旧版和 Python 文件</a>。</p>'
         "<h3>更新</h3><p>有新版本时客户端会提醒，点一下就能更新，不用再来这里下载。登录状态和设置都会保留。</p>"
         '<h3>想先了解排盘</h3><p><a href="/guide">排盘规则图解</a> 把每一步都做成了动画，不装客户端也能看。</p>', None),

        ("开始", "legacy", "旧版和 Python 文件", "一个压缩包，里面有排盘函数、旧客户端的源码和旧客户端程序。",
         '<p class="get"><a class="go" href="/download/qmdj-legacy.zip">下载压缩包</a><span>ZIP，约 20 MB。不用登录，不用激活，断网也能用</span></p>'
         + table(("文件", "是什么", "怎么用"), [
             ("<code>qmdj_paipan.py</code>", "排盘函数。输入时间，返回整张盘", "放到自己的程序旁边调用。要有 Python 3.9 以上，不用装别的"),
             ("<code>SpaDigiX.exe</code>", "旧客户端", "先解压，再双击打开。Windows 10 或 11（64 位）"),
             ("<code>SpaDigiX.py</code>", "旧客户端的源码，界面和计算都在这一个文件里", "<code>pip install PyQt6 pywin32</code> 后用 Python 运行"),
             ("<code>使用说明.txt</code>", "上面三个文件的用法", "")])
         + "<h3>和原来的旧版相比</h3><ul><li>农历可以选闰月，“获取当前时间”也能正确填入闰月。</li><li>交节当天按交节的时刻区分前后，精确到分。</li>"
         "<li>不存在的日期会给出提示，不会闪退。</li><li>打开就能用，不用登录。窗口缩小时文字不会被挡住。</li></ul>"
         "<p>旧版不再加新功能。新功能都在 <a href=\"#download\">新客户端</a> 里，两者排出来的盘相同。</p>",
         '<div class="block"><div class="bar"><span>调用排盘函数</span><span class="grow"></span><button data-copy>复制</button></div><pre>'
         + escape(LEGACY_CALL, False) + "</pre></div>" + reply({k: chart[k] for k in ("board_key", "header", "pillars", "jieqi")}, "运行结果，这里只列出四项")),

        ("开始", "key", "密钥", "每个请求都要带上密钥，服务器靠它认出是谁在调用。",
         "<p>放在请求头里，写法固定：</p><pre>Authorization: Bearer qmdj-sk-你的密钥</pre>"
         "<ul><li>在客户端的“API 服务”里创建和删除，每个账号最多 5 个。</li><li>完整密钥只在创建后显示一次。丢了就删掉，再建一个。</li>"
         "<li>删除后最多 5 分钟失效。</li><li>账号的激活码到期后，密钥也不能用；重新激活后自动恢复。</li></ul>"
         '<p class="note">不要把密钥写进网页、手机应用或公开的代码，别人看到就能用掉你的次数。做网站时，请由自己的服务器来调用。密钥也不能写在网址里，那样会被拒绝。</p>'
         "<h3>不用密钥的地址</h3>"
         + table(("地址", "内容"), [
             ("<code>/health</code>", "服务是否正常"), ("<code>/openapi.json</code>", '<a href="/openapi.json">OpenAPI 描述</a>，可导入 Postman、Apifox 等工具'),
             ("<code>/v1/fields</code>", "全部计算值的路径和含义"), ("<code>/v1/rules</code>", "默认规则的全部数据")]),
         reply({"error": {"code": "invalid_api_key", "message": "密钥不正确或已删除"}}, "密钥不对时，状态 401")),

        ("开始", "choose", "官方还是本机", "两种 API 的接口和返回值完全相同，只是计算的地方不同。",
         table(("", "官方 API", "本机 API"), [
             ("地址", f"<code>{ORIGIN}</code>", "<code>http://127.0.0.1:8765</code>"), ("能从哪里调用", "任何能上网的地方", "只有开着客户端的这台电脑"),
             ("密钥", "要", "不要"), ("客户端", "不用开着", "要开着并登录"), ("次数", "每个密钥每分钟 60 次", "不限"),
             ("同时请求", "每个密钥最多 2 个", "默认 4 个，可以在客户端的 API 服务面板里调高")])
         + "<p>要在服务器、手机或别的电脑上用，选官方 API。数据量很大、没有网络，或不想让时间离开自己的电脑，选本机 API。</p>"
         "<p>写好的程序从一种换到另一种，只要改地址，再加上或去掉密钥那一行。</p>"
         '<p class="note">官方 API 不保存你发来的时间和计算结果，只统计每个密钥的调用次数。</p>',
         call("/v1/detail/solar", {**SOLAR, "fields": ["key"]}) + reply(only(["key"], **SOLAR))),

        ("开始", "try", "在线调试", "填上密钥，直接在这里发请求。",
         '<div class="field"><label for="tryKey">密钥</label><input id="tryKey" type="password" autocomplete="off" spellcheck="false" placeholder="qmdj-sk-…">'
         "<small>只用于这个页面的请求，不会保存，刷新后要重新填。</small></div>"
         '<div class="field"><label for="tryPath">接口</label><select id="tryPath">{{options}}</select></div>'
         '<div class="field"><label for="tryBody">请求内容</label><textarea id="tryBody" spellcheck="false"></textarea></div>'
         '<div class="actions"><button class="go" id="trySend">发送</button><button id="tryReset">恢复示例</button></div>',
         '<div class="block"><div class="bar"><span id="tryState" role="status">还没有发送</span><span class="grow"></span><button data-copy>复制</button></div>'
         '<pre id="tryOut">结果会显示在这里。</pre></div>'
         '<p class="tip" id="tryTip" hidden></p>'
         '<figure class="drawn" id="tryBoard" hidden><figcaption><b id="tryJu"></b><span id="tryWhen"></span>'
         '<span class="pager" id="tryPager" hidden><button id="tryPrev" aria-label="上一张">上一张</button><i id="tryCount"></i><button id="tryNext" aria-label="下一张">下一张</button></span></figcaption>'
         '<div class="board" id="tryGrid" role="img"></div>'
         '<p class="legend"><span class="god">八神</span><span class="star">九星</span><span class="heaven">天盘</span><span>地盘</span><span class="door">八门</span><span class="name">宫</span></p></figure>'),

        ("接口", "paipan", "排盘", "给一个时间，返回排好的九宫。",
         "<h3>按公历</h3>" + route("/v1/paipan/solar") + table(PARAMS, TIME)
         + "<h3>按农历</h3>" + route("/v1/paipan/lunar") + "<p>参数相同，日期写农历，再加一项：</p>"
         + table(PARAMS, [("<code>is_leap_month</code>", "布尔", '是不是闰月，不填为 <code>false</code>。闰六月写 <code>"month": 6, "is_leap_month": true</code>')])
         + "<h3>按干支</h3>" + route("/v1/paipan/ganzhi") + "<p>直接给四柱和节气：</p>"
         + table(PARAMS, [("<code>year</code> <code>month</code> <code>day</code> <code>hour</code>", "文字", NEED + "四柱，例如 <code>丙午</code>。不检查四柱之间是否对得上"),
                          ("<code>jieqi</code>", "文字", NEED + "节气，例如 <code>大雪</code>")])
         + "<p>没有对应的日期，所以返回里的 <code>solar</code>、<code>lunar</code> 是 <code>null</code>。</p>"
         + "<h3>按现在的时间</h3>" + route("/v1/paipan/now") + "<p>不用参数，按请求到达时的北京时间排盘。</p><h3>返回</h3>"
         + table(("值", "说明"), [
             ("<code>board_key</code>", "这张盘的唯一标识：遁、局数、时柱"), ("<code>pillars</code>", "年、月、日、时四柱"),
             ("<code>jieqi</code> <code>dun</code> <code>yuan</code> <code>ju</code>", "节气、遁、元、局"),
             ("<code>xunshou</code> <code>zhifu</code> <code>zhishi</code>", "旬首、值符星、值使门，后两者带有所落的宫"),
             ("<code>palaces</code>", "九宫，按宫号 1 到 9。<code>row</code>、<code>col</code> 是画图时的行和列，从 0 起，上南下北"),
             ("<code>god</code> <code>star</code> <code>door</code>", "八神、九星、八门。中五没有神和门，是空文字"),
             ("<code>earth</code> <code>heaven</code>", "地盘、天盘。坤二与中五寄在一起，所以有两项；中五的天盘为空")]),
         call("/v1/paipan/solar", SOLAR) + reply({**chart, "palaces": [chart["palaces"][0], "其余八宫写法相同"]})),

        ("接口", "detail", "每一步的计算值", f"除了最终的盘，还返回计算中的每一个值，共 {count} 个。",
         route("/v1/detail/solar") + route("/v1/detail/lunar") + route("/v1/detail/ganzhi") + route("/v1/detail/now")
         + '<p>时间参数与 <a href="#paipan">排盘</a> 相同，另外可以加两项：</p>'
         + table(PARAMS, [("<code>fields</code>", "文字数组", '只要哪几个值，见 <a href="#fields">只取几个值</a>'), ("<code>rules</code>", "对象", '改规则重算，见 <a href="#rules">改规则重算</a>')])
         + "<h3>返回</h3><p>按计算的先后分组：</p>"
         + table(("组", "内容"), [
             ("<code>calendar</code>", "公历、农历、星期、当前和下一个节气的时刻、时辰。干支输入为 <code>null</code>"), ("<code>pillars</code>", "四柱的序号、阴阳、五行、纳音、旬空"),
             ("<code>dingju</code>", "定局：元、遁、三元各是几局、最终的局"), ("<code>dipan</code>", "地盘怎么布"), ("<code>xunshou</code> <code>shigan</code>", "旬首和时干各在哪一宫"),
             ("<code>tianpan</code>", "天盘转了几格，每一宫从哪里转来"), ("<code>bashen</code> <code>jiuxing</code> <code>bamen</code>", "八神、九星、八门从哪里起、怎么走"),
             ("<code>palaces</code>", "九宫，每一项都有序号、原本的宫、五行和生克"), ("<code>grids</code>", "各层的三行三列表格，可直接放进表格或模型")])
         + '<p>每个值的准确含义见 <a href="#values">计算值目录</a>。</p>',
         call("/v1/detail/solar", SOLAR) + reply({k: steps[k] for k in ("key", "standard", "dingju", "xunshou", "bamen")}, "返回，这里只列出五组")),

        ("接口", "batch", "批量计算", "一次算很多个互不相关的时间，最多 1000 个。",
         route("/v1/batch", "POST") + table(PARAMS, [
             ("<code>items</code>", "对象数组", NEED + "每项是一个时间，另加 <code>type</code>：<code>solar</code>、<code>lunar</code> 或 <code>ganzhi</code>"),
             ("<code>fields</code>", "文字数组", "对全部生效。某一项自己写了就用自己的"), ("<code>rules</code>", "对象", "同上")])
         + "<p>返回的 <code>results</code> 与 <code>items</code> 一一对应。某一个出错时，只有它的 <code>ok</code> 是 <code>false</code>，其余照常。</p><p>整批只算一次调用。</p>",
         call("/v1/batch", batch) + reply({"results": results})),

        ("接口", "range", "按间隔计算", "算一段时间，每隔一定分钟算一次，每次最多 1000 个。",
         route("/v1/range") + table(PARAMS, [
             ("<code>start</code>", "对象", NEED + "从什么时候开始，写公历时间"), ("<code>end</code>", "对象", NEED + "到什么时候为止，不包含这一刻"),
             ("<code>every_minutes</code>", "整数", "每隔多少分钟。一个时辰是 120"),
             ("<code>fields</code> <code>rules</code>", "", '见 <a href="#fields">只取几个值</a> 和 <a href="#rules">改规则重算</a>')])
         + "<p>没算完时，<code>next</code> 是下一次的 <code>start</code>。换上它再请求一次，直到 <code>next</code> 为 <code>null</code>。</p>",
         call("/v1/range", span) + reply({"results": [{"time": m, "data": only(["key"], **m)} for m in moments], "next": None})),

        ("接口", "calendar", "历法", "公历和农历互换，查闰月和交节时刻。",
         "<h3>换算一天</h3>" + route("/v1/calendar/day") + "<p><code>type</code> 填 <code>solar</code>（不填时）或 <code>lunar</code>，其余是日期。返回公历、农历、星期、节气和时辰。</p>"
         + "<h3>农历年的月份</h3>" + route("/v1/calendar/lunar-year") + "<p>给 <code>year</code>，返回这个农历年的每个月、天数和闰月。</p>"
         + "<h3>交节时刻</h3>" + route("/v1/calendar/jieqi") + "<p>给 <code>year</code>，返回这个公历年二十四节气的交节时刻，精确到分。</p>",
         call("/v1/calendar/day", lunar_day) + reply(s.detail(**{"kind" if k == "type" else k: v for k, v in lunar_day.items()})["calendar"])
         + reply({"year": 2026, "terms": terms + ["其余二十二个写法相同"]}, "交节时刻的返回")),

        ("用法", "fields", "只取几个值", "加上 fields，返回就只有你要的值，更小更快。",
         "<p><code>fields</code> 是路径的列表，1 到 200 个。</p><ul><li>用点进入下一层：<code>dingju.ju_name</code></li>"
         "<li>用 <code>[]</code> 表示每一项：<code>palaces[].star.text</code> 得到九个宫的星，依次是 1 到 9 宫</li></ul>"
         "<p>返回的名字就是你写的路径。可以用在 <code>/v1/detail/</code>、<code>/v1/batch</code> 和 <code>/v1/range</code>。</p>"
         "<p>用 <code>GET</code> 时写在网址里，以逗号分隔：<code>?year=2026&amp;month=12&amp;day=20&amp;fields=key,dingju.ju</code></p>",
         call("/v1/detail/solar", {**SOLAR, "fields": some}) + reply(only(some, **SOLAR))),

        ("用法", "rules", "改规则重算", "不同流派的规则不同。加上 rules，就按你的规则重新计算。",
         "<p>只写要改的，其余照旧。前面的一步改了，后面会跟着变。结果里 <code>standard</code> 变成 <code>false</code>，表示这不是标准盘。</p>"
         + table(("规则", "含义", "可以填"), RULES)
         + '<p>只能用 <code>POST</code>，可以用在 <code>/v1/detail/</code>、<code>/v1/batch</code> 和 <code>/v1/range</code>。默认规则的全部数据在 <a href="/v1/rules">/v1/rules</a>。</p>',
         call("/v1/detail/solar", changed) + reply(only(changed["fields"], rules=changed["rules"], **SOLAR))),

        ("用法", "limits", "次数限制", "每个密钥每分钟 60 次，同时最多 2 个请求。",
         '<p>批量计算和按间隔计算，不管里面有多少个时间，都只算一次。要算很多时间，用 <a href="#batch">批量计算</a> 比一个个请求快得多。</p><p>每次计算的返回都带着剩余次数：</p>'
         + table(("响应头", "含义"), [
             ("<code>X-RateLimit-Limit</code>", "每分钟几次"), ("<code>X-RateLimit-Remaining</code>", "还剩几次"),
             ("<code>X-RateLimit-Reset</code>", "还有几秒恢复"), ("<code>Retry-After</code>", "超过次数时才有，等几秒再试")]),
         reply({"error": {"code": "rate_limited", "message": "调用次数过多，请稍后再试"}}, "超过次数时，状态 429")),

        ("用法", "errors", "错误", "出错时状态码不是 200，返回里有 code 和 message。",
         "<p><code>code</code> 固定不变，给程序判断用。<code>message</code> 是中文说明，可以直接给用户看。</p>"
         + table(("code", "状态", "意思", "怎么办"), [(f"<code>{c}</code>", n, m, d) for c, n, m, d in ERRORS]),
         call("/v1/detail/solar", wrong) + reply({"error": problem}, "返回，状态 400")),

        ("参考", "values", "计算值目录", f"全部 {count} 个值的路径、类型和含义。",
         '<input class="search" id="find" type="search" placeholder="搜索路径或含义，例如：旬首" aria-label="搜索计算值">'
         f'<p id="none" hidden>没有找到。换一个词试试，例如“五行”。</p>{catalog}', None),
    ]
    whole = lambda body: {k: v for k, v in body.items() if k != "fields"}  # 取全部值才画得出九宫
    examples = {
        "/v1/paipan/solar": SOLAR, "/v1/paipan/lunar": LUNAR, "/v1/paipan/ganzhi": GANZHI, "/v1/paipan/now": {},
        "/v1/detail/solar": SOLAR, "/v1/detail/lunar": LUNAR, "/v1/detail/ganzhi": GANZHI, "/v1/detail/now": {},
        "/v1/batch": whole(batch), "/v1/range": whole(span), "/v1/calendar/day": {"type": "solar", **day},
        "/v1/calendar/lunar-year": {"year": 2025}, "/v1/calendar/jieqi": {"year": 2026},
    }
    return pages, examples


def build():
    pages, examples = content()
    nav = html = group = ""
    for index, (part, name, title, lead, text, side) in enumerate(pages):
        if part != group:
            nav += f"<h2>{part}</h2>"
            group = part
        nav += f'<a href="#{name}">{title}</a>'
        before = f'<a href="#{pages[index - 1][1]}">上一页：{pages[index - 1][2]}</a>' if index else "<span></span>"
        after = f'<a href="#{pages[index + 1][1]}">下一页：{pages[index + 1][2]}</a>' if index + 1 < len(pages) else ""
        show = f'<div class="show"><div>{side}</div></div>' if side else ""
        html += (f'<article id="{name}"{"" if side else " class=full"}><div class="say"><h1>{title}</h1><p class="lead">{lead}</p>'
                 f'{text}<div class="next">{before}{after}</div></div>{show}</article>\n')
    page = Path(__file__).with_name("official_docs.html").read_text("utf-8")
    options = "".join(f"<option>{path}</option>" for path in examples)
    for mark, value in (("icon", quote(MARK)), ("mark", MARK.replace("<svg", '<svg aria-hidden="true"', 1)), ("nav", nav), ("pages", html), ("options", options), ("examples", text_of(examples))):
        page = page.replace("{{" + mark + "}}", value)
    return page


def main():
    page = build()
    if "--check" not in sys.argv:
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(page, "utf-8", newline="\n")
    elif not OUT.exists() or OUT.read_text("utf-8") != page:
        raise SystemExit("说明文档网页需要重新生成：python python/build_official_docs.py")


if __name__ == "__main__":
    main()
