package license

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

func TestActivity(t *testing.T) {
	var l ledger
	var clk timer
	now := time.Date(2026, 12, 19, 15, 59, 58, 0, time.UTC)
	a := Activity{Foreground: true, LastInput: now}
	clk.observe(&l, now, a)
	now = now.Add(4 * time.Second)
	clk.observe(&l, now, a)
	if u := l.summary(now); u.Today != 2 || u.Total != 4 {
		t.Fatal(u)
	}
	if l.Days["2026-12-19"].Seconds != 2 || l.Days["2026-12-20"].Seconds != 2 {
		t.Fatal("跨日统计有误")
	}
	for range 310 {
		now = now.Add(time.Second)
		clk.observe(&l, now, a)
	}
	if l.Total != 300 {
		t.Fatal("空闲计时有误", l.Total)
	}
	a.LastInput = now
	a.Foreground = false
	clk.observe(&l, now, a)
	now = now.Add(2 * time.Second)
	clk.observe(&l, now, a)
	a.Foreground = true
	clk.observe(&l, now, a)
	now = now.Add(time.Hour)
	a.LastInput = now
	clk.observe(&l, now, a)
	if l.Total != 300 {
		t.Fatal("不应计入后台或休眠", l.Total)
	}
	now = now.Add(1500 * time.Millisecond)
	clk.observe(&l, now, a)
	now = now.Add(500 * time.Millisecond)
	clk.observe(&l, now, a)
	if l.Total != 302 {
		t.Fatal("采样误差不应累计", l.Total)
	}
	l.row(now).Seconds = 86400
	clk.observe(&l, now.Add(time.Second), a)
	if l.row(now).Seconds != 86400 || l.Total != 302 {
		t.Fatal("超过单日上限")
	}
}

func TestDeviceChangeDailyLimit(t *testing.T) {
	now := time.Date(2026, 12, 20, 23, 59, 58, 0, beijing)
	old := ledger{Total: 90000}
	old.row(now).Seconds = 86399
	current := old.forNewDevice(now)
	var clk timer
	clk.observe(&current, now, Activity{true, now})
	next := now.Add(4 * time.Second)
	clk.observe(&current, next, Activity{true, next})
	if current.summary(now).Today != 86400 || current.summary(next) != (Usage{Today: 2, Total: 90003}) {
		t.Fatal("换编号后本机时长仍应按北京日期封顶")
	}
	if !reflect.DeepEqual(current.recent(next), []day{{date(now), 1, 0, 0}, {date(next), 2, 0, 0}}) {
		t.Fatal("本机保留的旧时长不应混入新设备上报")
	}
}

func TestRecentUsage(t *testing.T) {
	var l ledger
	today := time.Date(2026, 12, 20, 0, 0, 0, 0, beijing)
	for i := -1; i < 40; i++ {
		d := l.row(today.AddDate(0, 0, -i))
		d.Seconds = 60
		d.Charts = 1
		d.Calls = 2
		l.Total += 60
	}
	first := l.recent(today)
	if len(first) != 31 || first[0].Date != "2026-11-20" || first[30].Date != "2026-12-20" || l.Total != 41*60 {
		t.Fatal("应保留总时长，仅上传最近 31 个北京日期")
	}
	raw, _ := json.Marshal(l)
	var restored ledger
	if json.Unmarshal(raw, &restored) != nil || !reflect.DeepEqual(first, restored.recent(today)) {
		t.Fatal("重启后无法重传累计值")
	}
	restored.row(today).Charts++
	if first[30].Charts != 1 || restored.recent(today)[30].Charts != 2 {
		t.Fatal("正在上传的数据应独立于后续计数")
	}
}
