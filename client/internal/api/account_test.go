package api

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

const email = "reader@example.com"

type worker struct {
	*httptest.Server
	token   string
	revoked atomic.Bool
	broken  atomic.Bool
	calls   atomic.Int32
}

func newWorker(t *testing.T) *worker {
	t.Helper()
	f := &worker{token: rand.Text()}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls.Add(1)
		if f.broken.Load() {
			w.WriteHeader(502)
			return
		}
		path := strings.TrimPrefix(r.URL.Path, "/v1/auth/")
		auth := r.Header.Get("Authorization")
		if path == "me" || path == "password" || path == "logout" {
			if auth != "Bearer "+f.token || f.revoked.Load() {
				reject(w, 401, "unauthorized", "登录已失效")
				return
			}
		} else if auth != "" {
			t.Error("公开请求不应携带会话令牌")
		}
		var body map[string]any
		if r.Method == "POST" && json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("账号请求体无效")
		}
		switch path {
		case "otp/request":
			if body["purpose"] != "register" {
				t.Error("验证码用途有误")
			}
			write(w, 200, map[string]any{"cooldown_seconds": 60, "expires_in_seconds": 600, "token": f.token})
		case "register", "otp/verify", "login":
			if body["email"] != email {
				t.Error("未传递邮箱")
			}
			if path == "login" && body["password"] == nil {
				t.Error("未传递密码")
			}
			if path != "login" && body["code"] == nil {
				t.Error("未传递验证码")
			}
			write(w, 200, map[string]any{"email": email, "token": f.token, "has_password": body["password"] != nil, "remember": body["remember"] == true})
		case "password/reset", "logout":
			if path == "password/reset" && (body["new_password"] == nil || body["code"] == nil) {
				t.Error("重设密码参数缺失")
			}
			f.revoked.Store(true)
			write(w, 200, map[string]any{"ok": true, "token": f.token})
		case "password", "me":
			if path == "me" && r.Method != "GET" {
				t.Error("会话检查应使用 GET")
			}
			if path == "password" && (body["current_password"] == nil || body["new_password"] == nil) {
				t.Error("修改密码参数缺失")
			}
			write(w, 200, map[string]any{"email": email, "has_password": true, "token": f.token})
		default:
			t.Error("账号服务路径有误")
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func login(t *testing.T, s *Server, remember bool) {
	t.Helper()
	state := expect(t, send(s, "account/login/password", map[string]any{"email": email, "password": rand.Text(), "remember": remember}), 200, "")
	if state["signed_in"] != true || state["remember"] != remember || state["email"] != email {
		t.Fatal("未登录")
	}
}

func TestAccountActionsKeepSecretsLocal(t *testing.T) {
	f := newWorker(t)
	s := testServer(t, f.URL, &memoryStore{})
	app := expect(t, send(s, "app", nil), 200, "")
	if app["account_service_configured"] != true {
		t.Fatal("账号服务配置未生效")
	}
	for _, tc := range []struct {
		path string
		body map[string]any
		key  string
		want any
	}{
		{"code", map[string]any{"email": email, "purpose": "register"}, "cooldown_seconds", 60.0},
		{"register", map[string]any{"email": email, "code": rand.Text(), "remember": true}, "signed_in", true},
		{"login/code", map[string]any{"email": email, "code": rand.Text(), "remember": true}, "has_password", false},
		{"login/password", map[string]any{"email": email, "password": rand.Text(), "remember": true}, "has_password", true},
		{"password", map[string]any{"current_password": rand.Text(), "new_password": rand.Text()}, "has_password", true},
		{"password/reset", map[string]any{"email": email, "code": rand.Text(), "new_password": rand.Text()}, "ok", true},
	} {
		w := send(s, "account/"+tc.path, tc.body)
		result := expect(t, w, 200, "")
		if result[tc.key] != tc.want {
			t.Errorf("接口 %s 返回不符", tc.path)
		}
		if strings.Contains(w.Body.String(), f.token) || strings.Contains(w.Body.String(), s.token) {
			t.Fatal("账号接口泄露令牌")
		}
	}
	expect(t, send(s, "paipan/solar", "{}"), 403, "sign_in_required")
}

func TestOfflineAndRevocation(t *testing.T) {
	f := newWorker(t)
	store := &memoryStore{}
	login(t, testServer(t, f.URL, store), true)
	f.broken.Store(true)
	s := testServer(t, f.URL, store)
	expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	state := expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	if state["offline"] != true || state["signed_in"] != true {
		t.Fatal("服务故障不应注销本地会话")
	}
	n := f.calls.Load()
	expect(t, send(s, "paipan/solar", `{"year":2025,"month":8,"day":1}`), 200, "")
	if f.calls.Load() != n {
		t.Fatal("排盘不应访问网络")
	}
	f.broken.Store(false)
	expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	w := send(s, "account", nil)
	waitForProfile(t, s)
	if expect(t, w, 200, "")["offline"] != false || strings.Contains(w.Body.String(), f.token) {
		t.Fatal("恢复连接后账号状态不正确")
	}
	f.revoked.Store(true)
	expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	state = expect(t, send(s, "account", nil), 200, "")
	if state["signed_in"] != false || state["last_email"] != email || bytes.Contains(store.data, []byte(f.token)) {
		t.Fatal("服务已确认会话失效")
	}
	expect(t, send(s, "paipan/solar", "{}"), 403, "sign_in_required")
}

func TestRememberAndOfflineLogout(t *testing.T) {
	f := newWorker(t)
	store := &memoryStore{}
	s := testServer(t, f.URL, store)
	login(t, s, true)
	login(t, s, false)
	if !s.accounts.SignedIn() || bytes.Contains(store.data, []byte(f.token)) {
		t.Fatal("临时会话只能保存在进程内")
	}
	fresh := testServer(t, f.URL, store)
	state := expect(t, send(fresh, "account", nil), 200, "")
	if state["signed_in"] != false || state["last_email"] != email {
		t.Fatal("重启后应只保留上次邮箱")
	}
	login(t, s, true)
	if testServer(t, "https://other.example.com", store).accounts.SignedIn() {
		t.Fatal("不同账号服务不能共用会话")
	}
	f.Close()
	expect(t, send(s, "account", nil), 200, "")
	waitForProfile(t, s)
	if expect(t, send(s, "account", nil), 200, "")["offline"] != true {
		t.Fatal("服务断开时应标记离线")
	}
	waitForProfile(t, s)
	state = expect(t, send(s, "account/logout", "{}"), 200, "")
	if state["signed_in"] != false || state["last_email"] != email || testServer(t, f.URL, store).accounts.SignedIn() {
		t.Fatal("离线退出未清理本地会话")
	}
}

func TestAccountErrors(t *testing.T) {
	for code, status := range map[string]int{
		"account_not_found": 404, "account_exists": 409, "invalid_email": 400, "invalid_code": 400,
		"code_expired": 400, "weak_password": 400, "invalid_credentials": 400, "current_password_required": 400,
		"otp_cooldown": 429, "rate_limited": 429, "mail_failed": 502, "network_error": 502,
	} {
		t.Run(code, func(t *testing.T) {
			f := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				problem := map[string]any{"code": code, "message": "请求失败"}
				if status == 429 {
					problem["retry_after_seconds"] = 42
				}
				write(w, status, map[string]any{"error": problem})
			}))
			defer f.Close()
			s := testServer(t, f.URL, &memoryStore{})
			w := send(s, "account/code", map[string]any{"email": email, "purpose": "login"})
			got := expect(t, w, status, code)
			if status == 429 && (got["error"].(map[string]any)["retry_after_seconds"] != 42.0 || w.Header().Get("Retry-After") != "42") {
				t.Fatal("缺少重试时间")
			}
		})
	}
}

