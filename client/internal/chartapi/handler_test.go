package chartapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

func localService() *Service {
	return &Service{version: "0.2.0", access: func() string { return "" }, config: settings{Concurrency: defaultConcurrency}}
}

func localHandler() *handler {
	h := NewHandler(localService().options("8765")).(*handler)
	h.now = func() time.Time { return time.Date(2026, 12, 19, 16, 10, 0, 0, time.UTC) }
	return h
}

func send(h *handler, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://127.0.0.1:8765"+path, strings.NewReader(body))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func decoded(t *testing.T, w *httptest.ResponseRecorder, status int) map[string]any {
	t.Helper()
	var data map[string]any
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &data) != nil {
		t.Fatalf("status %d, wanted %d, %.140s", w.Code, status, w.Body.String())
	}
	return data
}

func TestPublicSamples(t *testing.T) {
	f, err := os.Open(filepath.Join("..", "..", "..", "docs", "api", "samples.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	d := json.NewDecoder(f)
	h := localHandler()
	count := 0
	for d.More() {
		count++
		var sample struct {
			Request steps.Params
			Status  int
			Body    map[string]any
		}
		if err := d.Decode(&sample); err != nil {
			t.Fatal(err)
		}
		var kind string
		if err := sample.Request.Read("type", &kind); err != nil {
			t.Fatal(err)
		}
		delete(sample.Request, "type")
		body, _ := json.Marshal(sample.Request)
		got := decoded(t, send(h, "POST", "/v1/detail/"+kind, string(body)), sample.Status)
		if !reflect.DeepEqual(got, sample.Body) {
			t.Fatalf("第 %d 条 HTTP 结果与样本不一致", count)
		}
	}
	if count < 68 {
		t.Fatalf("只校验了 %d 条样本", count)
	}
}

func TestInputsAndCalendar(t *testing.T) {
	h := localHandler()
	get := func(path string) map[string]any { return decoded(t, send(h, "GET", path, ""), 200) }
	const query = "?year=2026&month=12&day=20&hour=0&minute=10"
	d := get("/v1/detail/solar" + query)
	if !reflect.DeepEqual(d, get("/v1/detail/now")) || d["key"] != "阴遁4局-壬子" || d["standard"] != true {
		t.Fatal(d["key"])
	}
	if !reflect.DeepEqual(d["calendar"], get("/v1/calendar/day"+query)) {
		t.Fatal("calendar/day")
	}
	compact := get("/v1/detail/solar" + query + "&fields=key,palaces%5B%5D.star.text")
	if len(compact) != 2 || len(compact["palaces[].star.text"].([]any)) != 9 {
		t.Fatal(compact)
	}
	if get("/v1/paipan/now")["board_key"] != d["key"] {
		t.Fatal("now")
	}
	l := get("/v1/calendar/day?type=lunar&year=2025&month=6&day=8&is_leap_month=true")
	if l["lunar"].(map[string]any)["is_leap_month"] != true {
		t.Fatal("leap month")
	}
	year := get("/v1/calendar/lunar-year?year=2025")
	if year["leap_month"] != float64(6) || len(year["months"].([]any)) != 13 {
		t.Fatal(year)
	}
	terms := get("/v1/calendar/jieqi?year=2026")["terms"].([]any)
	if len(terms) != 24 || terms[0].(map[string]any)["name"] != "小寒" || terms[0].(map[string]any)["index"] != float64(23) || terms[23].(map[string]any)["name"] != "冬至" {
		t.Fatal(terms)
	}
	gz := get("/v1/detail/ganzhi?year=丙午&month=庚子&day=戊辰&hour=壬子&jieqi=大雪&fields=calendar.solar.year,key")
	if v, ok := gz["calendar.solar.year"]; !ok || v != nil || gz["key"] != d["key"] {
		t.Fatal(gz)
	}
	for _, field := range []string{"rules", "fields"} {
		data := decoded(t, send(h, "POST", "/v1/paipan/now", `{"`+field+`":null}`), 400)
		e := data["error"].(map[string]any)
		if e["code"] != "invalid_"+field || !strings.Contains(e["message"].(string), "/v1/detail/") {
			t.Fatal(e)
		}
	}
}

func TestWindowRoutesAreAbsentAndHostIsLocal(t *testing.T) {
	h := localHandler()
	for _, host := range []string{"127.0.0.1:8765", "localhost:8765", "127.0.0.1", "127.0.0.1:9000", "example.com:8765", "[::1]:8765", "127.0.0.1.example.com:8765"} {
		r := httptest.NewRequest("GET", "/health", nil)
		r.Host = host
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if (w.Code == 200) != (host == "127.0.0.1:8765" || host == "localhost:8765") {
			t.Error(host, w.Code)
		}
	}
	for _, path := range []string{"/api/account", "/api/account/avatar", "/api/license", "/api/app", "/api/admin", "/api/update", "/api/service", "/api/paipan/solar", "/api/service/start"} {
		for _, method := range []string{"GET", "POST", "OPTIONS"} {
			w := send(h, method, path, "")
			if w.Code != 404 || w.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatal(path, w.Code)
			}
		}
	}
	for _, path := range []string{"/health", "/v1/range", "/v1/batch", "/openapi.json", "/"} {
		r := httptest.NewRequest("OPTIONS", "http://localhost:8765"+path, nil)
		r.Header.Set("Origin", "https://example.com")
		r.Header.Set("Access-Control-Request-Private-Network", "true")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 204 || (w.Header().Get("Access-Control-Allow-Origin") == "*") != (path != "/") || (w.Header().Get("Access-Control-Allow-Private-Network") == "true") != (path != "/") {
			t.Fatal(path, w.Header())
		}
	}
	for _, access := range []string{"sign_in_required", "license_required"} {
		s := localService()
		s.access = func() string { return access }
		h.Options = s.options("8765")
		if got := decoded(t, send(h, "GET", "/v1/paipan/now", ""), 403); got["error"].(map[string]any)["code"] != access {
			t.Fatal(got)
		}
	}
}

func TestRequestLimits(t *testing.T) {
	h := localHandler()
	for _, n := range []int64{-1, maxBody + 1} {
		r := httptest.NewRequest("POST", "http://localhost:8765/v1/detail/solar", strings.NewReader(strings.Repeat(" ", maxBody+1)))
		r.ContentLength = n
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		decoded(t, w, 413)
	}
	for _, body := range []string{`[]`, `null`, `{}{}`, `{"year":true,"month":12,"day":20}`, `{"year":2026,"month":2,"day":null}`} {
		decoded(t, send(h, "POST", "/v1/detail/solar", body), 400)
	}
	for _, path := range []string{"/v1/detail/solar?year=2026&year=2020", "/v1/detail/now?rules=1", "/v1/calendar/jieqi?year=abc"} {
		decoded(t, send(h, "GET", path, ""), 400)
	}
	decoded(t, send(h, "GET", "/v1/batch", ""), 405)
	decoded(t, send(h, "PUT", "/health", ""), 405)
	s := localService()
	h.Options = s.options("8765")
	for range defaultConcurrency {
		finish, err := h.Begin(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil), false)
		if err != nil {
			t.Fatal(err)
		}
		defer finish(false)
	}
	decoded(t, send(h, "GET", "/v1/detail/now", ""), 429)
}

