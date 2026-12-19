package paipan

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestContract(t *testing.T) {
	c, err := Solar(SolarInput{2023, 11, 4, 15, 30})
	if err != nil {
		t.Fatal(err)
	}
	if c.Pillars != (Pillars{"癸卯", "壬戌", "丙寅", "丙申"}) || c.Jieqi != "霜降" || c.Ju != (Ju{5, "中五"}) || c.Xunshou != "甲午辛" ||
		c.Zhifu != (Zhifu{"天芮", "兑七"}) || c.Zhishi != (Zhishi{"死", "离九"}) || c.Lunar.Text != "二〇二三年九月廿一" {
		t.Fatalf("与输入输出约定示例不符 %+v", c)
	}

	g, err := Ganzhi(GanzhiInput{Pillars: c.Pillars, Jieqi: c.Jieqi})
	if err != nil {
		t.Fatal(err)
	}
	if g.Header != "癸卯年 壬戌月 丙寅日 丙申时 霜降 阴遁 上元日" || g.BoardKey != c.BoardKey {
		t.Fatalf("干支排盘结果有误 %+v", g)
	}
	data, err := json.Marshal(g)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"solar":null`, `"lunar":null`, `"heaven":[]`, `"is_zhishi":true`, `"board_key":"阴遁5局-丙申"`} {
		if !strings.Contains(string(data), field) {
			t.Errorf("JSON 缺少 %s", field)
		}
	}
}

func TestDateLimits(t *testing.T) {
	c, err := Lunar(LunarInput{LunarDate: LunarDate{1900, 1, 1, false}})
	if err != nil || *c.Solar != (SolarInput{1900, 1, 31, 0, 0}) || c.Pillars.Day != "甲辰" {
		t.Fatalf("农历下限有误 %+v %v", c, err)
	}
	_, err = Solar(*c.Solar)
	checkError(t, err, "out_of_range")
	_, err = Lunar(LunarInput{LunarDate: LunarDate{2100, 12, 2, false}})
	checkError(t, err, "out_of_range")
	_, err = Lunar(LunarInput{LunarDate: LunarDate{2023, 1, 30, false}})
	checkError(t, err, "invalid_date")
	if err.Error() != "2023年正月是小月，没有三十" {
		t.Errorf("提示有误 %v", err)
	}
	_, err = Lunar(LunarInput{LunarDate: LunarDate{2024, 6, 1, true}})
	checkError(t, err, "not_leap_month")
	_, err = Ganzhi(GanzhiInput{Pillars: Pillars{"甲丑", "甲子", "甲子", "甲子"}, Jieqi: "立春"})
	checkError(t, err, "invalid_ganzhi")
	_, err = Ganzhi(GanzhiInput{Pillars: Pillars{"甲子", "甲子", "甲子", "甲子"}, Jieqi: "春"})
	checkError(t, err, "invalid_jieqi")
}

func checkError(t *testing.T, err error, code string) {
	t.Helper()
	var problem *InputError
	if !errors.As(err, &problem) || problem.Code != code {
		t.Fatalf("预期 %s，得到 %v", code, err)
	}
}

func TestMidnightAndLeapMonth(t *testing.T) {
	early, err := Solar(SolarInput{2025, 8, 1, 0, 0})
	if err != nil {
		t.Fatal(err)
	}
	late, err := Solar(SolarInput{2025, 8, 1, 23, 59})
	if err != nil {
		t.Fatal(err)
	}
	if early.Header != late.Header || late.Lunar.Text != "二〇二五年闰六月初八" || late.Solar.Minute != 59 {
		t.Fatalf("子时或闰月有误 %+v", late)
	}
}
