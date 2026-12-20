package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestPublicDownload(t *testing.T) {
	var hits atomic.Int32
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Method != "GET" || r.URL.RequestURI() != "/download/latest" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Error("查询版本不应转发访问者的请求数据")
		}
		io.WriteString(w, `{"version":"0.3.0"}`)
	}))
	defer account.Close()
	var log bytes.Buffer
	keys := newKeyring(func(context.Context, string, int) (string, string) { t.Fatal("无需核对密钥"); return "", "" })
	h := apiHandler(config{listen: local, origin: origin, account: account.URL}, keys, &log)
	for _, method := range []string{"POST", "OPTIONS", "PUT", "DELETE"} {
		w := send(h, request(method, "/download", "", ""))
		checkStatus(t, w, 405, "method_not_allowed")
		if w.Header().Get("Allow") != "GET, HEAD" || w.Header().Get("Location") != "" {
			t.Fatal("未拒绝错误方法")
		}
	}
	r := request("GET", "/download", "", "")
	r.Host = "untrusted.example.com"
	checkStatus(t, send(h, r), 403, "invalid_host")
	key := testKey()
	for _, path := range []string{"/download?api_key=test", "/download?x=%71" + key[1:]} {
		checkStatus(t, send(h, request("GET", path, "", "")), 401, invalid)
	}
	if hits.Load() != 0 {
		t.Fatal("拒绝请求时访问了账号服务")
	}
	for _, method := range []string{"HEAD", "GET"} {
		r := request(method, "/download?version=9.9.9&next=https://other.example.com", "", "")
		r.Header.Set("Authorization", "Bearer "+key)
		r.Header.Set("Cookie", "secret="+key)
		r.Header.Set("X-Forwarded-Host", "other.example.com")
		w := send(h, r)
		checkStatus(t, w, 302, "")
		if w.Header().Get("Location") != account.URL+"/download/v0.3.0" || w.Header().Get("Cache-Control") != "no-store" || w.Body.Len() != 0 {
			t.Fatal("下载跳转响应不符")
		}
	}
	if hits.Load() != 1 {
		t.Fatal("缓存内重复查询")
	}
	for _, line := range strings.Split(strings.TrimSpace(log.String()), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 5 || fields[1] != "/download" || fields[4] != "-" || strings.Contains(line, key) {
			t.Fatal("访问日志应只记固定路径")
		}
	}
	var doc struct{ Paths map[string]any }
	if json.Unmarshal(send(h, request("GET", "/openapi.json", "", "")).Body.Bytes(), &doc) != nil {
		t.Fatal("接口说明异常")
	}
	for _, path := range []string{"/download", "/download/android", "/favicon.ico", "/apple-touch-icon.png"} {
		if _, ok := doc.Paths[path]; ok {
			t.Fatal("文档站资源不应加入 OpenAPI")
		}
	}
}

func TestRefreshDownloadVersion(t *testing.T) {
	var hits atomic.Int32
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch hits.Add(1) {
		case 1:
			io.WriteString(w, `{"version":"1.2.3"}`)
		case 2:
			io.WriteString(w, `{"version":"1.2.4"}`)
		case 3:
			w.WriteHeader(503)
		case 4:
			io.WriteString(w, `{"version":"1.2.5/redirect"}`)
		default:
			io.WriteString(w, `{"version":""}`)
		}
	}))
	defer account.Close()
	now := time.Now()
	d := &latestDownload{account: newAccountService(account.URL, ""), now: func() time.Time { return now }}
	for _, tc := range []struct {
		advance time.Duration
		version string
		hits    int32
	}{
		{0, "1.2.3", 1}, {time.Minute - time.Nanosecond, "1.2.3", 1}, {time.Nanosecond, "1.2.4", 2}, {time.Minute, "1.2.4", 3}, {time.Minute, "1.2.4", 4}, {time.Minute, "", 5},
	} {
		now = now.Add(tc.advance)
		want := fallbackDownload
		if tc.version != "" {
			want = account.URL + "/download/v" + tc.version
		}
		if d.target(t.Context()) != want || hits.Load() != tc.hits {
			t.Fatalf("第 %d 次刷新未按预期切换版本或回退", tc.hits)
		}
	}
}

