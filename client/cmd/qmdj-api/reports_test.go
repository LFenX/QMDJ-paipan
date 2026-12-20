package main

import (
	"context"
	"io"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"
)

func TestReportSchedule(t *testing.T) {
	start := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	now := start
	var attempts []int
	fail := false
	keys := newKeyring(func(_ context.Context, _ string, calls int) (string, string) {
		attempts = append(attempts, calls)
		if fail {
			return "", unavailable
		}
		return "record", ""
	})
	keys.now = func() time.Time { return now }
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	call := func() { t.Helper(); checkStatus(t, send(h, request("GET", solar, "", key)), 200, "") }
	report := func(after time.Duration, force bool, want ...int) {
		t.Helper()
		now = start.Add(after)
		keys.report(t.Context(), force)
		if !reflect.DeepEqual(attempts, want) {
			t.Fatalf("第 %s 次数 %v，预期 %v", after, attempts, want)
		}
	}
	for range 4 {
		call()
	}
	report(reportTick, false, 0, 4)
	if reportTick > 5*time.Second {
		t.Fatal("首次检查间隔过长")
	}
	call()
	report(reportTick+10*time.Second-time.Nanosecond, false, 0, 4)
	call()
	fail = true
	report(reportTick+10*time.Second, false, 0, 4, 2)
	call()
	fail = false
	report(reportTick+25*time.Second-time.Nanosecond, false, 0, 4, 2)
	report(reportTick+25*time.Second, false, 0, 4, 2, 3)
	call()
	report(reportTick+26*time.Second, false, 0, 4, 2, 3)
	report(reportTick+26*time.Second, true, 0, 4, 2, 3, 1)
	report(reportTick+27*time.Second, true, 0, 4, 2, 3, 1)
}

func TestReportWhileBusy(t *testing.T) {
	now := time.Now()
	started, release := make(chan struct{}), make(chan struct{})
	var attempts []int
	keys := newKeyring(func(ctx context.Context, _ string, calls int) (string, string) {
		attempts = append(attempts, calls)
		if len(attempts) == 2 {
			close(started)
			select {
			case <-release:
			case <-ctx.Done():
				return "", unavailable
			}
		}
		return "record", ""
	})
	keys.now = func() time.Time { return now }
	key := testKey()
	begin := func() (func(bool), error) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		return keys.begin(httptest.NewRecorder(), request("GET", solar, "", key).WithContext(ctx), false)
	}
	for range 2 {
		finish, err := begin()
		if err != nil {
			t.Fatal(err)
		}
		finish(true)
	}
	slow, err := begin()
	if err != nil {
		t.Fatal(err)
	}
	pool := reports{slots: make(chan struct{}, 1)}
	keys.schedule(t.Context(), false, &pool)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("正在计算时没有上报先前完成的请求")
	}
	next, err := begin()
	slow(true)
	if err == nil {
		next(true)
	}
	close(release)
	pool.wg.Wait()
	if err != nil {
		t.Fatal("上报期间阻塞了有效缓存")
	}
	now = now.Add(10 * time.Second)
	keys.report(t.Context(), false)
	if !reflect.DeepEqual(attempts, []int{0, 2, 2}) {
		t.Fatal("未按快照扣除或遗漏了后来的请求", attempts)
	}
}
