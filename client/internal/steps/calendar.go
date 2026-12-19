package steps

import (
	"slices"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

var (
	beijing     = time.FixedZone("北京时间", 8*3600)
	terms, _, _ = paipan.SolarTerms(2000)
	branches    = strings.Split("子丑寅卯辰巳午未申酉戌亥", "")
	stems       = strings.Split("甲乙丙丁戊己庚辛壬癸", "")
	weekdays    = strings.Split("日一二三四五六", "")
	nayin       = strings.Fields("海中金 炉中火 大林木 路旁土 剑锋金 山头火 涧下水 城头土 白蜡金 杨柳木 泉中水 屋上土 霹雳火 松柏木 长流水 沙中金 山下火 平地木 壁上土 金箔金 覆灯火 天河水 大驿土 钗钏金 桑柘木 大溪水 沙中土 天上火 石榴木 大海水")
	cycle       = makePillars()
)

func stemInfo(text string, index int, elements string) Stem {
	return Stem{Text: text, Index: index + 1, Yinyang: []string{"阳", "阴"}[index%2], Wuxing: string([]rune(elements)[index])}
}

func makePillars() [60]Pillar {
	var pillars [60]Pillar
	zodiac := []rune("鼠牛虎兔龙蛇马羊猴鸡狗猪")
	for n := range pillars {
		s, b := n%10, n%12
		empty := 10 - 2*(n/10)
		pillars[n] = Pillar{
			Text: stems[s] + branches[b], Index: n + 1, Stem: stemInfo(stems[s], s, "木木火火土土金金水水"),
			Branch: Branch{Stem: stemInfo(branches[b], b, "水土木木土火火土金金土水"), Zodiac: string(zodiac[b])},
			Nayin:  nayin[n/2], Xun: "甲" + branches[n/10*10%12], Xunkong: [2]string{branches[empty], branches[empty+1]},
		}
	}
	return pillars
}

func pillar(text string) Pillar {
	return cycle[slices.IndexFunc(cycle[:], func(x Pillar) bool { return x.Text == text })]
}

func term(i int, when time.Time) Term {
	t := Term{Name: terms[i], Index: (i+22)%24 + 1, Kind: []string{"节", "气"}[i%2]}
	if !when.IsZero() {
		stamp := when.Format("2006-01-02 15:04")
		t.Start = &stamp
	}
	return t
}

func SolarTerms(year int) ([24]Term, error) {
	var result [24]Term
	_, moments, err := paipan.SolarTerms(year)
	if err != nil {
		return result, err
	}
	for i, moment := range moments {
		result[i] = term(i, moment)
	}
	return result, nil
}

func jieqi(moment time.Time, name string) Jieqi {
	year := moment.Year()
	_, table, _ := paipan.SolarTerms(year)
	index := slices.Index(terms[:], name)
	next := (index + 1) % 24
	start, follow := table[index], table[next]
	if index == 23 {
		// 小寒前用上年冬至，冬至后找下年小寒。历表边界外的时刻保留为空。
		if moment.Before(start) {
			_, last, _ := paipan.SolarTerms(year - 1)
			start = last[23]
		} else {
			_, upcoming, _ := paipan.SolarTerms(year + 1)
			follow = upcoming[0]
		}
	}
	info := Jieqi{Term: term(index, start), Next: Next{Term: term(next, follow)}}
	if !start.IsZero() {
		n := int(moment.Sub(start) / time.Minute)
		info.MinutesSinceStart = &n
	}
	if !follow.IsZero() {
		n := int(follow.Sub(moment) / time.Minute)
		info.Next.MinutesUntil = &n
	}
	return info
}

func Moment(v paipan.SolarInput) time.Time {
	return time.Date(v.Year, time.Month(v.Month), v.Day, v.Hour, v.Minute, 0, 0, beijing)
}

func At(now time.Time) paipan.SolarInput {
	t := now.In(beijing)
	return paipan.SolarInput{Year: t.Year(), Month: int(t.Month()), Day: t.Day(), Hour: t.Hour(), Minute: t.Minute()}
}

func Day(c *paipan.Chart) *Calendar {
	if c.Solar == nil {
		return nil
	}
	s, l := *c.Solar, *c.Lunar
	t := Moment(s)
	days, _ := paipan.LunarMonthDays(l.Year, l.Month, l.IsLeapMonth)
	leap, _ := paipan.LeapMonth(l.Year)
	slot := (s.Hour + 1) / 2 % 12
	return &Calendar{
		Solar:   Solar{SolarInput: s, Weekday: "星期" + weekdays[t.Weekday()], DayOfYear: t.YearDay(), IsLeapYear: time.Date(s.Year, 12, 31, 0, 0, 0, 0, beijing).YearDay() == 366},
		Lunar:   Lunar{LunarInfo: l, MonthDays: days, YearLeapMonth: leap},
		Jieqi:   jieqi(t, c.Jieqi),
		Shichen: Shichen{Branch: branches[slot], Index: slot + 1, StartHour: (slot*2 + 23) % 24, EndHour: slot*2 + 1},
	}
}
