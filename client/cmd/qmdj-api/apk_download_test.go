package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const androidPath = "/download/android"

func TestPublicAndroidDownload(t *testing.T) {
	var versions, probes atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.URL.RawQuery != "" {
			t.Error("不应转发访客凭据或查询")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /download/latest":
			versions.Add(1)
			io.WriteString(w, `{"version":"0.3.1"}`)
		case "HEAD /download/android/v0.3.1":
			probes.Add(1)
			w.WriteHeader(200)
		default:
			t.Error("意外的版本或探测请求")
		}
	}))
	defer server.Close()
	var log bytes.Buffer
	h := apiHandler(config{listen: local, origin: origin, account: server.URL}, newKeyring(allow), &log)
	for _, method := range []string{"POST", "OPTIONS", "PUT"} {
		w := send(h, request(method, androidPath, "", ""))
		checkStatus(t, w, 405, "method_not_allowed")
		if w.Header().Get("Allow") != "GET, HEAD" {
			t.Fatal("方法列表错误")
		}
	}
	r := request("GET", androidPath, "", "")
	r.Host = "other.example.com"
	checkStatus(t, send(h, r), 403, "invalid_host")
	checkStatus(t, send(h, request("GET", androidPath+"?token=test", "", "")), 401, invalid)
	if versions.Load() != 0 || probes.Load() != 0 {
		t.Fatal("拒绝时不应探测")
	}
	w := send(h, request("GET", "/download", "", ""))
	if w.Header().Get("Location") != server.URL+"/download/v0.3.1" || probes.Load() != 0 {
		t.Fatal("Windows 不应触发 APK 探测")
	}
	key := testKey()
	for _, method := range []string{"GET", "HEAD"} {
		r := request(method, androidPath+"?version=1.2.3", "", key)
		r.Header.Set("Cookie", "test="+key)
		w := send(h, r)
		if w.Code != 302 || w.Header().Get("Location") != server.URL+androidPath+"/v0.3.1" || w.Header().Get("Cache-Control") != "no-store" || w.Body.Len() != 0 {
			t.Fatal("安卓下载跳转响应异常")
		}
	}
	if versions.Load() != 1 || probes.Load() != 1 || strings.Contains(log.String(), key) || strings.Contains(log.String(), "?") || strings.Count(log.String(), androidPath) != 7 {
		t.Fatal("未共用缓存或未按固定路径记录日志")
	}
}

func TestAndroidDownloadProbe(t *testing.T) {
	cases := []struct {
		status          int
		marked, missing bool
	}{
		{404, true, true}, {404, false, false}, {502, true, false}, {302, false, false}, {0, false, false}, {200, false, false},
	}
	var index, probes atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/download/latest" {
			n := index.Add(1)
			if n > int32(len(cases)) {
				io.WriteString(w, `{"version":""}`)
				return
			}
			fmt.Fprintf(w, `{"version":"1.0.%d"}`, n)
			return
		}
		n := index.Load()
		if r.Method != "HEAD" || r.URL.Path != fmt.Sprintf("/download/android/v1.0.%d", n) || n < 1 || n > int32(len(cases)) {
			t.Error("错误的 APK 探测或跟随了跳转")
			w.WriteHeader(500)
			return
		}
		probes.Add(1)
		tc := cases[n-1]
		if tc.status == 0 {
			panic(http.ErrAbortHandler)
		}
		if tc.marked {
			w.Header().Set("X-QMDJ-Asset", "missing")
		}
		if tc.status == 302 {
			w.Header().Set("Location", "/other")
		}
		w.WriteHeader(tc.status)
	}))
	defer server.Close()
	now := time.Now()
	d := latestDownload{account: newAccountService(server.URL, ""), now: func() time.Time { return now }}
	for i, tc := range cases {
		for _, method := range []string{"HEAD", "GET"} {
			w := httptest.NewRecorder()
			d.android(w, request(method, androidPath, "", ""))
			if tc.missing {
				const msg = "这个版本还没有安卓安装包"
				if w.Code != 404 || w.Header().Get("Location") != "" || w.Header().Get("Content-Type") != "text/plain; charset=utf-8" || w.Header().Get("Content-Length") != strconv.Itoa(len(msg)) ||
					(method == "HEAD" && w.Body.Len() != 0) || (method == "GET" && w.Body.String() != msg) {
					t.Fatal("缺包提示不符")
				}
			} else if w.Code != 302 || w.Header().Get("Location") != fmt.Sprintf("%s/download/android/v1.0.%d", server.URL, i+1) {
				t.Fatalf("第 %d 轮探测失败时未按版本跳转", i+1)
			}
		}
		now = now.Add(time.Minute - time.Nanosecond)
		if d.target(t.Context()) != fmt.Sprintf("%s/download/v1.0.%d", server.URL, i+1) || index.Load() != int32(i+1) {
			t.Fatal("Windows 与安卓版本缓存不同步")
		}
		now = now.Add(time.Nanosecond)
	}
	before := probes.Load()
	w := httptest.NewRecorder()
	d.android(w, request("GET", androidPath, "", ""))
	if w.Header().Get("Location") != fallbackDownload || probes.Load() != before {
		t.Fatal("无正式版本时应回退到发布页")
	}
}

func TestAndroidProbeDoesNotBlockWindows(t *testing.T) {
	var versions, probes atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			versions.Add(1)
			io.WriteString(w, `{"version":"0.3.1"}`)
			return
		}
		if probes.Add(1) == 1 {
			close(started)
		}
		<-release
	}))
	defer server.Close()
	d := latestDownload{account: newAccountService(server.URL, ""), now: time.Now}
	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			w := httptest.NewRecorder()
			d.android(w, request("GET", androidPath, "", ""))
			if w.Code != 302 {
				t.Error("并发安卓跳转失败")
			}
		})
	}
	<-started
	done := make(chan string, 1)
	go func() { done <- d.target(t.Context()) }()
	select {
	case target := <-done:
		if target != server.URL+"/download/v0.3.1" {
			t.Error("Windows 跳转错误")
		}
	case <-time.After(time.Second):
		t.Error("Windows 等待了安卓探测")
	}
	close(release)
	wg.Wait()
	if versions.Load() != 1 || probes.Load() != 1 {
		t.Fatal("重复查询版本或 APK")
	}
}
