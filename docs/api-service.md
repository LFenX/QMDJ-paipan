# 本机 API 服务

在客户端右下角打开“API 服务”，这台电脑上的任何程序就能用 HTTP 排盘，并取得**每一步的计算值**。不用看源代码，也能改规则重算。

不想一直开着客户端，或者要在别的设备、服务器上调用，用 [官方 API](official-api.md)：接口和返回值完全相同，只多一个密钥。

```
http://127.0.0.1:8765
```

## 先试一下

浏览器直接打开：

```
http://127.0.0.1:8765/v1/detail/solar?year=2026&month=12&day=20&hour=0&minute=10
```

Python，不用装任何库：

```python
import json, urllib.request

def call(path, **body):
    request = urllib.request.Request("http://127.0.0.1:8765" + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(request))

time = dict(year=2026, month=12, day=20, hour=0, minute=10)
print(call("/v1/detail/solar", **time)["dingju"]["ju_name"])                      # 阴遁巽四局
print(call("/v1/detail/solar", **time, fields=["bamen.path", "grids.star"]))       # 只要这两个值
print(call("/v1/detail/solar", **time, rules={"ju": 5})["key"])                   # 改成五局重算
```

## 接口

所有接口都能用 `POST` 加 JSON。没有 `rules` 和列表参数时也能用 `GET`。

| 接口 | 作用 |
|---|---|
| `/v1/paipan/solar` `lunar` `ganzhi` `now` | 最终的盘，与 [`contract.md`](contract.md) 相同 |
| `/v1/detail/solar` `lunar` `ganzhi` `now` | 最终的盘加每一步的计算值 |
| `/v1/batch` | 一次算多个时间 |
| `/v1/range` | 一段时间里每隔多久算一次 |
| `/v1/calendar/day` | 公历、农历互换。`type` 填 `solar`（不填时）或 `lunar`，其余参数同该类型，只给日期即可。返回下表的 `calendar` 一组 |
| `/v1/calendar/lunar-year?year=2025` | 该农历年的月份、天数和闰月，格式见 [`client-api.md`](client-api.md#历法) |
| `/v1/calendar/jieqi?year=2026` | 该公历年二十四节气的交节时刻，按时间先后：`{"year": 2026, "terms": [{"name": "小寒", "index": 23, "kind": "节", "start": "2026-01-05 16:23"}, …]}` |
| `/v1/fields` | 每个值的路径、类型、含义、例子，即 [`api/fields.json`](api/fields.json) |
| `/v1/rules` | 本程序用的全部规则数据，即 [`api/rules.json`](api/rules.json) |
| `/health` | `{"ok": true, "version": "…"}` |
| `/openapi.json` | OpenAPI 3.1 描述，可导入各种工具 |
| `/` | 说明页，列出全部接口和值，能直接试用 |

输入时间的字段见 [`contract.md`](contract.md)。`hour`、`minute` 不填为 0。

## 有哪些值

`/v1/detail/` 返回 190 多个值，按计算的先后分组：

| 组 | 内容 |
|---|---|
| `calendar` | 公历、农历、星期、当前和下一个节气的时刻与相距分钟、时辰 |
| `pillars` | 四柱：干支、序号、天干地支、阴阳、五行、纳音、旬、旬空 |
| `dingju` | 定局：日柱序号、元、遁、三元各是几局、最终局数 |
| `dipan` | 地盘：六仪三奇依次落在哪里 |
| `xunshou` `shigan` | 旬首和时干各在哪一宫，距旬首几个时辰 |
| `tianpan` | 天盘：转了几格，每一宫从哪里转来 |
| `bashen` `jiuxing` `bamen` | 八神、九星、八门：从哪里起、怎么走、每一步经过哪里 |
| `palaces` | 九宫，每一项都有文字、序号、原本的宫、五行，以及与所在宫的生克 |
| `grids` | 各层的三行三列表格，文字和数字各一份，适合直接放进表格或模型 |

干支输入没有日期，`calendar` 为 `null`。

**只取几个值**：加 `fields`，写路径。`[]` 表示每一宫或每一项：

```json
{"year": 2026, "month": 12, "day": 20, "fields": ["key", "palaces[].star.text"]}
→ {"key": "阴遁4局-壬子", "palaces[].star.text": ["天蓬", "天芮", …]}
```

`GET` 时用逗号分隔：`&fields=key,dingju.ju`。

## 改规则重算

给 `/v1/detail/`、`/v1/batch` 或 `/v1/range` 加 `rules`，只写要改的，其余照旧。结果里 `standard` 会变成 `false`，提醒这不是本程序的标准盘。

`/v1/paipan/` 总是标准盘，带了 `rules` 会返回 `invalid_rules`，带了 `fields` 会返回 `invalid_fields`，不会悄悄忽略。

| 规则 | 含义 | 可以填 |
|---|---|---|
| `dun` `yuan` `ju` | 直接指定遁、元、局数 | `阳遁` `阴遁`；`上元` `中元` `下元`；1 到 9 |
| `ju_table` | 定局表，只写要改的节气 | `{"大雪": [4, 7, 1]}` |
| `lead_palace` `target_palace` `zhishi_palace` | 直接指定旬首宫、时干宫、值使落宫 | 宫号，值使不能是 5 |
| `lodge` | 中五寄在哪一宫 | 宫号，不能是 5 |
| `ring` | 外圈的转动次序 | 除 5 以外的八个宫号 |
| `yiqi` | 布地盘的次序 | 九项重新排列 |
| `gods` `stars` `doors` | 换名称或次序 | 8、9、8 个不重复的名字 |
| `day_change_hour` | 几点换日柱 | 0（本程序）或 23 |

每一步都接着上一步的结果算，所以改了前面的，后面会跟着变。指定了 `ju`，就不再用 `yuan` 和 `ju_table` 查局。

## 一次算很多

```json
POST /v1/batch
{"items": [{"type": "solar", "year": 2026, "month": 12, "day": 20}, {"type": "ganzhi", …}], "fields": ["key"], "rules": {}}
→ {"results": [{"ok": true, "data": {…}}, {"ok": false, "error": {"code": "…", "message": "…"}}]}

POST /v1/range
{"start": {"year": 2026, "month": 1, "day": 1}, "end": {"year": 2026, "month": 2, "day": 1}, "every_minutes": 120, "fields": ["key"]}
→ {"results": [{"time": {"year": 2026, "month": 1, "day": 1, "hour": 0, "minute": 0}, "data": {…}}], "next": null}
```

- 每次最多 1000 个。`range` 超出时 `next` 给出下一次的 `start`，接着请求即可。`end` 不包含在内。
- `batch` 里一个出错不影响其他。`fields` 和 `rules` 对全部生效，某一项自己写了就用自己的。
- 请求体不超过 1 MB。

## 错误

HTTP 状态 400，`{"error": {"code": "…", "message": "中文说明"}}`。`code` 除 [`contract.md`](contract.md) 里的，另有：

| code | 状态 | 含义 |
|---|---|---|
| `invalid_rules` | 400 | `rules` 填得不对 |
| `invalid_fields` | 400 | 没有这个值 |
| `sign_in_required` `license_required` | 403 | 客户端没登录或没激活 |
| `not_found` `method_not_allowed` | 404、405 | 没有这个接口，或不支持这种请求方式 |

## 说明

- 只有这台电脑上的程序能访问，同一网络里的其他设备访问不到。
- 关闭客户端或退出登录，服务就停止。下次打开客户端并登录后，会恢复上次的开关状态。
- 服务只做计算，不提供账号信息，也不记录请求内容。
- 版本号 `v1` 之内只会增加值，不会改名或删除。
