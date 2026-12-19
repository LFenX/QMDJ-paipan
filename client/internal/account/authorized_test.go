package account

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOldSessionGetsIDOnlyFromAccountService(t *testing.T) {
	uid, token := rand.Text(), rand.Text()
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/auth/login":
			json.NewEncoder(w).Encode(reply{Email: "reader@example.com", Token: token})
		case "/v1/auth/me":
			if r.Header.Get("Authorization") != "Bearer "+token {
				t.Error("账号请求缺少会话")
			}
			json.NewEncoder(w).Encode(reply{Email: "reader@example.com", UID: uid})
		default:
			t.Error("请求了未知接口")
		}
	}))
	defer service.Close()
	c := New(service.URL, failedStore{})
	_, err := c.Submit(t.Context(), "login/password", Form{Email: "reader@example.com", Password: rand.Text()})
	if err != nil || !c.SignedIn() || c.UID() != "" {
		t.Fatal("旧版响应不应影响登录或推断账号编号")
	}
	data, err := json.Marshal(c.Status(t.Context()))
	if err != nil || c.UID() != uid || strings.Contains(string(data), uid) || strings.Contains(string(data), token) {
		t.Fatal("本机账号编号不得传给窗口")
	}
}

func TestAuthorizedUsesCurrentSessionOnly(t *testing.T) {
	first, second := rand.Text(), rand.Text()
	pending, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer "+first {
			close(pending)
			<-release
		} else if r.Header.Get("Authorization") != "Bearer "+second {
			t.Error("没有使用当前会话")
		}
		w.WriteHeader(401)
		json.NewEncoder(w).Encode(reply{Failure: &Error{Code: "unauthorized", Message: "登录已失效"}})
	}))
	defer server.Close()
	c := New(server.URL, failedStore{})
	c.save(session{UID: "a", Token: first})
	done := make(chan error, 1)
	check := func(uid string) error {
		_, err := c.Authorized(t.Context(), uid, "POST", "/v1/license/check", struct{}{})
		return err
	}
	go func() { done <- check("a") }()
	<-pending
	c.mu.Lock()
	c.save(session{UID: "b", Token: second})
	c.mu.Unlock()
	close(release)
	if <-done == nil || c.UID() != "b" {
		t.Fatal("过期响应清除了新会话")
	}
	if check("a") == nil || c.UID() != "b" {
		t.Fatal("接受了已退出账号的请求")
	}
	var problem *Error
	if !errors.As(check("b"), &problem) || problem.Code != "sign_in_required" || c.SignedIn() {
		t.Fatal("服务端明确注销后仍保留登录")
	}
}
