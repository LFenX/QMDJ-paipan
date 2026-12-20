package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestProxyAddress(t *testing.T) {
	for raw, want := range map[string]string{"http://127.0.0.1:7890": "127.0.0.1:7890", "http://[::1]:3128/": "[::1]:3128"} {
		cfg, err := parseConfig([]string{"--proxy", raw})
		if err != nil || cfg.proxy != want {
			t.Fatal("未识别回环代理")
		}
	}
	for _, raw := range []string{"", "127.0.0.1:7890", "http://localhost:7890", "http://127.0.0.1", "http://127.0.0.1:0",
		"http://127.0.0.1:99999", "http://user@127.0.0.1:7890", "http://127.0.0.1:7890/path", "http://127.0.0.1:7890?",
		"http://127.0.0.1:7890#", "http://0.0.0.0:7890", "http://192.0.2.1:7890", "https://127.0.0.1:7890", "http://[::1%25zone]:7890"} {
		if _, err := parseConfig([]string{"--proxy", raw}); err == nil {
			t.Error("应拒绝该代理地址", raw)
		}
	}
}

func TestBackupTiming(t *testing.T) {
	for _, tc := range []struct {
		name          string
		direct, proxy time.Duration
		want          time.Duration
		winner        int
	}{
		{"直连先完成", 100, 0, 100, 0},
		{"直连挂起", 9000, 120, 920, 1},
		{"代理挂起", 1100, 9000, 1100, 0},
		{"两者都挂起", 9000, 9000, 2500, -1},
		{"代理未启动", 1300, -1, 1300, 0},
		{"直连立即失败", -1, 170, 170, 1},
		{"两者都失败", -1, -1, 0, -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				var conns [2]net.Conn
				var used atomic.Bool
				conn, err := firstConnection(t.Context(), func(ctx context.Context, backup bool) (net.Conn, error) {
					index, delay := 0, tc.direct
					if backup {
						used.Store(true)
						index, delay = 1, tc.proxy
						if tc.direct >= 0 && time.Since(start) != 800*time.Millisecond {
							t.Error("备用线路发起时间不符")
						}
					}
					if delay < 0 {
						return nil, io.EOF
					}
					select {
					case <-ctx.Done():
						return nil, ctx.Err()
					case <-time.After(delay * time.Millisecond):
						c, other := net.Pipe()
						other.Close()
						conns[index] = c
						return c, nil
					}
				})
				if elapsed := time.Since(start); elapsed != tc.want*time.Millisecond {
					t.Errorf("建连耗时 %s", elapsed)
				}
				if tc.direct >= 0 && tc.direct < 800 && used.Load() {
					t.Error("直连正常时不应触发备用线路")
				}
				if tc.winner < 0 {
					if err == nil || conn != nil {
						t.Error("两条线路都失败时不应成功")
					}
				} else if err != nil || conn != conns[tc.winner] {
					t.Error("未选择先就绪的连接")
				}
				if conn != nil {
					conn.Close()
				}
			})
		})
	}
}

