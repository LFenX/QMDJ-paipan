package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func makeArchive(t *testing.T, path, text string) []byte {
	t.Helper()
	var buf bytes.Buffer
	archive := zip.NewWriter(&buf)
	f, err := archive.Create("sample.txt")
	if err != nil {
		t.Fatal("无法创建测试 ZIP 条目")
	}
	if _, err := io.WriteString(f, text); err != nil || archive.Close() != nil || os.WriteFile(path, buf.Bytes(), 0600) != nil {
		t.Fatal("无法写入测试 ZIP")
	}
	return buf.Bytes()
}

func archiveHandler(t *testing.T, path string, out io.Writer) http.Handler {
	t.Helper()
	c, err := parseConfig([]string{"--origin", origin, "--legacy", path})
	if err != nil {
		t.Fatal(err)
	}
	keys := newKeyring(func(context.Context, string, int) (string, string) {
		t.Error("下载不应访问账号服务")
		return "", unavailable
	})
	return apiHandler(c, keys, out)
}

func TestLegacyStartup(t *testing.T) {
	c, err := parseConfig(nil)
	if err != nil {
		t.Fatal(err)
	}
	h := apiHandler(c, newKeyring(allow), io.Discard)
	for _, method := range []string{"GET", "HEAD"} {
		r := request(method, legacyPath, "", "")
		r.Host = local
		checkStatus(t, send(h, r), 404, "")
	}
	dir := t.TempDir()
	invalidZIP := filepath.Join(dir, "bad.zip")
	if os.WriteFile(invalidZIP, []byte("PK\x03\x04"), 0600) != nil {
		t.Fatal("无法创建测试文件")
	}
	for _, tc := range []struct{ path, reason string }{
		{"", "读取"}, {dir, "读取"}, {filepath.Join(dir, "missing.zip"), "读取"}, {invalidZIP, "ZIP"},
	} {
		_, err := parseConfig([]string{"--legacy", tc.path})
		if err == nil || !strings.Contains(err.Error(), tc.reason) || strings.Contains(err.Error(), dir) {
			t.Fatal("应当在监听前报错且不暴露本机路径")
		}
	}
}

func TestLegacySnapshotAndRanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "旧版 测试.zip")
	data := makeArchive(t, path, "original")
	tag := fmt.Sprintf(`"%x"`, sha256.Sum256(data))
	h := archiveHandler(t, path, io.Discard)
	replacement := makeArchive(t, path, "new")
	for _, method := range []string{"GET", "HEAD"} {
		w := send(h, request(method, legacyPath+"?name=other", "", ""))
		checkStatus(t, w, 200, "")
		disposition := `attachment; filename="qmdj-legacy.zip"; filename*=UTF-8''` + url.PathEscape("奇门遁甲排盘-旧版.zip")
		for k, want := range map[string]string{
			"Content-Type": "application/zip", "Content-Disposition": disposition,
			"Content-Length": strconv.Itoa(len(data)), "Cache-Control": "public, max-age=3600", "ETag": tag, "Accept-Ranges": "bytes",
		} {
			if w.Header().Get(k) != want {
				t.Fatalf("响应头 %s 不符", k)
			}
		}
		if method == "GET" && !bytes.Equal(w.Body.Bytes(), data) || method == "HEAD" && w.Body.Len() != 0 {
			t.Fatal("返回的文件与启动快照不符")
		}
		r := request(method, legacyPath, "", "")
		r.Header.Set("If-None-Match", tag)
		w = send(h, r)
		checkStatus(t, w, 304, "")
		if w.Body.Len() != 0 || w.Header().Get("ETag") != tag {
			t.Fatal("客户端缓存未生效")
		}
	}
	r := request("GET", legacyPath, "", "")
	r.Header.Set("Range", "bytes=7-29")
	r.Header.Set("If-Range", tag)
	w := send(h, r)
	checkStatus(t, w, 206, "")
	if !bytes.Equal(w.Body.Bytes(), data[7:30]) || w.Header().Get("Content-Range") != fmt.Sprintf("bytes 7-29/%d", len(data)) {
		t.Fatal("续传数据或范围不符")
	}
	reloaded := archiveHandler(t, path, io.Discard)
	w = send(reloaded, r)
	checkStatus(t, w, 200, "")
	if !bytes.Equal(w.Body.Bytes(), replacement) || w.Header().Get("ETag") == tag {
		t.Fatal("重启后旧校验值不应继续用于新文件")
	}
	r.Header.Del("If-Range")
	r.Header.Set("Range", fmt.Sprintf("bytes=%d-", len(data)))
	checkStatus(t, send(h, r), 416, "")
}

