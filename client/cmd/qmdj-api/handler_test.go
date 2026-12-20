package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

const (
	local     = "127.0.0.1:33096"
	origin    = "https://api.example.com"
	solar     = "/v1/detail/solar?year=2026&month=12&day=20&hour=0&minute=10"
	fullRange = `{"start":{"year":2026,"month":12,"day":20},"end":{"year":2026,"month":12,"day":21},"every_minutes":1}`
)

func testKey() string {
	var value [32]byte
	rand.Read(value[:])
	return keyPrefix + base64.RawURLEncoding.EncodeToString(value[:])
}

func allow(context.Context, string, int) (string, string) { return "record_1", "" }

func apiHandler(c config, keys *keyring, out io.Writer) http.Handler {
	return newAccountService(c.account, c.proxy).handler(c, keys, out)
}

func request(method, path, body, key string) *http.Request {
	r := httptest.NewRequest(method, origin+path, strings.NewReader(body))
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
	}
	return r
}

func send(h http.Handler, r *http.Request) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func checkStatus(t *testing.T, w *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("预期 %d，实际 %d", status, w.Code)
	}
	if code != "" {
		var data struct {
			Error struct{ Code, Message string }
		}
		if json.Unmarshal(w.Body.Bytes(), &data) != nil || data.Error.Code != code || data.Error.Message == "" {
			t.Fatalf("错误类型应为 %s", code)
		}
	}
}

func TestHostPublicRoutesAndCORS(t *testing.T) {
	keys := newKeyring(func(context.Context, string, int) (string, string) {
		t.Fatal("公开接口和预检不应联系账号服务")
		return "", ""
	})
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	for _, host := range []string{"api.example.com.invalid", "localhost:33096", "127.0.0.1", "api.example.com:33096", "127.0.0.1:33095", ""} {
		r := request("GET", "/health", "", "")
		r.Host = host
		r.Header.Set("X-Forwarded-Host", "api.example.com")
		checkStatus(t, send(h, r), 403, "invalid_host")
	}
	for _, path := range []string{"/health", "/openapi.json", "/v1/fields", "/v1/rules"} {
		for _, host := range []string{local, "API.EXAMPLE.COM"} {
			r := request("GET", path, "", "")
			r.Host = host
			w := send(h, r)
			checkStatus(t, w, 200, "")
			if w.Header().Get("Access-Control-Allow-Origin") != "*" || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("公开响应头错误")
			}
		}
	}
	pre := request("OPTIONS", "/v1/batch", "", "")
	pre.Header.Set("Access-Control-Request-Headers", "authorization,content-type")
	pre.Header.Set("Access-Control-Request-Method", "POST")
	w := send(h, pre)
	checkStatus(t, w, 204, "")
	if w.Header().Get("Access-Control-Allow-Methods") != "POST, OPTIONS" || w.Header().Get("Access-Control-Allow-Headers") != "Authorization, Content-Type" || w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("浏览器预检有误")
	}
	var doc struct {
		Servers    []struct{ URL string }
		Security   []map[string][]string
		Components struct {
			SecuritySchemes map[string]struct{ Type, Scheme string }
		}
		Paths map[string]map[string]map[string]json.RawMessage
	}
	if json.Unmarshal(send(h, request("GET", "/openapi.json", "", "")).Body.Bytes(), &doc) != nil || len(doc.Servers) != 1 || doc.Servers[0].URL != origin || len(doc.Security) != 1 || doc.Security[0]["bearerAuth"] == nil || doc.Components.SecuritySchemes["bearerAuth"].Scheme != "bearer" {
		t.Fatal("没有声明服务地址和 Bearer 鉴权")
	}
	count := 0
	for path, methods := range doc.Paths {
		for method, op := range methods {
			r := request(strings.ToUpper(method), path, "", "")
			// 同一来源连续 20 次无密钥后会被限流，分开测试两种请求方式。
			if method == "post" {
				r.Header.Set("CF-Connecting-IP", "192.0.2.2")
			}
			if string(op["security"]) == "[]" {
				checkStatus(t, send(h, r), 200, "")
				continue
			}
			checkStatus(t, send(h, r), 401, invalid)
			count++
		}
	}
	if count != 25 {
		t.Fatalf("受保护的调用方式有 %d 个", count)
	}
}

