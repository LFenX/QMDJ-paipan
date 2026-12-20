package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
)

func TestConfigAndPortConflict(t *testing.T) {
	cfg, err := parseConfig(nil)
	if err != nil || cfg.listen != local || cfg.origin != chartapi.OfficialURL || cfg.account != "https://qmdj-auth.lfen.ink" {
		t.Fatal("启动默认值错误")
	}
	for _, arg := range [][]string{
		{"--listen", ":33096"}, {"--listen", "0.0.0.0:33096"}, {"--listen", "[::]:33096"}, {"--listen", "localhost:33096"},
		{"--listen", "192.0.2.1:33096"}, {"--listen", "127.0.0.1"}, {"--origin", "https://example.com/path"},
		{"--account", "http://example.com"}, {"--account", "https://user@example.com"}, {"--account", "https://example.com?param"},
	} {
		if _, err := parseConfig(arg); err == nil {
			t.Error("未拒绝非法启动参数", arg[0])
		}
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal("未取得测试端口")
	}
	defer ln.Close()
	if err := run([]string{"--listen", ln.Addr().String()}, io.Discard); err == nil || !strings.Contains(err.Error(), "占用") {
		t.Fatal("端口被占用时应明确失败")
	}
}

func TestAccountContract(t *testing.T) {
	key := testKey()
	var forwarded atomic.Bool
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { forwarded.Store(true) }))
	defer other.Close()
	for _, tc := range []struct {
		status         int
		body, id, code string
	}{
		{200, `{"id":"id_1-a"}`, "id_1-a", ""},
		{401, `{"error":{"code":"invalid_api_key"}}`, "", invalid},
		{403, `{"error":{"code":"license_required"}}`, "", inactive},
		{503, "", "", unavailable}, {307, "", "", unavailable},
		{200, `{"id":"hidden\nvalue"}`, "", unavailable}, {200, `{"id":"` + key + `"}`, "", unavailable},
		{200, `{"id":"record","error":{}}`, "", unavailable}, {200, `{"id":"record"}` + strings.Repeat(" ", 4096), "", unavailable},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "POST" || r.URL.RequestURI() != "/v1/api-keys/check" || r.Header.Get("Authorization") != "Bearer "+key || r.Header.Get("Content-Type") != "application/json" {
				t.Error("密钥核对请求格式不符")
			}
			var body map[string]int
			if json.NewDecoder(r.Body).Decode(&body) != nil || len(body) != 1 || body["calls"] != 12 {
				t.Error("核对时未上报正确次数")
			}
			if tc.status == 307 {
				w.Header().Set("Location", other.URL)
			}
			w.WriteHeader(tc.status)
			io.WriteString(w, tc.body)
		}))
		id, code := newAccountService(server.URL, "").check(t.Context(), key, 12)
		server.Close()
		if id != tc.id || code != tc.code || forwarded.Load() {
			t.Fatalf("核对响应处理不符，状态码 %d", tc.status)
		}
	}
}

func TestShutdownWaitsAndReports(t *testing.T) {
	key := testKey()
	var reported atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		var body struct{ Calls int }
		if r.Header.Get("Authorization") != "Bearer "+key || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("补报凭据或参数错误")
		}
		if body.Calls == 0 {
			close(started)
			<-release
		}
		reported.Add(int32(body.Calls))
		io.WriteString(w, `{"id":"record_1"}`)
	}))
	defer account.Close()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal("未取得临时监听端口")
	}
	defer ln.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	finished := make(chan error, 1)
	var log bytes.Buffer
	go func() { finished <- serve(ctx, ln, config{account: account.URL, origin: origin}, &log) }()
	response := make(chan int, 1)
	go func() {
		r, _ := http.NewRequest("GET", "http://"+ln.Addr().String()+solar, nil)
		r.Header.Set("Authorization", "Bearer "+key)
		client := &http.Client{Timeout: 6 * time.Second}
		res, err := client.Do(r)
		if err != nil {
			response <- 0
			return
		}
		defer res.Body.Close()
		if _, err := io.Copy(io.Discard, res.Body); err != nil {
			response <- 0
			return
		}
		response <- res.StatusCode
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		close(release)
		t.Fatal("未开始核对")
	}
	start := time.Now()
	cancel()
	time.Sleep(20 * time.Millisecond)
	close(release)
	if <-response != 200 {
		t.Fatal("停止时中断了在途计算")
	}
	select {
	case err := <-finished:
		if err != nil || reported.Load() != 1 || time.Since(start) > 5*time.Second || strings.Contains(log.String(), key) {
			t.Fatal("停止未及时完成补报或暴露了密钥")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("停止超时")
	}
}

func TestRotatingLog(t *testing.T) {
	folder := t.TempDir()
	path := filepath.Join(folder, "访问日志.log")
	writer := &rotatingLog{path: path}
	defer writer.Close()
	if logLimit != 10<<20 {
		t.Fatal("日志容量不符")
	}
	for i := range 4 {
		f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE, 0600)
		if err != nil {
			t.Fatal("无法创建测试日志")
		}
		err = f.Truncate(logLimit)
		f.Close()
		if err != nil {
			t.Fatal("无法构造轮转边界")
		}
		if _, err := fmt.Fprintf(writer, "record-%d\n", i); err != nil {
			t.Fatal("无法轮转")
		}
		writer.Close()
	}
	files, _ := os.ReadDir(folder)
	if len(files) != 3 {
		t.Fatal("日志数量应含当前文件共三份")
	}
	for i, suffix := range []string{"", ".1", ".2"} {
		f, err := os.Open(path + suffix)
		if err != nil {
			t.Fatal("缺少日志文件")
		}
		data, _ := io.ReadAll(io.LimitReader(f, 9))
		f.Close()
		if string(data) != fmt.Sprintf("record-%d\n", 3-i) {
			t.Fatal("日志保留顺序错误")
		}
	}
}