func TestLegacyRouteGuardsAndLog(t *testing.T) {
	path := filepath.Join(t.TempDir(), "not-public.zip")
	makeArchive(t, path, "fixture")
	var log bytes.Buffer
	h := archiveHandler(t, path, &log)
	for _, method := range []string{"POST", "OPTIONS", "DELETE"} {
		w := send(h, request(method, legacyPath, "", ""))
		checkStatus(t, w, 405, "method_not_allowed")
		if w.Header().Get("Allow") != "GET, HEAD" {
			t.Fatal("允许的方法有误")
		}
	}
	r := request("GET", legacyPath, "", "")
	r.Host = "invalid.example.com"
	checkStatus(t, send(h, r), 403, "invalid_host")
	key := testKey()
	checkStatus(t, send(h, request("GET", legacyPath+"?key="+key, "", "")), 401, invalid)
	checkStatus(t, send(h, request("GET", legacyPath+"?private=data", "", key)), 200, "")
	lines := strings.Split(strings.TrimSpace(log.String()), "\n")
	if len(lines) != 6 {
		t.Fatal("日志条数不符")
	}
	for _, line := range lines {
		parts := strings.Fields(line)
		if len(parts) != 5 || parts[1] != legacyPath || parts[4] != "-" || strings.Contains(line, key) {
			t.Fatal("旧版下载日志不应包含查询、地址或密钥")
		}
	}
	var doc struct{ Paths map[string]any }
	if json.Unmarshal(send(h, request("GET", "/openapi.json", "", "")).Body.Bytes(), &doc) != nil || doc.Paths[legacyPath] != nil {
		t.Fatal("旧版下载不属于 OpenAPI")
	}
}

type blockedDownload struct {
	*httptest.ResponseRecorder
	entered chan<- struct{}
	resume  <-chan struct{}
}

func (w *blockedDownload) Write(data []byte) (int, error) {
	if w.Body.Len() == 0 {
		w.entered <- struct{}{}
		<-w.resume
	}
	return w.ResponseRecorder.Write(data)
}

func TestLegacyDownloadCapacity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "archive.zip")
	makeArchive(t, path, "fixture")
	h := archiveHandler(t, path, io.Discard)
	entered, resume := make(chan struct{}, 8), make(chan struct{})
	var wg sync.WaitGroup
	unblock := sync.OnceFunc(func() { close(resume); wg.Wait() })
	defer unblock()
	for range 8 {
		wg.Go(func() {
			w := &blockedDownload{httptest.NewRecorder(), entered, resume}
			h.ServeHTTP(w, request("GET", legacyPath, "", ""))
			if w.Code != 200 {
				t.Error("下载未完成")
			}
		})
	}
	for range 8 {
		select {
		case <-entered:
		case <-time.After(3 * time.Second):
			t.Fatal("未容纳 8 路下载")
		}
	}
	w := send(h, request("GET", legacyPath, "", ""))
	checkStatus(t, w, 503, "")
	retry, err := strconv.Atoi(w.Header().Get("Retry-After"))
	if err != nil || retry < 1 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("并发上限应带重试时间且不可缓存")
	}
	checkStatus(t, send(h, request("GET", "/health", "", "")), 200, "")
	unblock()
	checkStatus(t, send(h, request("GET", legacyPath, "", "")), 200, "")
}

type slowWriter struct {
	http.ResponseWriter
	deadline time.Time
	delay    time.Duration
}

func (w *slowWriter) SetWriteDeadline(end time.Time) error {
	w.deadline = end
	return http.NewResponseController(w.ResponseWriter).SetWriteDeadline(end)
}

func (w *slowWriter) Write(b []byte) (int, error) {
	time.Sleep(w.delay)
	return w.ResponseWriter.Write(b)
}

func TestOnlyLegacyExtendsWriteDeadline(t *testing.T) {
	path := filepath.Join(t.TempDir(), "archive.zip")
	want := makeArchive(t, path, "fixture")
	h := archiveHandler(t, path, io.Discard)
	// 缩短服务器的普通写期限，用真实 TCP 连接验证日志包装器没有挡住期限调整。
	const timeout = 150 * time.Millisecond
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		writer := &slowWriter{ResponseWriter: w}
		if r.URL.Path == legacyPath {
			writer.delay = 3 * timeout
		}
		h.ServeHTTP(writer, r)
		if r.URL.Path == legacyPath {
			if writer.deadline.Before(start.Add(10*time.Minute)) || writer.deadline.After(time.Now().Add(10*time.Minute)) {
				t.Error("下载期限不是十分钟")
			}
		} else if !writer.deadline.IsZero() {
			t.Error("延长了其他接口的写期限")
		}
	}))
	srv.Config.WriteTimeout = timeout
	srv.Start()
	defer srv.Close()
	client := srv.Client()
	client.Timeout = 5 * time.Second
	for _, route := range []string{legacyPath, "/health", "/favicon.ico"} {
		r, _ := http.NewRequest("GET", srv.URL+route, nil)
		r.Host = local
		resp, err := client.Do(r)
		if err != nil {
			t.Fatal("慢速响应被默认写期限截断")
		}
		got, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 || route == legacyPath && !bytes.Equal(got, want) {
			t.Fatal("下载文件不完整或影响了普通响应")
		}
	}
}