func TestBatchAndRange(t *testing.T) {
	h := localHandler()
	d := decoded(t, send(h, "POST", "/v1/batch", `{"items":[{"type":"now"},false,{"type":"solar","year":2026,"month":2,"day":31},{"type":"now","rules":{"ju":7},"fields":["key"]}],"fields":["dingju.ju"],"rules":{"ju":5}}`), 200)
	items := d["results"].([]any)
	if len(items) != 4 || items[0].(map[string]any)["data"].(map[string]any)["dingju.ju"] != float64(5) || items[1].(map[string]any)["ok"] != false || items[2].(map[string]any)["error"].(map[string]any)["code"] != "invalid_date" || items[3].(map[string]any)["data"].(map[string]any)["key"] != "阴遁7局-壬子" {
		t.Fatal(items)
	}
	tooMany := `{"items":[` + strings.Repeat("null,", maxRows) + "null]}"
	decoded(t, send(h, "POST", "/v1/batch", tooMany), 400)
	const format = `{"start":{"year":2026,"month":12,"day":20},"end":{"year":2026,"month":12,"day":21},"every_minutes":%d,"fields":["%s"]}`
	for _, n := range []int{1, 120, 2000} {
		d = decoded(t, send(h, "POST", "/v1/range", fmt.Sprintf(format, n, "key")), 200)
		rows := d["results"].([]any)
		if len(rows) != min(1000, (1439/n)+1) || (d["next"] != nil) != (n == 1) {
			t.Fatal(n, len(rows), d["next"])
		}
		if n == 1 && d["next"].(map[string]any)["minute"] != float64(40) {
			t.Fatal(d["next"])
		}
	}
	decoded(t, send(h, "POST", "/v1/range", fmt.Sprintf(format, 0, "key")), 400)
	decoded(t, send(h, "POST", "/v1/range", fmt.Sprintf(format, 1, "bad")), 400)
}

func TestClientDisconnectStopsSeries(t *testing.T) {
	for _, isRange := range []bool{true, false} {
		completed := make(chan int, 1)
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			n := 0
			s := series{count: 1000, isRange: isRange, row: func(i int) (any, error) {
				n++
				if i == 1 {
					select {
					case <-r.Context().Done():
					case <-time.After(3 * time.Second):
					}
				}
				return strings.Repeat("x", 8192), nil
			}}
			err := s.write(r.Context(), w)
			if err == nil || (!errors.Is(err, context.Canceled) && r.Context().Err() == nil) {
				t.Error("未停止计算", err)
			}
			completed <- n
		}))
		resp, err := server.Client().Get(server.URL)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.CopyN(io.Discard, resp.Body, 1)
		resp.Body.Close()
		select {
		case n := <-completed:
			if n > 2 {
				t.Fatal("断开后仍在计算", n)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("断开后未退出")
		}
		server.Close()
	}
}

func TestOfflineCatalog(t *testing.T) {
	h := localHandler()
	out := decoded(t, send(h, "GET", "/openapi.json", ""), 200)
	paths := out["paths"].(map[string]any)
	if len(paths) != len(h.routes) || out["openapi"] != "3.1.0" {
		t.Fatal("接口说明不完整")
	}
	for path, r := range h.routes {
		item := paths[path].(map[string]any)
		if item["post"] == nil || (item["get"] == nil) != r.postOnly {
			t.Fatal(path)
		}
	}
	w := send(h, "GET", "/", "")
	if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "" || strings.Contains(w.Body.String(), "https://") || !strings.Contains(w.Body.String(), "计算值目录") {
		t.Fatal("说明页必须离线可用")
	}
}
