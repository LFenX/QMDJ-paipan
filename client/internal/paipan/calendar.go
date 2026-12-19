package paipan

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const (
	firstYear = 1900
	lastYear  = 2100
	dayLength = 24 * time.Hour
)

var (
	// 历表和手动输入均为固定东八区，不随本机时区或历史夏令时变化。
	beijing    = time.FixedZone("北京时间", 8*60*60)
	firstSolar = time.Date(firstYear, 2, 1, 0, 0, 0, 0, time.UTC)
	lastSolar  = time.Date(lastYear, 12, 31, 0, 0, 0, 0, time.UTC)
	monthNames = [...]string{"正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"}
	dayNames   = [...]string{
		"初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
		"十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
		"廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
	}
	zodiac = [...]string{"鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"}
)

//go:embed calendar_1900_2100.json
var calendarJSON []byte

type yearTable struct {
	newYear time.Time
	terms   [24]time.Time
	leap    int
	months  []int
}

var termNames, years = loadCalendar()

func loadCalendar() ([24]string, [lastYear - firstYear + 1]yearTable) {
	var raw struct {
		Names [24]string       `json:"solar_term_names"`
		Terms map[int][]string `json:"solar_terms"`
		Lunar map[int]struct {
			NewYear string `json:"new_year"`
			Leap    int    `json:"leap"`
			Months  []int  `json:"months"`
		} `json:"lunar"`
	}
	if err := json.Unmarshal(calendarJSON, &raw); err != nil {
		panic(err)
	}
	var tables [lastYear - firstYear + 1]yearTable
	for i := range tables {
		y := firstYear + i
		lunar := raw.Lunar[y]
		start, err := time.Parse(time.DateOnly, lunar.NewYear)
		if err != nil || len(raw.Terms[y]) != 24 {
			panic(fmt.Sprintf("%d 年历表不完整", y))
		}
		t := &tables[i]
		t.newYear, t.leap, t.months = start, lunar.Leap, lunar.Months
		for j, s := range raw.Terms[y] {
			date, err := time.ParseInLocation("2006-01-02 15:04", strconv.Itoa(y)+"-"+s, beijing)
			if err != nil || int(date.Month()) != j/2+1 {
				panic(fmt.Sprintf("%d 年节气日期无效", y))
			}
			t.terms[j] = date
		}
	}
	return raw.Names, tables
}

func LeapMonth(year int) (int, error) {
	if year < firstYear || year > lastYear {
		return 0, invalid("out_of_range", "农历年份应在 %d 到 %d 之间", firstYear, lastYear)
	}
	return years[year-firstYear].leap, nil
}

func lunarMonthIndex(year, month int, leap bool) (int, error) {
	extra, err := LeapMonth(year)
	if err != nil {
		return 0, err
	}
	if month < 1 || month > 12 {
		return 0, invalid("invalid_date", "农历月份应在 1 到 12 之间")
	}
	if leap && extra != month {
		reason := "没有闰月"
		if extra != 0 {
			reason = "闰的是" + monthNames[extra-1] + "月"
		}
		return 0, invalid("not_leap_month", "%d年%s，没有闰%s月", year, reason, monthNames[month-1])
	}
	// 历表把闰月紧接在同名的普通月后面。
	if leap || (extra != 0 && month > extra) {
		return month, nil
	}
	return month - 1, nil
}

func LunarMonthDays(year, month int, leap bool) (int, error) {
	index, err := lunarMonthIndex(year, month, leap)
	if err != nil {
		return 0, err
	}
	return years[year-firstYear].months[index], nil
}

func (d LunarDate) monthName() string {
	name := monthNames[d.Month-1] + "月"
	if d.IsLeapMonth {
		return "闰" + name
	}
	return name
}

func (d LunarDate) info() *LunarInfo {
	digits := []rune("〇一二三四五六七八九")
	year := strings.Map(func(c rune) rune { return digits[c-'0'] }, strconv.Itoa(d.Year))
	return &LunarInfo{LunarDate: d, Text: year + "年" + d.monthName() + dayNames[d.Day-1], Zodiac: zodiac[(d.Year-4)%12]}
}

func lunarToSolar(d LunarDate) (time.Time, error) {
	index, err := lunarMonthIndex(d.Year, d.Month, d.IsLeapMonth)
	if err != nil {
		return time.Time{}, err
	}
	t := &years[d.Year-firstYear]
	if d.Day < 1 || d.Day > 30 {
		return time.Time{}, invalid("invalid_date", "农历日期应在初一到三十之间")
	}
	if d.Day > t.months[index] {
		return time.Time{}, invalid("invalid_date", "%d年%s是小月，没有三十", d.Year, d.monthName())
	}
	offset := d.Day - 1
	for _, n := range t.months[:index] {
		offset += n
	}
	date := t.newYear.AddDate(0, 0, offset)
	if date.After(lastSolar) {
		return time.Time{}, invalid("out_of_range", "超出支持范围，最晚到公历 2100-12-31")
	}
	return date, nil
}

func solarToLunar(date time.Time) LunarDate {
	year := date.Year()
	if date.Before(years[year-firstYear].newYear) {
		year--
	}
	t := &years[year-firstYear]
	// 两个日期都取 UTC 零点，避免夏令时让天数少一天。
	left := int(date.Sub(t.newYear) / dayLength)
	for i, n := range t.months {
		if left < n {
			month := i + 1
			if t.leap != 0 && i >= t.leap {
				month--
			}
			return LunarDate{Year: year, Month: month, Day: left + 1, IsLeapMonth: t.leap != 0 && i == t.leap}
		}
		left -= n
	}
	panic("农历月表与春节日期不符")
}

func solarDate(in SolarInput) (time.Time, error) {
	if in.Year < firstYear || in.Year > lastYear {
		return time.Time{}, invalid("out_of_range", "公历日期应在 1900-02-01 到 2100-12-31 之间")
	}
	if in.Month < 1 || in.Month > 12 {
		return time.Time{}, invalid("invalid_date", "公历月份应在 1 到 12 之间")
	}
	// time.Date 会把不存在的日期自动进位，输入错误必须在排盘前拦住。
	date := time.Date(in.Year, time.Month(in.Month), in.Day, 0, 0, 0, 0, time.UTC)
	if in.Day < 1 || in.Day > 31 || date.Day() != in.Day {
		return time.Time{}, invalid("invalid_date", "%d年%d月没有%d日", in.Year, in.Month, in.Day)
	}
	if date.Before(firstSolar) {
		return time.Time{}, invalid("out_of_range", "公历日期应在 1900-02-01 到 2100-12-31 之间")
	}
	return date, nil
}
