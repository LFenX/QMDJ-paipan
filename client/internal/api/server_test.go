package api

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
)

type memoryStore struct{ data []byte }

func (m *memoryStore) Load() ([]byte, error) { return bytes.Clone(m.data), nil }
func (m *memoryStore) Save(b []byte) error   { m.data = bytes.Clone(b); return nil }

func (m *memoryStore) Clear() error { m.data = nil; return nil }

func testServer(t *testing.T, base string, store account.Store) *Server {
	t.Helper()
	s := &Server{
		updates:  update.New("dev", t.TempDir(), func() {}),
		accounts: account.NewWithAvatars(base, store, t.TempDir()), version: "0.1.0", host: "127.0.0.1:12345", token: rand.Text(),
		now:    func() time.Time { return time.Date(2025, 8, 2, 0, 27, 0, 0, time.FixedZone("UTC+9", 9*3600)) },
		assets: http.NotFoundHandler(),
	}
	t.Cleanup(s.updates.Close)
	t.Cleanup(s.refresh.stop)
	return s
}

func waitForProfile(t *testing.T, s *Server) {
	t.Helper()
	s.refresh.Lock()
	done := s.refresh.done
	s.refresh.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("后台核对没有完成")
		}
	}
}

func send(s *Server, path string, body any) *httptest.ResponseRecorder {
	method := http.MethodGet
	var b []byte
	if body != nil {
		method = http.MethodPost
		if text, ok := body.(string); ok {
			b = []byte(text)
		} else {
			b, _ = json.Marshal(body)
		}
	}
	r := httptest.NewRequest(method, "http://"+s.host+"/api/"+path, bytes.NewReader(b))
	if method == http.MethodPost {
		r.Header.Set("Origin", "http://"+s.host)
	}
	r.Header.Set("Authorization", "Bearer "+s.token)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func expect(t *testing.T, w *httptest.ResponseRecorder, status int, code string) map[string]any {
	t.Helper()
	var data map[string]any
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &data) != nil || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("预期 JSON 状态 %d，实际状态 %d", status, w.Code)
	}
	if code != "" {
		detail, ok := data["error"].(map[string]any)
		if !ok || detail["code"] != code || detail["message"] == "" {
			t.Fatalf("预期错误 %s", code)
		}
	}
	return data
}

func TestUpdatesBeforeLogin(t *testing.T) {
	s := testServer(t, "", &memoryStore{})
	data := expect(t, send(s, "update", nil), 200, "")
	if len(data) != 8 || data["state"] != "dev" || data["version"] != "" || data["done"] != float64(0) || data["checked_at"] != float64(0) {
		t.Fatal(data)
	}
	for _, action := range []string{"check", "download", "cancel", "apply", "notes"} {
		path := "update/" + action
		if got := expect(t, send(s, path, "{}"), 200, ""); got["state"] != "dev" {
			t.Fatal(got)
		}
		expect(t, send(s, path, `{"url":"https://example.com"}`), 400, "bad_request")
		expect(t, send(s, path, `null`), 400, "bad_request")
		expect(t, send(s, path, nil), 404, "not_found")
	}
	expect(t, send(s, "update/unknown", "{}"), 404, "not_found")
}

func TestListener(t *testing.T) {
	var previous string
	for range 2 {
		s, err := Start("1.2.3", account.New("", &memoryStore{}), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			io.WriteString(w, "本机页面")
		}), update.New("dev", t.TempDir(), func() {}))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { s.Close() })
		u, err := url.Parse(s.StartURL())
		if err != nil || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.Port() == "0" ||
			u.Fragment != "token="+s.token || s.token == previous || len(s.token) < 40 || u.RawQuery != "" {
			t.Fatal("启动地址或令牌有误")
		}
		previous = s.token
		res, err := http.Get(s.StartURL())
		if err != nil {
			t.Fatal("未能加载首页")
		}
		data, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || string(data) != "本机页面" || res.Header.Get("Content-Security-Policy") == "" {
			t.Fatal("首页响应有误")
		}
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		if conn, err := net.DialTimeout("tcp", s.host, time.Second); err == nil {
			conn.Close()
			t.Fatal("本机接口未关闭")
		}
	}
}

func TestRequestGuards(t *testing.T) {
	s := testServer(t, "", &memoryStore{})
	for _, tc := range []struct {
		name, method, host, origin, token string
		status                            int
		code                              string
	}{
		{"缺少令牌", "GET", s.host, "", "", 401, "bad_token"},
		{"错误令牌", "GET", s.host, "", rand.Text(), 401, "bad_token"},
		{"错误 Host", "GET", "bad.example.com", "", s.token, 400, "bad_request"},
		{"错误 Origin", "GET", s.host, "https://bad.example.com", s.token, 400, "bad_request"},
		{"空来源", "POST", s.host, "null", s.token, 400, "bad_request"},
		{"缺少写请求来源", "POST", s.host, "", s.token, 400, "bad_request"},
		{"同源读取", "GET", s.host, "", s.token, 200, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, "http://"+s.host+"/api/app", nil)
			r.Host = tc.host
			if tc.origin != "" {
				r.Header.Set("Origin", tc.origin)
			}
			if tc.token != "" {
				r.Header.Set("Authorization", "Bearer "+tc.token)
			}
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			expect(t, w, tc.status, tc.code)
			if w.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("不应允许跨域")
			}
		})
	}
}

