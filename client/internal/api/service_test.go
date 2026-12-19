package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
)

func reserve(t *testing.T) (net.Listener, int) {
	t.Helper()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	return ln, ln.Addr().(*net.TCPAddr).Port
}

func TestDamagedServiceSettings(t *testing.T) {
	path := filepath.Join(t.TempDir(), "service.json")
	for _, data := range []string{
		`{"port":9876,"enabled":true`,
		`{"port":70000,"enabled":true}`,
		`{"port":9876,"enabled":true}` + strings.Repeat(" ", 8192),
	} {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		service := chartapi.New("dev", path, func() string { return "" }, nil)
		service.Sync()
		st := service.Status()
		service.Close()
		if st.Running || st.Port != 8765 || st.Error != "" {
			t.Fatal("服务设置损坏后应恢复默认端口并保持关闭")
		}
	}
}

func TestServiceWindow(t *testing.T) {
	f := newWorker(t)
	s := testServer(t, f.URL, &memoryStore{})
	path := filepath.Join(t.TempDir(), "service.json")
	var opened string
	access := func() string {
		if !s.accounts.SignedIn() {
			return "sign_in_required"
		}
		return ""
	}
	create := func() *chartapi.Service {
		v := chartapi.New(s.version, path, access, func(url string) error { opened = url; return nil })
		t.Cleanup(v.Close)
		v.Sync()
		return v
	}
	s.service = create()
	expect(t, send(s, "service/start", "{}"), 403, "sign_in_required")
	login(t, s, true)
	if st := s.service.Status(); st.Port != 8765 || st.Running || st.URL != "" || st.Requests != 0 {
		t.Fatal(st)
	}
	for _, port := range []string{"0", "-1", "1023", "65536", "null", "true", "1.2", `"8000"`} {
		expect(t, send(s, "service/start", `{"port":`+port+"}"), 400, "invalid_port")
	}
	busy, busyPort := reserve(t)
	ln, port := reserve(t)
	ln.Close()
	start := func(n int, status int, code string) map[string]any {
		return expect(t, send(s, "service/start", map[string]int{"port": n}), status, code)
	}
	st := start(port, 200, "")
	url := fmt.Sprintf("http://127.0.0.1:%d", port)
	if st["url"] != url || st["port"] != float64(port) || st["running"] != true {
		t.Fatal(st)
	}
	for range 3 {
		start(port, 200, "")
		expect(t, send(s, "service/start", "{}"), 200, "")
	}
	start(busyPort, 409, "port_in_use")
	if s.service.Status().URL != url {
		t.Fatal("换端口失败导致原服务停止")
	}
	expect(t, send(s, "service/open", "{}"), 200, "")
	if opened != url {
		t.Fatal("没有打开本机说明页")
	}
	for _, test := range []struct {
		path   string
		status int
	}{{"/health", 200}, {"/v1/detail/now?fields=key", 200}, {"/api/account", 404}, {"/v1/detail/solar", 400}} {
		resp, err := http.Get(url + test.path)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || resp.StatusCode != test.status || !json.Valid(b) || strings.Contains(string(b), s.token) || strings.Contains(string(b), email) {
			t.Fatal("服务响应异常", test.path)
		}
	}
	if got := expect(t, send(s, "service", nil), 200, ""); got["requests"] != float64(2) {
		t.Fatal(got)
	}
	data, err := os.ReadFile(path)
	var stored map[string]any
	if err != nil || json.Unmarshal(data, &stored) != nil || len(stored) != 2 || stored["enabled"] != true || stored["port"] != float64(port) {
		t.Fatal("仅应保存端口和开关")
	}
	resume, err := s.service.Pause()
	if err != nil || s.service.Status().Running {
		t.Fatal("更新时未停止服务")
	}
	s.service.Sync()
	if s.service.Status().Running {
		t.Fatal("更新中重新启动了服务")
	}
	resume()
	if s.service.Status().URL != url {
		t.Fatal("更新失败后未恢复")
	}
	s.service.Close()
	hold, err := net.Listen("tcp4", strings.TrimPrefix(url, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	s.service = create()
	if st := s.service.Status(); st.Running || !strings.Contains(st.Error, "端口") || st.Port != port {
		t.Fatal(st)
	}
	hold.Close()
	expect(t, send(s, "service/start", "{}"), 200, "")
	busy.Close()
	start(busyPort, 200, "")
	if st := s.service.Status(); st.Port != busyPort || st.Error != "" || !st.Running {
		t.Fatal(st)
	}
	expect(t, send(s, "account/logout", "{}"), 200, "")
	if s.service.Status().Running {
		t.Fatal("退出登录后服务仍在运行")
	}
	f.revoked.Store(false)
	login(t, s, true)
	if !s.service.Status().Running || s.service.Status().Port != busyPort {
		t.Fatal("再次登录没有恢复服务")
	}
	s.service.Close()
	s.service = create()
	if !s.service.Status().Running {
		t.Fatal("重开后未恢复服务")
	}
	for range 8 {
		expect(t, send(s, "service/stop", "{}"), 200, "")
		expect(t, send(s, "service/stop", "{}"), 200, "")
		expect(t, send(s, "service/start", "{}"), 200, "")
	}
	f.revoked.Store(true)
	expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	if s.service.Status().Running {
		t.Fatal("会话撤销后应停止服务")
	}
	f.revoked.Store(false)
	login(t, s, true)
	expect(t, send(s, "service/stop", "{}"), 200, "")
	s.service.Close()
	s.service = create()
	if s.service.Status().Running || s.service.Status().Port != busyPort {
		t.Fatal("关闭后不应自动开启")
	}
}

func TestSeparateWindowAndServiceListeners(t *testing.T) {
	f := newWorker(t)
	tmp := testServer(t, f.URL, &memoryStore{})
	login(t, tmp, true)
	service := chartapi.New(tmp.version, filepath.Join(t.TempDir(), "service.json"), func() string { return "" }, nil)
	ln, port := reserve(t)
	ln.Close()
	s, err := Start(tmp.version, tmp.accounts, tmp.assets, tmp.updates, WithService(service))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	st, err := service.Action("start", &port)
	if err != nil || strings.HasSuffix(st.URL, s.host) {
		t.Fatal("监听端口不独立", err)
	}
	client := http.Client{Timeout: 3 * time.Second}
	req, _ := http.NewRequest("GET", st.URL+"/api/account", nil)
	req.Header.Set("Authorization", "Bearer "+s.token)
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatal("不应提供内部接口")
	}
	if err := s.Close(); err != nil || service.Status().Running {
		t.Fatal(err)
	}
}
