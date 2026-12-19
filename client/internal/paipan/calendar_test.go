package paipan

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestEmbeddedCalendar(t *testing.T) {
	source, err := os.ReadFile("../../../data/calendar_1900_2100.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(calendarJSON, source) {
		t.Fatal("嵌入的历表与 data/ 原文件不同")
	}
}

func TestCalendarRoundTrip(t *testing.T) {
	start := time.Date(1900, 2, 1, 0, 0, 0, 0, time.UTC)
	end := time.Date(2100, 12, 31, 0, 0, 0, 0, time.UTC)
	for date := start; !date.After(end); date = date.AddDate(0, 0, 1) {
		d := solarToLunar(date)
		got, err := lunarToSolar(d)
		if err != nil || !got.Equal(date) {
			t.Fatalf("%v → %+v → %v, %v", date, d, got, err)
		}
	}
}

func TestLunarMonthDays(t *testing.T) {
	for _, test := range []struct {
		year, month int
		leap        bool
		days        int
	}{
		{2023, 1, false, 29}, {2023, 2, false, 30}, {2023, 2, true, 29},
		{2025, 6, true, 29}, {2100, 12, false, 29},
	} {
		got, err := LunarMonthDays(test.year, test.month, test.leap)
		if err != nil || got != test.days {
			t.Errorf("%+v 得到 %d 天, %v", test, got, err)
		}
	}
	if _, err := LunarMonthDays(2024, 6, true); err == nil {
		t.Error("2024 年没有闰六月")
	}
}

func TestEveryTermBoundary(t *testing.T) {
	var table struct {
		Names []string            `json:"solar_term_names"`
		Terms map[string][]string `json:"solar_terms"`
	}
	if err := json.Unmarshal(calendarJSON, &table); err != nil {
		t.Fatal(err)
	}
	checked := 0
	for year, entries := range table.Terms {
		for i, entry := range entries {
			// 起始年份的小寒和大寒早于公历输入下限。
			if year == "1900" && i < 2 {
				continue
			}
			at, err := time.Parse("2006-01-02 15:04 -0700", year+"-"+entry+" +0800")
			if err != nil {
				t.Fatal(err)
			}
			before, err := InputsAt(at.Add(-time.Second).UTC())
			if err != nil {
				t.Fatal(err)
			}
			current, err := InputsAt(at.UTC())
			if err != nil {
				t.Fatal(err)
			}
			if before.Ganzhi.Jieqi != table.Names[(i+23)%24] || current.Ganzhi.Jieqi != table.Names[i] {
				t.Fatalf("%v 交节前后为 %s、%s", at, before.Ganzhi.Jieqi, current.Ganzhi.Jieqi)
			}
			if (before.Ganzhi.Year != current.Ganzhi.Year) != (i == 2) ||
				(before.Ganzhi.Month != current.Ganzhi.Month) != (i%2 == 0) {
				t.Fatalf("%v 年月柱切换有误 %+v → %+v", at, before.Ganzhi, current.Ganzhi)
			}
			for _, input := range []Inputs{before, current} {
				solar, err := Solar(input.Solar)
				if err != nil {
					t.Fatal(err)
				}
				lunar, err := Lunar(input.Lunar)
				if err != nil {
					t.Fatal(err)
				}
				ganzhi, err := Ganzhi(input.Ganzhi)
				if err != nil {
					t.Fatal(err)
				}
				if solar.BoardKey != lunar.BoardKey || solar.BoardKey != ganzhi.BoardKey ||
					solar.Pillars != ganzhi.Pillars || solar.Jieqi != ganzhi.Jieqi || solar.Header != lunar.Header {
					t.Fatalf("%+v 三种输入结果不一致", input)
				}
			}
			checked++
		}
	}
	if checked != 4822 {
		t.Fatalf("交节时刻共检查 %d 个，预期 4822 个", checked)
	}
}
