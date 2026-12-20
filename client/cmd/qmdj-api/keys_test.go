package main

import (
	"context"
	"crypto/sha256"
	"io"
	"net/http/httptest"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestKeyExpiryAndOutage(t *testing.T) {
	start := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	now := start
	var calls []int
	var code string
	keys := newKeyring(func(_ context.Context, _ string, n int) (string, string) {
		calls = append(calls, n)
		if code != "" {
			return "", code
		}
		return "record_1", ""
	})
	keys.now = func() time.Time { return now }
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	call := func(after time.Duration, key string, status int, want string) {
		t.Helper()
		now = start.Add(after)
		checkStatus(t, send(h, request("GET", solar, "", key)), status, want)
	}
	call(0, key, 200, "")
	if keys.keys[sha256.Sum256([]byte(key))] == nil {
		t.Fatal("未按摘要索引")
	}
	code = unavailable
	call(5*time.Minute-time.Nanosecond, key, 200, "")
	if len(calls) != 1 {
		t.Fatal("缓存过早到期")
	}
	call(5*time.Minute, key, 200, "")
	call(6*time.Minute, testKey(), 503, unavailable)
	call(time.Hour-time.Nanosecond, key, 200, "")
	call(time.Hour, key, 503, unavailable)
	// 上次失败后仅过了 1 纳秒，权限仍要核对，但未到 15 秒不能重复上报。
	if !reflect.DeepEqual(calls, []int{0, 2, 0, 3, 0}) {
		t.Fatal("故障时丢失计数或延长了缓存", calls)
	}
	code = ""
	call(time.Hour+30*time.Second, key, 200, "")
	if calls[len(calls)-1] != 4 {
		t.Fatal("恢复后未补报所有成功请求")
	}
	for i, reason := range []string{invalid, inactive} {
		code = reason
		at := time.Hour + time.Duration(6+i*6)*time.Minute
		status := map[string]int{invalid: 401, inactive: 403}[reason]
		call(at, key, status, reason)
		n := len(calls)
		code = ""
		call(at+30*time.Second-time.Nanosecond, key, status, reason)
		if len(calls) != n {
			t.Fatal("拒绝结果缓存过早到期")
		}
		call(at+30*time.Second, key, 200, "")
	}
}

func TestSourceErrorsAndRecovery(t *testing.T) {
	checks := 0
	keys := newKeyring(func(context.Context, string, int) (string, string) { checks++; return "record_1", "" })
	now := time.Now()
	keys.now = func() time.Time { return now }
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	call := func(ip, remote, key string) *httptest.ResponseRecorder {
		r := request("GET", solar, "", key)
		r.RemoteAddr = remote
		if ip != "" {
			r.Header.Set("CF-Connecting-IP", ip)
		}
		return send(h, r)
	}
	const peer = "127.0.0.1:2345"
	for _, ip := range []string{"2001:db8::1", ""} {
		for i := range maxInvalid {
			broken := "bad"
			if i%2 == 0 {
				broken = key[:len(key)-1] + "!"
			}
			checkStatus(t, call(ip, peer, broken), 401, invalid)
		}
		w := call(ip, "127.0.0.1:4567", key)
		checkStatus(t, w, 429, "rate_limited")
		if w.Header().Get("Retry-After") != "60" || checks != 0 {
			t.Fatal("错误来源未提前拦截")
		}
	}
	checkStatus(t, call("not-an-ip", peer, key), 429, "rate_limited")
	checkStatus(t, call("192.0.2.20", peer, key), 200, "")
	now = now.Add(time.Minute)
	checkStatus(t, call("2001:db8::1", peer, key), 200, "")
	checkStatus(t, call("", peer, key), 200, "")
	keys.report(t.Context(), false)
	if len(keys.failures) != 0 {
		t.Fatal("未清理过期的来源记录")
	}
}

func TestRateAndSuccessfulResponseAccounting(t *testing.T) {
	var reports []int
	keys := newKeyring(func(_ context.Context, _ string, n int) (string, string) {
		reports = append(reports, n)
		return "record_1", ""
	})
	now := time.Now()
	keys.now = func() time.Time { return now }
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	call := func() *httptest.ResponseRecorder { return send(h, request("GET", solar, "", key)) }
	first := call()
	if first.Header().Get("X-RateLimit-Limit") != "60" || first.Header().Get("X-RateLimit-Remaining") != "59" || first.Header().Get("X-RateLimit-Reset") != "60" {
		t.Fatal("限额响应头错误")
	}
	checkStatus(t, send(h, request("POST", "/v1/detail/solar", "{", key)), 400, "bad_request")
	checkStatus(t, send(h, request("POST", "/v1/batch", `{"items":[{"type":"now"},{"type":"now"}]}`, key)), 200, "")
	checkStatus(t, send(h, request("POST", "/v1/range", `{"start":{"year":2026,"month":12,"day":20},"end":{"year":2026,"month":12,"day":21},"every_minutes":120}`, key)), 200, "")
	for i := 4; i < limit; i++ {
		checkStatus(t, call(), 200, "")
	}
	now = now.Add(59*time.Second + time.Millisecond)
	w := call()
	checkStatus(t, w, 429, "rate_limited")
	if w.Header().Get("Retry-After") != "1" || w.Header().Get("X-RateLimit-Remaining") != "0" || w.Header().Get("X-RateLimit-Reset") != "1" {
		t.Fatal("限流等待时间错误")
	}
	now = now.Add(time.Second)
	checkStatus(t, call(), 200, "")
	now = now.Add(4 * time.Minute)
	keys.report(t.Context(), false)
	keys.report(t.Context(), true)
	e := keys.keys[sha256.Sum256([]byte(key))]
	if e.pending != 0 || e.credential != "" || !reflect.DeepEqual(reports, []int{0, 60}) {
		t.Fatal("参数错误或重复补报被计入成功次数", reports)
	}
}

func TestCoalescedChecksAndCapacity(t *testing.T) {
	var checks atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	keys := newKeyring(func(context.Context, string, int) (string, string) {
		if checks.Add(1) == 1 {
			close(started)
			<-release
		}
		return "record_1", ""
	})
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			w := send(h, request("GET", solar, "", key))
			if w.Code != 200 && w.Code != 429 {
				t.Error("并发核对失败")
			}
		})
	}
	<-started
	cancelCtx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := keys.begin(httptest.NewRecorder(), request("GET", solar, "", key).WithContext(cancelCtx), false)
	if err == nil {
		t.Error("已取消的请求仍等待核对")
	}
	close(release)
	wg.Wait()
	if checks.Load() != 1 || keys.running != 0 {
		t.Fatal("同一密钥并发时核对次数不符或未释放名额")
	}
	var held []func(bool)
	for i := range 4 {
		active := testKey()
		for range 2 {
			done, err := keys.begin(httptest.NewRecorder(), request("GET", solar, "", active), false)
			if err != nil {
				t.Fatal("过早限制并发", i)
			}
			held = append(held, done)
		}
		checkStatus(t, send(h, request("GET", solar, "", active)), 429, "busy")
	}
	checkStatus(t, send(h, request("GET", solar, "", testKey())), 429, "busy")
	checkStatus(t, send(h, request("GET", "/health", "", "")), 200, "")
	for _, done := range held {
		done(false)
	}
	checkStatus(t, send(h, request("GET", solar, "", key)), 200, "")
}

