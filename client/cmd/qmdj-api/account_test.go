package main

import (
	"context"
	"crypto/sha256"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestCheckDeadlineCoversProxyAndWait(t *testing.T) {
	key := testKey()
	for _, waiting := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			a := newAccountService(origin, "")
			var tries atomic.Int32
			a.client.Transport.(*http.Transport).Proxy = func(*http.Request) (*url.URL, error) {
				tries.Add(1)
				// 同步的代理选择故意不响应取消，也不建立真实连接。
				time.Sleep(20 * time.Second)
				return nil, io.EOF
			}
			keys := newKeyring(a.check)
			if waiting {
				e := keys.lookup(sha256.Sum256([]byte(key)), time.Now())
				e.start(key, time.Now(), false)
				go func() {
					time.Sleep(4 * time.Second)
					keys.mu.Lock()
					close(e.checking)
					e.checking = nil
					keys.mu.Unlock()
				}()
			}
			h := apiHandler(config{listen: local, origin: origin}, keys, io.Discard)
			start := time.Now()
			checkStatus(t, send(h, request("GET", solar, "", key)), 503, unavailable)
			elapsed := time.Since(start)
			if waiting {
				if elapsed != 6*time.Second || tries.Load() != 1 {
					t.Fatalf("排队后另起计时 %s，尝试 %d 次", elapsed, tries.Load())
				}
			} else if elapsed < 5*time.Second || elapsed > 6*time.Second || tries.Load() != 2 {
				t.Fatalf("两次核对耗时 %s，尝试 %d 次", elapsed, tries.Load())
			}
			if len(a.slots) != int(tries.Load()) {
				t.Fatal("阻塞任务提前释放名额")
			}
			time.Sleep(21 * time.Second)
			if len(a.slots) != 0 {
				t.Fatal("迟到的返回未释放名额")
			}
		})
	}
}

func TestRetryOnlySafeFailures(t *testing.T) {
	for _, tc := range []struct {
		name     string
		calls    int
		failDial bool
		want     int32
		code     string
	}{
		{"首次核对断线", 0, false, 2, ""},
		{"上报前未连通", 4, true, 2, ""},
		{"上报后断线", 4, false, 1, unavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var requests, dials atomic.Int32
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if requests.Add(1) == 1 && !tc.failDial {
					// 请求已经送达，只丢失回包。
					_, _ = io.Copy(io.Discard, r.Body)
					panic(http.ErrAbortHandler)
				}
				io.WriteString(w, `{"id":"record"}`)
			}))
			defer s.Close()
			a := newAccountService(s.URL, "")
			tr := a.client.Transport.(*http.Transport)
			dial := tr.DialContext
			tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				if dials.Add(1) == 1 && tc.failDial {
					return nil, io.EOF
				}
				return dial(ctx, network, addr)
			}
			id, code := a.check(t.Context(), testKey(), tc.calls)
			if code != tc.code || (code == "" && id != "record") || dials.Load() != tc.want {
				t.Fatal("连接重试或结果不符合预期", code, dials.Load())
			}
			if tc.calls > 0 && requests.Load() != 1 {
				t.Fatal("重复发送已连通的正计数")
			}
		})
	}
}

func TestWarmReusesConnectionWithoutCredential(t *testing.T) {
	first := make(chan string, 1)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			if r.RequestURI != "/" || r.Header.Get("Authorization") != "" || r.ContentLength != 0 {
				t.Error("预热不应包含凭据或调用次数")
			}
			first <- r.RemoteAddr
			w.WriteHeader(http.StatusNotFound)
			return
		}
		select {
		case peer := <-first:
			if peer != r.RemoteAddr {
				t.Error("核对未复用预热连接")
			}
		default:
			t.Error("没有预热")
		}
		io.WriteString(w, `{"id":"record"}`)
	}))
	defer s.Close()
	a := newAccountService(s.URL, "")
	a.warm(t.Context())
	if _, code := a.check(t.Context(), testKey(), 0); code != "" {
		t.Fatal(code)
	}
}