func TestBackupCompletesTLSBeforeSending(t *testing.T) {
	var requests, connects atomic.Int32
	account := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		switch r.URL.Path {
		case "/v1/api-keys/check":
			body, _ := io.ReadAll(r.Body)
			if r.Method != "POST" || string(body) != `{"calls":4}` || r.Header.Get("Authorization") == "" {
				t.Error("上报请求不符")
			}
			io.WriteString(w, `{"id":"record"}`)
		case "/download/latest":
			if r.Header.Get("Authorization") != "" {
				t.Error("版本查询不应带密钥")
			}
			io.WriteString(w, `{"version":"1.2.3"}`)
		default:
			t.Error("意外的账号请求")
		}
	}))
	account.EnableHTTP2 = true
	account.StartTLS()
	defer account.Close()

	// 直连 TCP 会成功，但 TLS 收不到回应，不能让它提前胜出。
	direct, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer direct.Close()
	target := direct.Addr().String()
	closed := make(chan struct{})
	go func() {
		defer close(closed)
		c, err := direct.Accept()
		if err == nil {
			defer c.Close()
			c.SetReadDeadline(time.Now().Add(4 * time.Second))
			_, _ = io.Copy(io.Discard, c)
		}
	}()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		connects.Add(1)
		if r.Method != "CONNECT" || r.Host != target || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("隧道只应携带目标地址")
			w.WriteHeader(400)
			return
		}
		client, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error("未接管测试连接")
			return
		}
		defer client.Close()
		upstream, err := net.DialTimeout("tcp", account.Listener.Addr().String(), time.Second)
		if err != nil {
			t.Error("模拟服务连接失败")
			return
		}
		defer upstream.Close()
		io.WriteString(client, "HTTP/1.1 200 Connection Established\r\n\r\n")
		go func() { _, _ = io.Copy(upstream, client); upstream.Close() }()
		_, _ = io.Copy(client, upstream)
	}))
	defer proxy.Close()
	a := newAccountService("https://"+target, strings.TrimPrefix(proxy.URL, "http://"))
	defer a.client.CloseIdleConnections()
	a.client.Transport.(*http.Transport).TLSClientConfig = account.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	if id, code := a.check(t.Context(), testKey(), 4); code != "" || id != "record" {
		t.Fatal("慢握手未由备用连接接替")
	}
	select {
	case <-closed:
	case <-time.After(time.Second):
		t.Fatal("未关闭失败的直连")
	}
	d := latestDownload{account: a, now: time.Now}
	if d.target(t.Context()) != a.base+"/download/v1.2.3" || connects.Load() != 1 || requests.Load() != 2 {
		t.Fatal("未复用连接或重复上报")
	}
}

func TestBackupStillVerifiesPeer(t *testing.T) {
	var sent atomic.Bool
	account := httptest.NewUnstartedServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { sent.Store(true) }))
	account.Config.ErrorLog = log.New(io.Discard, "", 0)
	account.StartTLS()
	defer account.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodConnect || r.Header.Get("Authorization") != "" {
			t.Error("代理收到核对请求")
		}
		w.WriteHeader(http.StatusForbidden)
	}))
	defer proxy.Close()
	a := newAccountService(account.URL, proxy.Listener.Addr().String())
	a.client.Transport.(*http.Transport).TLSClientConfig = &tls.Config{RootCAs: x509.NewCertPool()}
	if a.warm(t.Context()) || sent.Load() {
		t.Fatal("未拒绝不受信任的证书")
	}
}

type warmProbe func(*http.Request) (*http.Response, error)

func (p warmProbe) RoundTrip(r *http.Request) (*http.Response, error) { return p(r) }

func TestKeepWarmAndReconnect(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		a := newAccountService(origin, "")
		var count atomic.Int32
		a.client.Transport = warmProbe(func(r *http.Request) (*http.Response, error) {
			if r.Method != http.MethodHead || r.URL.Path != "/" || r.Header.Get("Authorization") != "" {
				t.Error("保活请求带有额外信息")
			}
			n := count.Add(1)
			if n == 1 {
				return nil, io.EOF
			}
			return &http.Response{StatusCode: 404, Body: http.NoBody, Close: n == 3}, nil
		})
		go a.keepWarm(ctx)
		check := func(elapsed time.Duration, want int32) {
			t.Helper()
			time.Sleep(elapsed)
			synctest.Wait()
			if n := count.Load(); n != want {
				t.Fatalf("应请求 %d 次，实际 %d 次", want, n)
			}
		}
		check(0, 2)
		check(44*time.Second, 2)
		check(time.Second, 4)
		check(45*time.Second, 5)
		cancel()
		check(time.Minute, 5)
	})
}

func TestCancelStalledConnect(t *testing.T) {
	client, peer := net.Pipe()
	defer client.Close()
	defer peer.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- openTunnel(ctx, client, "example.com:443") }()
	if _, err := peer.Read(make([]byte, 1024)); err != nil {
		t.Fatal("未开始建立隧道")
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("未收到响应就返回连接")
		}
	case <-time.After(time.Second):
		t.Fatal("未及时中断挂起的 CONNECT")
	}
}