func TestBoundedCache(t *testing.T) {
	keys := newKeyring(allow)
	now := time.Now()
	pinned := keys.lookup(sha256.Sum256([]byte(testKey())), now)
	pinned.pending = 1
	for range maxKeys + 10 {
		if keys.lookup(sha256.Sum256([]byte(testKey())), now) == nil {
			t.Fatal("可淘汰无效缓存")
		}
	}
	kept := false
	for _, e := range keys.keys {
		kept = kept || e == pinned
	}
	if len(keys.keys) != maxKeys || !kept {
		t.Fatal("缓存超限或丢失待报项")
	}
}

type disconnect struct {
	*httptest.ResponseRecorder
	stop   context.CancelFunc
	writes int
}

func (w *disconnect) Write(b []byte) (int, error) {
	w.writes++
	if w.writes == 3 {
		w.stop()
	}
	return w.ResponseRecorder.Write(b)
}

func TestRangeDisconnect(t *testing.T) {
	keys := newKeyring(allow)
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	w := &disconnect{ResponseRecorder: httptest.NewRecorder(), stop: cancel}
	h.ServeHTTP(w, request("POST", "/v1/range", fullRange, key).WithContext(ctx))
	e := keys.keys[sha256.Sum256([]byte(key))]
	if w.writes < 3 || w.writes > 4 || e.running != 0 || e.pending != 0 {
		t.Fatal("断开后没有及时停止或计入了成功次数")
	}
}
