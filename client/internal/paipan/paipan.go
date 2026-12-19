package paipan

import (
	"slices"
	"strconv"
	"time"
)

var (
	stems    = [...]string{"甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"}
	branches = [...]string{"子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"}
	cycle    = func() [60]string {
		var names [60]string
		for i := range names {
			names[i] = stems[i%10] + branches[i%12]
		}
		return names
	}()
	yuanNames = [...]string{"上元", "中元", "下元"}
	// 与历表从小寒开始的节气顺序一致，每行三列对应上、中、下元。
	juByTerm = [24][3]int{
		{2, 8, 5}, {3, 9, 6}, {8, 5, 2}, {9, 6, 3}, {1, 7, 4}, {3, 9, 6},
		{4, 1, 7}, {5, 2, 8}, {4, 1, 7}, {5, 2, 8}, {6, 3, 9}, {9, 3, 6},
		{8, 2, 5}, {7, 1, 4}, {2, 5, 8}, {1, 4, 7}, {9, 3, 6}, {7, 1, 4},
		{6, 9, 3}, {5, 8, 2}, {6, 9, 3}, {5, 8, 2}, {4, 7, 1}, {1, 7, 4},
	}
)

func Solar(in SolarInput) (*Chart, error) {
	date, err := solarDate(in)
	if err != nil {
		return nil, err
	}
	return forDate(date, solarToLunar(date), in.Hour, in.Minute)
}

func Lunar(in LunarInput) (*Chart, error) {
	date, err := lunarToSolar(in.LunarDate)
	if err != nil {
		return nil, err
	}
	// 农历正月初一可早至 1900-01-31，比公历入口早一天。
	return forDate(date, in.LunarDate, in.Hour, in.Minute)
}

func Ganzhi(in GanzhiInput) (*Chart, error) {
	var indices [4]int
	for i, value := range [...]string{in.Year, in.Month, in.Day, in.Hour} {
		indices[i] = slices.Index(cycle[:], value)
		if indices[i] < 0 {
			name := [...]string{"年", "月", "日", "时"}[i]
			return nil, invalid("invalid_ganzhi", "%s柱“%s”不在六十甲子里", name, value)
		}
	}
	term := slices.Index(termNames[:], in.Jieqi)
	if term < 0 {
		return nil, invalid("invalid_jieqi", "“%s”不是二十四节气", in.Jieqi)
	}
	return chart(in.Pillars, term, indices[2], indices[3], ""), nil
}

func forDate(date time.Time, lunar LunarDate, hour, minute int) (*Chart, error) {
	if hour < 0 || hour > 23 {
		return nil, invalid("invalid_date", "小时应在 0 到 23 之间")
	}
	if minute < 0 || minute > 59 {
		return nil, invalid("invalid_date", "分钟应在 0 到 59 之间")
	}

	y, m, d := date.Date()
	moment := time.Date(y, m, d, hour, minute, 0, 0, beijing)
	terms := &years[y-firstYear].terms
	// 交节的第一分钟就用新节气，小寒前仍属上年冬至。
	first := (int(m) - 1) * 2
	term := first
	switch {
	case moment.Before(terms[first]):
		term = (first + 23) % 24
	case !moment.Before(terms[first+1]):
		term++
	}
	pillarYear := y
	if moment.Before(terms[2]) {
		pillarYear--
	}
	year := (pillarYear - 4) % 60
	// 五虎遁从寅月起，五鼠遁从子时起。23 点只换时辰，不换日。
	month := (year*12 + 2 + (term+22)%24/2) % 60
	// 黄金样本首日 1900-02-01 为乙巳，距甲子 41 天。
	day := (int(date.Sub(firstSolar)/dayLength) + 41) % 60
	hourIndex := (day*12 + (hour+1)/2%12) % 60
	pillars := Pillars{Year: cycle[year], Month: cycle[month], Day: cycle[day], Hour: cycle[hourIndex]}
	kind := "平年"
	if time.Date(y, 3, 0, 0, 0, 0, 0, time.UTC).Day() == 29 {
		kind = "闰年"
	}
	info := lunar.info()
	c := chart(pillars, term, day, hourIndex, "(属"+info.Zodiac+","+kind+")")
	c.Lunar = info
	c.Solar = &SolarInput{Year: y, Month: int(m), Day: d, Hour: hour, Minute: minute}
	return c, nil
}

func chart(p Pillars, term, day, hour int, yearNote string) *Chart {
	yuan := day / 5 % 3
	ju := juByTerm[term][yuan]
	dun, step := "阳遁", 1
	if term >= 11 && term <= 22 { // 夏至到大雪均为阴遁。
		dun, step = "阴遁", -1
	}
	c := &Chart{
		BoardKey: dun + strconv.Itoa(ju) + "局-" + p.Hour,
		Pillars:  p, Jieqi: termNames[term], Dun: dun, Yuan: yuanNames[yuan],
		Ju: Ju{Number: ju, Palace: palaceNames[ju-1]},
	}
	c.Header = p.Year + "年" + yearNote + " " + p.Month + "月 " + p.Day + "日 " + p.Hour + "时 " + c.Jieqi + " " + dun + " " + c.Yuan + "日"
	c.place(hour, step)
	return c
}
