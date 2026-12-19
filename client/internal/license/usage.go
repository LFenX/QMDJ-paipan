package license

import (
	"slices"
	"strings"
	"time"
)

const (
	idleLimit    = 5 * time.Minute
	maxSampleGap = 5 * time.Second
	maxCount     = 1<<31 - 1
)

var beijing = time.FixedZone("北京时间", 8*60*60)

type Usage struct {
	Today int64 `json:"today_seconds"`
	Total int64 `json:"total_seconds"`
}

type day struct {
	Date    string `json:"day"`
	Seconds int64  `json:"seconds"`
	Charts  int64  `json:"charts"`
	Calls   int64  `json:"api_calls"`
}

type ledger struct {
	Total int64           `json:"total_seconds"`
	Days  map[string]*day `json:"days"`
}

func date(t time.Time) string { return t.In(beijing).Format(time.DateOnly) }

func (l *ledger) row(t time.Time) *day {
	key := date(t)
	if l.Days == nil {
		l.Days = make(map[string]*day)
	}
	if l.Days[key] == nil {
		l.Days[key] = &day{Date: key}
	}
	return l.Days[key]
}

func (l *ledger) summary(now time.Time) Usage {
	u := Usage{Total: l.Total}
	if d := l.Days[date(now)]; d != nil {
		u.Today = d.Seconds
	}
	return u
}

// 上传累计值，失败后仍用同一份记录，避免把重试次数当成使用次数。
func (l *ledger) recent(now time.Time) []day {
	start, end := date(now.Add(-30*24*time.Hour)), date(now)
	out := make([]day, 0, len(l.Days))
	for key, r := range l.Days {
		if key < start {
			delete(l.Days, key)
			continue
		}
		if key <= end && r != nil {
			out = append(out, *r)
		}
	}
	slices.SortFunc(out, func(a, b day) int { return strings.Compare(a.Date, b.Date) })
	return out
}

type Activity struct {
	Foreground bool
	LastInput  time.Time
}

type timer struct {
	prev   time.Time
	active bool
	until  time.Time
}

// 前台状态按秒采样。长时间没采到样本通常表示设备休眠，不把这段间隔补算到前台。
func (t *timer) observe(l *ledger, now time.Time, a Activity) {
	from, to := t.prev.Unix(), min(now.Unix(), t.until.Unix())
	gap := now.UnixMilli() - t.prev.UnixMilli()
	if t.active && gap > 0 && gap <= maxSampleGap.Milliseconds() {
		// 按秒分配，跨北京时间午夜时两天各记自己的部分。
		for sec := from; sec < to; sec++ {
			d := l.row(time.Unix(sec, 0))
			if d.Seconds < 86400 {
				d.Seconds++
				l.Total++
			}
		}
	}
	t.prev = now
	t.until = a.LastInput.Add(idleLimit)
	t.active = a.Foreground && !a.LastInput.After(now) && now.Before(t.until)
}
