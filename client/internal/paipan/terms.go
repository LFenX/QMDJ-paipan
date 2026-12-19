package paipan

import "time"

// 按值返回历表，避免规则覆盖改变后续标准排盘使用的交节时刻。
func SolarTerms(year int) ([24]string, [24]time.Time, error) {
	if year < firstYear || year > lastYear {
		return termNames, [24]time.Time{}, invalid("out_of_range", "公历年份应在 %d 到 %d 之间", firstYear, lastYear)
	}
	return termNames, years[year-firstYear].terms, nil
}