func TestServiceAddress(t *testing.T) {
	for _, address := range []string{"", "http://auth.example.com", "https://auth.example.com/?a=b", "https://auth.example.com/#bad"} {
		s := testServer(t, address, &memoryStore{})
		if s.accounts.Configured() {
			t.Fatal("不应接受无效的账号服务地址")
		}
	}
	second := newWorker(t)
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, second.URL+"/v1/auth/login", 307)
	}))
	defer first.Close()
	s := testServer(t, first.URL, &memoryStore{})
	expect(t, send(s, "account/login/password", map[string]any{"email": email, "password": rand.Text(), "remember": true}), 502, "network_error")
	if second.calls.Load() != 0 {
		t.Fatal("登录请求不应跟随重定向")
	}
}

type writeFault struct {
	memoryStore
	blocked bool
}

func (m *writeFault) Save(b []byte) error {
	if m.blocked {
		return errors.New("模拟保存失败")
	}
	return m.memoryStore.Save(b)
}
func (m *writeFault) Clear() error {
	if m.blocked {
		return errors.New("模拟清除失败")
	}
	return m.memoryStore.Clear()
}

func TestLoginSurvivesStorageFailure(t *testing.T) {
	for _, action := range []string{"register", "login/code", "login/password"} {
		t.Run(action, func(t *testing.T) {
			f := newWorker(t)
			store := &writeFault{blocked: true}
			s := testServer(t, f.URL, store)
			form := map[string]any{"email": email, "remember": true}
			if action == "login/password" {
				form["password"] = rand.Text()
			} else {
				form["code"] = rand.Text()
			}
			state := expect(t, send(s, "account/"+action, form), 200, "")
			if state["signed_in"] != true || state["remember"] != false || state["last_email"] != email || !s.accounts.SignedIn() {
				t.Fatal("无法保存会话时应保持本次登录")
			}
			expect(t, send(s, "paipan/solar", `{"year":2025,"month":8,"day":1}`), 200, "")
			expect(t, send(s, "account/logout", "{}"), 200, "")
			if testServer(t, f.URL, store).accounts.SignedIn() {
				t.Fatal("临时会话不应跨进程恢复")
			}
		})
	}
}

func TestRetryLocalLogout(t *testing.T) {
	f := newWorker(t)
	store := &writeFault{}
	s := testServer(t, f.URL, store)
	login(t, s, true)
	store.blocked = true
	w := send(s, "account/logout", "{}")
	expect(t, w, 500, "storage_error")
	if s.accounts.SignedIn() || strings.Contains(w.Body.String(), "模拟") || strings.Contains(w.Body.String(), f.token) {
		t.Fatal("内存会话应立即清空且不返回内部错误")
	}
	expect(t, send(s, "paipan/solar", "{}"), 403, "sign_in_required")
	store.blocked = false
	state := expect(t, send(s, "account/logout", "{}"), 200, "")
	if state["last_email"] != email || testServer(t, f.URL, store).accounts.SignedIn() {
		t.Fatal("重试未清理本机会话")
	}
}
