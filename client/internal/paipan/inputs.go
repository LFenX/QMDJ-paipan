package paipan

import "time"

type MonthOption struct {
	Month       int    `json:"month"`
	IsLeapMonth bool   `json:"is_leap_month"`
	Name        string `json:"name"`
	Days        int    `json:"days"`
}

type YearOptions struct {
	Year      int           `json:"year"`
	LeapMonth int           `json:"leap_month"`
	Months    []MonthOption `json:"months"`
}

func LunarYear(year int) (YearOptions, error) {
	extra, err := LeapMonth(year)
	if err != nil {
		return YearOptions{}, err
	}
	table := &years[year-firstYear]
	result := YearOptions{Year: year, LeapMonth: extra, Months: make([]MonthOption, 0, len(table.months))}
	start := table.newYear
	for _, days := range table.months {
		d := solarToLunar(start)
		// 末年的最后一个月只有部分日期仍在可排盘范围。
		available := min(days, int(lastSolar.Sub(start)/dayLength)+1)
		result.Months = append(result.Months, MonthOption{Month: d.Month, IsLeapMonth: d.IsLeapMonth, Name: d.monthName(), Days: available})
		start = start.AddDate(0, 0, days)
	}
	return result, nil
}

type Inputs struct {
	Solar  SolarInput  `json:"solar"`
	Lunar  LunarInput  `json:"lunar"`
	Ganzhi GanzhiInput `json:"ganzhi"`
}

func InputsAt(now time.Time) (Inputs, error) {
	now = now.In(beijing)
	s := SolarInput{Year: now.Year(), Month: int(now.Month()), Day: now.Day(), Hour: now.Hour(), Minute: now.Minute()}
	chart, err := Solar(s)
	if err != nil {
		return Inputs{}, err
	}
	return Inputs{
		Solar:  s,
		Lunar:  LunarInput{LunarDate: chart.Lunar.LunarDate, Hour: s.Hour, Minute: s.Minute},
		Ganzhi: GanzhiInput{Pillars: chart.Pillars, Jieqi: chart.Jieqi},
	}, nil
}