func TestFirstUse(t *testing.T) {
	s := testServer(t, "", &memoryStore{})
	app := expect(t, send(s, "app", nil), 200, "")
	if app["account_service_configured"] != false || app["version"] != "0.1.0" {
		t.Fatal("应用信息有误")
	}
	state := expect(t, send(s, "account", nil), 200, "")
	if state["signed_in"] != false || state["last_email"] != "" || state["email"] != "" {
		t.Fatal("初始账号有误")
	}
	for _, kind := range []string{"solar", "lunar", "ganzhi"} {
		expect(t, send(s, "paipan/"+kind, "{}"), 403, "sign_in_required")
	}
	expect(t, send(s, "account/code", map[string]any{"email": email, "purpose": "register"}), 503, "service_not_configured")
	expect(t, send(s, "account/password", map[string]any{"new_password": rand.Text()}), 403, "sign_in_required")
	expect(t, send(s, "missing", nil), 404, "not_found")
}

func TestCalendar(t *testing.T) {
	s := testServer(t, "", &memoryStore{})
	year := expect(t, send(s, "calendar/lunar-year?year=2025", nil), 200, "")
	months := year["months"].([]any)
	if year["leap_month"] != 6.0 || len(months) != 13 || months[5].(map[string]any)["name"] != "六月" ||
		months[6].(map[string]any)["name"] != "闰六月" || months[6].(map[string]any)["days"] != 29.0 {
		t.Fatal("闰月排序或天数有误")
	}
	year = expect(t, send(s, "calendar/lunar-year?year=2100", nil), 200, "")
	if year["months"].([]any)[11].(map[string]any)["days"] != 1.0 {
		t.Fatal("支持范围以外的日期不应可选")
	}
	now := expect(t, send(s, "calendar/now", nil), 200, "")
	lunar := now["lunar"].(map[string]any)
	solar := now["solar"].(map[string]any)
	if solar["day"] != 1.0 || solar["hour"] != 23.0 || lunar["hour"] != 23.0 || lunar["is_leap_month"] != true || lunar["month"] != 6.0 ||
		lunar["day"] != 8.0 || lunar["minute"] != 27.0 {
		t.Fatal("跨时区后未按北京时间还原日期、闰月或时分")
	}
	expect(t, send(s, "calendar/lunar-year?year=x", nil), 400, "bad_request")
	expect(t, send(s, "calendar/lunar-year?year=2101", nil), 400, "out_of_range")
}

func TestChartInputs(t *testing.T) {
	f := newWorker(t)
	s := testServer(t, f.URL, &memoryStore{})
	login(t, s, true)
	solar := `{"year":2023,"month":11,"day":4,"hour":15,"minute":30}`
	lunar := `{"year":2023,"month":9,"day":21,"is_leap_month":false,"hour":15,"minute":30}`
	ganzhi := `{"year":"癸卯","month":"壬戌","day":"丙寅","hour":"丙申","jieqi":"霜降"}`
	for kind, body := range map[string]string{"solar": solar, "lunar": lunar, "ganzhi": ganzhi} {
		data := expect(t, send(s, "paipan/"+kind, body), 200, "")
		if data["board_key"] != "阴遁5局-丙申" || len(data["palaces"].([]any)) != 9 {
			t.Errorf("%s 排盘有误", kind)
		}
	}
	for _, tc := range []struct{ kind, body, code string }{
		{"solar", `{"year":2023,"month":2,"day":29}`, "invalid_date"},
		{"solar", `{"year":2101,"month":2,"day":1}`, "out_of_range"},
		{"lunar", `{"year":2024,"month":6,"day":1,"is_leap_month":true}`, "not_leap_month"},
		{"ganzhi", strings.Replace(ganzhi, "丙寅", "甲丑", 1), "invalid_ganzhi"},
		{"ganzhi", strings.Replace(ganzhi, "霜降", "霜", 1), "invalid_jieqi"},
		{"solar", strings.Replace(solar, "2023", `"x"`, 1), "bad_request"},
		{"solar", strings.Replace(solar, "15", "null", 1), "bad_request"},
		{"solar", strings.Replace(solar, "hour", "other", 1), "bad_request"},
		{"solar", "{}", "bad_request"}, {"solar", "{", "bad_request"}, {"lunar", strings.Repeat("x", 17000), "bad_request"},
	} {
		expect(t, send(s, "paipan/"+tc.kind, tc.body), 400, tc.code)
	}
}

func TestNowAtSummerSolstice(t *testing.T) {
	f := newWorker(t)
	s := testServer(t, f.URL, &memoryStore{})
	login(t, s, true)
	for _, tc := range []struct {
		minute, second int
		term, dun, key string
	}{
		{41, 59, "芒种", "阳遁", "阳遁9局-癸巳"},
		{42, 0, "夏至", "阴遁", "阴遁6局-癸巳"},
	} {
		s.now = func() time.Time { return time.Date(2025, 6, 21, 2, tc.minute, tc.second, 0, time.UTC) }
		now := expect(t, send(s, "calendar/now", nil), 200, "")
		for _, kind := range []string{"solar", "lunar", "ganzhi"} {
			in := now[kind].(map[string]any)
			if kind != "ganzhi" && (in["hour"] != 10.0 || in["minute"] != float64(tc.minute)) {
				t.Fatalf("%s 时分未换算到北京时间", kind)
			}
			result := expect(t, send(s, "paipan/"+kind, in), 200, "")
			if result["board_key"] != tc.key || result["jieqi"] != tc.term || result["dun"] != tc.dun {
				t.Errorf("%s 在 10:%d 得到 %s %s", kind, tc.minute, result["jieqi"], result["board_key"])
			}
			pillars := result["pillars"].(map[string]any)
			for _, name := range []string{"year", "month", "day", "hour"} {
				if pillars[name] != now["ganzhi"].(map[string]any)[name] {
					t.Fatalf("%s 的 %s 柱不符", kind, name)
				}
			}
		}
	}
}