func TestDownloadFailureWithoutCache(t *testing.T) {
	var hits atomic.Int32
	replies := []string{
		`{}`, `{"version":null}`, `{"version":12}`, `{"version":""}`, `{"version":"1.2.3"}{}`,
		`{"version":"1.2.3"}` + strings.Repeat(" ", 1024),
	}
	for _, v := range []string{"v1.2.3", "01.2.3", "0.00.0", "1.2.03", "-1.2.3", "1.2", "1.2.3.4", "1.2.3-beta", "1.2.3?x", "1.2.3\n", "1.2.3/../../other", "//other.example.com", strings.Repeat("9", 61) + ".0.1"} {
		replies = append(replies, fmt.Sprintf(`{"version":%q}`, v))
	}
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(hits.Add(1)) - 1
		if i == 0 {
			w.WriteHeader(502)
			return
		}
		if i == 1 {
			w.Header().Set("Location", "/unexpected")
			w.WriteHeader(302)
			return
		}
		if r.URL.Path != "/download/latest" {
			t.Error("跟随了上游跳转")
			return
		}
		w.(http.Flusher).Flush()
		io.WriteString(w, replies[i-2])
	}))
	defer account.Close()
	for i := range len(replies) + 2 {
		h := apiHandler(config{origin: origin, listen: local, account: account.URL}, newKeyring(allow), io.Discard)
		w := send(h, request("GET", "/download", "", ""))
		if w.Code != 302 || w.Header().Get("Location") != "https://github.com/LFenX/QMDJ-paipan/releases/latest" || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("第 %d 个异常响应未回退到固定发布页", i)
		}
	}
}

func TestConcurrentDownloads(t *testing.T) {
	var hits atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if hits.Add(1) == 1 {
			close(started)
		}
		<-release
		io.WriteString(w, `{"version":"12.34.56"}`)
	}))
	defer account.Close()
	d := &latestDownload{account: newAccountService(account.URL, ""), now: time.Now}
	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			if d.target(t.Context()) != account.URL+"/download/v12.34.56" {
				t.Error("并发下载未返回同一目标")
			}
		})
	}
	<-started
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if d.target(ctx) != fallbackDownload {
		t.Error("等待者取消时不能影响其他请求")
	}
	close(release)
	wg.Wait()
	if hits.Load() != 1 {
		t.Fatal("同时发生多次版本查询")
	}
}

func TestPublicIcons(t *testing.T) {
	orig, err := os.ReadFile(filepath.Join("..", "..", "..", "assets", "qmdj.ico"))
	if err != nil || !bytes.Equal(orig, favicon) {
		t.Fatal("浏览器图标与软件图标不一致")
	}
	img, err := png.Decode(bytes.NewReader(touchIcon))
	if err != nil || img.Bounds().Dx() != 180 || img.Bounds().Dy() != 180 {
		t.Fatal("主屏图标尺寸错误")
	}
	for y := range 180 {
		for x := range 180 {
			if _, _, _, a := img.At(x, y).RGBA(); a != 0xffff {
				t.Fatal("主屏图标不应透明")
			}
		}
	}
	h := apiHandler(config{origin: origin, listen: local}, newKeyring(allow), io.Discard)
	for _, tc := range []struct {
		path, mime string
		content    []byte
	}{
		{"/favicon.ico", "image/x-icon", orig}, {"/apple-touch-icon.png", "image/png", touchIcon},
	} {
		for _, method := range []string{"GET", "HEAD"} {
			w := send(h, request(method, tc.path, "", ""))
			tag := w.Header().Get("ETag")
			if w.Code != 200 || tag == "" || w.Header().Get("Content-Type") != tc.mime || w.Header().Get("Cache-Control") != "public, max-age=86400" {
				t.Fatal("图标响应头不符")
			}
			if method == "GET" && !bytes.Equal(w.Body.Bytes(), tc.content) || method == "HEAD" && w.Body.Len() != 0 {
				t.Fatal("图标内容错误")
			}
			r := request(method, tc.path, "", "")
			r.Header.Set("If-None-Match", tag)
			checkStatus(t, send(h, r), 304, "")
		}
		checkStatus(t, send(h, request("POST", tc.path, "", "")), 405, "method_not_allowed")
		checkStatus(t, send(h, request("GET", tc.path+"?key=value", "", "")), 401, invalid)
		r := request("GET", tc.path, "", "")
		r.Host = "example.com"
		checkStatus(t, send(h, r), 403, "invalid_host")
	}
}
