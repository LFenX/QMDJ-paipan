# 输入输出约定

三种实现共用。字段名固定，值用中文。`python/` 的 HTTP 接口和 `client/` 的本机接口都返回这个结构。

## 输入

| 方式 | 字段 |
|---|---|
| 公历 `solar` | `year month day hour minute`，范围 1900-02-01 至 2100-12-31 |
| 农历 `lunar` | `year month day is_leap_month hour minute`，范围 1900 年正月初一至对应公历 2100-12-31 |
| 干支 `ganzhi` | `year month day hour`（均为六十甲子）和 `jieqi`。不校验四柱之间是否自洽，与原程序一致 |

`hour` 0–23，`minute` 0–59。交节日当天，时和分决定用旧节气还是新节气；其余日子分钟只回显。

## 输出

```json
{
  "board_key": "阴遁5局-丙申",
  "header": "癸卯年(属兔,平年) 壬戌月 丙寅日 丙申时 霜降 阴遁 上元日",
  "pillars": {"year": "癸卯", "month": "壬戌", "day": "丙寅", "hour": "丙申"},
  "jieqi": "霜降", "dun": "阴遁", "yuan": "上元",
  "ju": {"number": 5, "palace": "中五"},
  "xunshou": "甲午辛",
  "zhifu": {"star": "天芮", "palace": "兑七"},
  "zhishi": {"door": "死", "palace": "离九"},
  "solar": {"year": 2023, "month": 11, "day": 4, "hour": 15, "minute": 30},
  "lunar": {"year": 2023, "month": 9, "day": 21, "is_leap_month": false, "text": "二〇二三年九月廿一", "zodiac": "兔"},
  "palaces": [
    {"number": 1, "palace": "坎一", "row": 2, "col": 1, "god": "九地", "door": "生",
     "is_zhishi": false, "star": "天禽", "earth": ["甲辰壬"], "heaven": ["乙"]}
  ]
}
```

- `palaces` 按宫号 1–9 共九项。`row`、`col` 从 0 起，南上北下：`巽四 离九 坤二 / 震三 中五 兑七 / 艮八 坎一 乾六`。
- 中五的 `god`、`door` 为空串，`heaven` 为空数组。
- 坤二的 `earth` 有两项：自己的在前，中五的在后。它转到别宫时 `heaven` 也是两项。
- `zhifu.star` 是旬首宫的本位星，`zhifu.palace` 是它落的宫（时干宫，可能是中五）。九宫里看不出值符星，界面要另外标出。
- 干支输入没有对应日期，`solar`、`lunar` 为 `null`。

## 错误

`{"error": {"code": "invalid_date", "message": "2023年正月是小月，没有三十"}}`，HTTP 状态 400。`message` 用中文，直接给用户看。

`code`：`invalid_date`、`out_of_range`、`not_leap_month`、`invalid_ganzhi`、`invalid_jieqi`、`bad_request`。地址不存在时返回 404 和 `not_found`。

## 黄金样本

| 文件 | 内容 |
|---|---|
| `golden/boards.json` | `board_key` → 九宫（不含 `number row col`），共 1080 项 |
| `golden/solar.jsonl` | 公历输入 → 农历、标题、`board_key` |
| `golden/leap_months.jsonl` | 74 个闰月的每一天。农历闰月输入和对应公历输入都要得到它 |
| `golden/invalid.jsonl` | 必须报错的输入 |

样本里的 `lunar` 是 `[年, 月, 日, 是否闰月]`，`solar` 是 `[年, 月, 日, 时, 分]`。`header` 是原程序的原文，含制表符和行首空格；本约定的 `header` 把它们规整成单个空格。