func TestDocumentationRevalidation(t *testing.T) {
	h := apiHandler(config{origin: origin, listen: local}, newKeyring(allow), io.Discard)
	for path, content := range map[string][]byte{"/": home, "/guide": guide} {
		w := send(h, request("GET", path, "", ""))
		checkStatus(t, w, 200, "")
		tag := w.Header().Get("ETag")
		if tag == "" || tag != document("", content).ETag || tag == document("", []byte("变更")).ETag || !bytes.Equal(w.Body.Bytes(), content) ||
			w.Header().Get("Content-Type") != "text/html; charset=utf-8" || w.Header().Get("Content-Security-Policy") != chartapi.PagePolicy+"; img-src 'self' data:" || w.Header().Get("Cache-Control") != "no-cache" {
			t.Fatal("说明页内容或缓存策略有误")
		}
		for _, method := range []string{"GET", "HEAD"} {
			r := request(method, path, "", "")
			r.Header.Set("If-None-Match", `"old", W/`+tag)
			w = send(h, r)
			checkStatus(t, w, 304, "")
			if w.Body.Len() != 0 || w.Header().Get("ETag") != tag || w.Header().Get("Cache-Control") != "no-cache" {
				t.Fatal("缓存命中仍传输正文或丢失版本")
			}
		}
		r := request("GET", path, "", "")
		r.Header.Set("If-None-Match", `"old"`)
		checkStatus(t, send(h, r), 200, "")
	}
}

func TestAnonymousErrorsAndLogPrivacy(t *testing.T) {
	key, bad := testKey(), testKey()
	calls := 0
	keys := newKeyring(func(_ context.Context, s string, _ int) (string, string) {
		calls++
		if s == key {
			return "record_1", ""
		}
		return "", invalid
	})
	var buf bytes.Buffer
	h := apiHandler(config{origin: origin, listen: local}, keys, &buf)
	var message string
	for _, r := range []*http.Request{
		request("GET", solar, "", ""), request("GET", solar, "", "bad"), request("GET", solar, "", bad),
		request("GET", solar+"&api_key=wrong", "", key), request("GET", solar+"&foo="+key, "", key),
		request("GET", "/health?x=%71"+key[1:], "", ""), request("GET", "/"+key, "", ""),
	} {
		w := send(h, r)
		checkStatus(t, w, 401, invalid)
		if message != "" && message != w.Body.String() {
			t.Fatal("无效密钥的提示应统一")
		}
		message = w.Body.String()
	}
	r := request("POST", "/v1/detail/solar", `{"privateParameter":"hiddenValue"}`, key)
	r.RemoteAddr = "192.0.2.19:17888"
	r.Header.Set("CF-Connecting-IP", "2001:db8::6")
	checkStatus(t, send(h, r), 400, "bad_request")
	checkStatus(t, send(h, request("GET", "/unknown/hiddenValue?privateParameter=1", "", key)), 404, "not_found")
	good := send(h, request("GET", solar, "", key))
	checkStatus(t, good, 200, "")
	if calls != 2 {
		t.Fatal("格式校验或缓存未生效")
	}
	for _, name := range []string{"X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "Retry-After"} {
		if !strings.Contains(good.Header().Get("Access-Control-Expose-Headers"), name) {
			t.Fatal("未暴露限流响应头")
		}
	}
	for _, private := range []string{key, bad, "hiddenValue", "privateParameter", "192.0.2", "2001:db8", "year", "?", "Bearer", "api.example.com", "unknown"} {
		if strings.Contains(buf.String(), private) {
			t.Fatal("访问日志泄漏请求信息")
		}
	}
	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) != 10 {
		t.Fatal("访问日志条数错误")
	}
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) != 5 || (fields[1] != "-" && fields[1] != "/v1/detail/solar") || (fields[4] != "-" && fields[4] != "record_1") {
			t.Fatal("日志字段超出约定")
		}
		if _, err := time.Parse(time.RFC3339Nano, fields[0]); err != nil {
			t.Fatal("日志缺少时间")
		}
		if _, err := time.ParseDuration(fields[3]); err != nil {
			t.Fatal("日志缺少耗时")
		}
	}
	if !strings.Contains(lines[9], "/v1/detail/solar 200 ") || !strings.HasSuffix(lines[9], " record_1") {
		t.Fatal("未记录密钥编号或状态码")
	}
}

func TestOfficialSamples(t *testing.T) {
	f, err := os.Open(filepath.Join("..", "..", "..", "docs", "api", "samples.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	keys := newKeyring(allow)
	h := apiHandler(config{origin: origin, listen: local}, keys, io.Discard)
	key := testKey()
	d := json.NewDecoder(f)
	count := 0
	for d.More() {
		if count == limit {
			key = testKey()
		}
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
		response := send(h, request("POST", "/v1/detail/"+kind, string(body), key))
		checkStatus(t, response, sample.Status, "")
		var got map[string]any
		if json.Unmarshal(response.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, sample.Body) {
			t.Fatalf("第 %d 条结果与本机样本不同", count)
		}
	}
	if count < 68 {
		t.Fatal("公开样本不足")
	}
	t.Logf("已核对 %d 条官方 API 响应", count)
}
