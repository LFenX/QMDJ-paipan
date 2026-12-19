package paipan

import (
	"bytes"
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
