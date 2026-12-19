package api

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
)

func TestOfficialWindow(t *testing.T) {
	var random [32]byte
	rand.Read(random[:])
	key := "qmdj-sk-" + base64.RawURLEncoding.EncodeToString(random[:])
	token, uid := rand.Text(), rand.Text()
	record := map[string]any{"id": "test_1-A", "name": "脚本", "tail": key[len(key)-4:], "created_at": 1, "last_used": 2, "calls": 3, "key": key, "uid": uid}
	var calls atomic.Int32
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/auth/login" {
			write(w, 200, map[string]any{"token": token, "uid": uid, "email": email, "remember": true})
			return
		}
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer "+token || r.URL.RawQuery != "" {
			t.Error("密钥操作必须使用当前会话及固定路径")
		}
		var body map[string]string
		if r.Method == "POST" && json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("需要 JSON 请求体")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/api-keys":
			write(w, 200, map[string]any{"keys": []any{record}, "key": key, "url": "https://example.com"})
		case "POST /v1/api-keys":
			if len(body) != 1 {
				t.Error("创建请求只能传名称")
			}
			switch body["name"] {
			case "脚本":
				write(w, 200, map[string]any{"record": record, "key": key})
			case "上限":
				reject(w, 409, "api_key_limit", "已到上限")
			case "未激活":
				reject(w, 403, "license_required", "需要激活")
			case "":
				reject(w, 400, "invalid_name", "请填写名称")
			default:
				t.Error("发送了未知参数")
			}
		case "POST /v1/api-keys/test_1-A/delete":
			if len(body) != 0 {
				t.Error("删除请求必须为空对象")
			}
			write(w, 200, map[string]any{"ok": true, "key": key})
		case "POST /v1/api-keys/unknown/delete":
			reject(w, 404, "not_found", "没有这个密钥")
		default:
			t.Error("转发了未授权路径")
		}
	}))
	defer account.Close()
	for _, platform := range []string{"windows", "android"} {
		t.Run(platform, func(t *testing.T) {
			store := &memoryStore{}
			s := testServer(t, account.URL, store)
			WithPlatform(platform)(s)
			var opened string
			s.service = chartapi.New(s.version, filepath.Join(t.TempDir(), "service.json"), func() string { return "" }, func(url string) error {
				if opened != "" {
					return errors.New("无法打开")
				}
				opened = url
				return nil
			})
			t.Cleanup(s.service.Close)
			expect(t, send(s, "official", nil), 403, "sign_in_required")
			expect(t, send(s, "official/keys", `{"name":"脚本"}`), 403, "sign_in_required")
			login(t, s, true)
			saved := bytes.Clone(store.data)
			before := calls.Load()
			expect(t, send(s, "official/open", `{"url":"https://example.com"}`), 400, "bad_request")
			expect(t, send(s, "official/keys", `{"name":"脚本","key":"x"}`), 400, "bad_request")
			expect(t, send(s, "official/keys/test_1-A/delete", `{"id":"x"}`), 400, "bad_request")
			expect(t, send(s, "official/keys/../delete", "{}"), 404, "not_found")
			expect(t, send(s, "official/keys/check", "{}"), 404, "not_found")
			expect(t, send(s, "official?extra=1", nil), 400, "bad_request")
			if _, err := s.accounts.Authorized(t.Context(), uid, "POST", "/v1/api-keys/check", struct{}{}); err == nil {
				t.Fatal("不允许用会话核对密钥")
			}
			if expect(t, send(s, "official/open", "{}"), 200, "")["ok"] != true || opened != "https://qmdj.lfen.ink" || s.service.Status().Running {
				t.Fatal("未独立打开固定说明页")
			}
			expect(t, send(s, "official/open", "{}"), 500, "open_failed")
			if calls.Load() != before {
				t.Fatal("本地拒绝或打开说明页时不应转发")
			}
			response := send(s, "official/keys", `{"name":"脚本"}`)
			created := expect(t, response, 200, "")
			if created["key"] != key || strings.Count(response.Body.String(), key) != 1 || strings.Contains(response.Body.String(), uid) {
				t.Fatal("创建响应应只显示一次完整密钥")
			}
			listed := send(s, "official", nil)
			list := expect(t, listed, 200, "")
			keys := list["keys"].([]any)
			if list["url"] != opened || len(keys) != 1 || len(keys[0].(map[string]any)) != 6 || keys[0].(map[string]any)["calls"] != float64(3) || strings.Contains(listed.Body.String(), key) || strings.Contains(listed.Body.String(), uid) {
				t.Fatal("列表只能返回固定地址和记录摘要")
			}
			for _, tc := range []struct {
				name      string
				status    int
				code, msg string
			}{{"上限", 409, "api_key_limit", "已到上限"}, {"未激活", 403, "license_required", "需要激活"}, {"", 400, "invalid_name", "请填写名称"}} {
				d := expect(t, send(s, "official/keys", map[string]string{"name": tc.name}), tc.status, tc.code)
				if d["error"].(map[string]any)["message"] != tc.msg {
					t.Fatal("账号服务的错误未原样返回")
				}
			}
			expect(t, send(s, "official/keys/unknown/delete", "{}"), 404, "not_found")
			deleted := send(s, "official/keys/test_1-A/delete", "{}")
			if expect(t, deleted, 200, "")["ok"] != true || strings.Contains(deleted.Body.String(), key) || !bytes.Equal(saved, store.data) || bytes.Contains(store.data, []byte(key)) {
				t.Fatal("删除响应或持久化数据不符合约定")
			}
		})
	}
}
