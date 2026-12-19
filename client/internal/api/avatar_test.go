package api

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

func TestAvatarLocalOnly(t *testing.T) {
	f := newWorker(t)
	stored := &memoryStore{}
	dir := t.TempDir()
	open := func() *Server {
		s := testServer(t, f.URL, stored)
		s.accounts = account.NewWithAvatars(f.URL, stored, dir)
		return s
	}
	s := open()
	avatar := func(s *Server, want string) {
		t.Helper()
		got := expect(t, send(s, "account", nil), 200, "")
		waitForProfile(t, s)
		if got["avatar"] != want {
			t.Fatal("头像未恢复")
		}
	}
	avatar(s, "")
	expect(t, send(s, "account/avatar", map[string]string{"avatar": "lg-fox-1"}), 403, "sign_in_required")
	login(t, s, true)
	avatar(s, "")
	saved := bytes.Clone(stored.data)
	requests := f.calls.Load()
	prefix := "data:image/png;base64,"
	raw := make([]byte, (account.MaxAvatar-len(prefix))/4*3)
	copy(raw, "\x89PNG\r\n\x1a\n")
	picture := prefix + base64.StdEncoding.EncodeToString(raw) + "\r\n"
	if len(picture) != account.MaxAvatar {
		t.Fatal("测试样本长度不符")
	}
	for _, value := range []string{"lg-fox-1", picture, "lorelei-3"} {
		w := send(s, "account/avatar", map[string]string{"avatar": value})
		got := expect(t, w, 200, "")
		if got["avatar"] != value || got["signed_in"] != true || got["email"] != email || got["remember"] != true || strings.Contains(w.Body.String(), f.token) {
			t.Fatal("头像响应应包含当前账号的公开字段")
		}
	}
	for _, invalid := range []any{
		`{}`, `{"avatar":null}`, `{"avatar":42}`, `{"avatar":""}`, `{"avatar":"other"}`,
		`{"avatar":"lg-fox-1","email":"other@example.com"}`,
		map[string]string{"avatar": picture + "\n"}, map[string]string{"avatar": strings.Repeat("a", 500<<10)},
	} {
		expect(t, send(s, "account/avatar", invalid), 400, "invalid_avatar")
	}
	if !bytes.Equal(stored.data, saved) || f.calls.Load() != requests {
		t.Fatal("头像保存改动登录文件或访问了账号服务")
	}
	avatar(open(), "lorelei-3")
	f.broken.Store(true)
	avatar(s, "lorelei-3")
	got := expect(t, send(s, "account/avatar", `{"avatar":"huaji-36"}`), 200, "")
	if got["offline"] != true || got["avatar"] != "huaji-36" {
		t.Fatal("离线时头像保存失败")
	}
	f.broken.Store(false)
	out := expect(t, send(s, "account/logout", "{}"), 200, "")
	if out["avatar"] != "" || out["signed_in"] != false {
		t.Fatal("退出后泄露头像")
	}
	avatar(s, "")
	f.revoked.Store(false)
	s = open()
	login(t, s, false)
	avatar(s, "huaji-36")
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 1 || strings.Contains(files[0].Name(), "@") {
		t.Fatal("应只留下一个匿名头像文件")
	}
	path := filepath.Join(dir, files[0].Name())
	data, err := os.ReadFile(path)
	if err != nil || bytes.Contains(data, []byte(f.token)) || bytes.Contains(data, []byte(email)) {
		t.Fatal("头像文件不应包含账号信息")
	}
	data[len(data)-1] = '4'
	for _, broken := range [][]byte{data, []byte("broken"), make([]byte, account.MaxAvatar+128)} {
		if err := os.WriteFile(path, broken, 0600); err != nil {
			t.Fatal(err)
		}
		avatar(s, "")
		expect(t, send(s, "paipan/solar", `{"year":2025,"month":8,"day":1}`), 200, "")
	}
	expect(t, send(s, "account/avatar", `{"avatar":"lg-bear-4"}`), 200, "")
	avatar(s, "lg-bear-4")
}

func TestAvatarIsolation(t *testing.T) {
	token := rand.Text()
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/auth/login":
			var form account.Form
			if json.NewDecoder(r.Body).Decode(&form) != nil {
				t.Error("登录请求无效")
			}
			write(w, 200, map[string]any{"email": form.Email, "token": token})
		case "/v1/auth/logout":
			write(w, 200, map[string]bool{"ok": true})
		default:
			t.Error("不应访问其他服务")
		}
	}))
	defer worker.Close()
	s := testServer(t, worker.URL, &memoryStore{})
	const second = "other@example.com"
	for _, tc := range []struct{ user, want, set string }{
		{email, "", "lg-cat-1"}, {second, "", "lorelei-10"}, {email, "lg-cat-1", ""}, {second, "lorelei-10", ""},
	} {
		got := expect(t, send(s, "account/login/password", map[string]any{"email": tc.user, "password": rand.Text(), "remember": false}), 200, "")
		if got["avatar"] != tc.want {
			t.Fatal("账号切换时读到了错误的头像")
		}
		if tc.set != "" {
			expect(t, send(s, "account/avatar", map[string]string{"avatar": tc.set}), 200, "")
		}
		expect(t, send(s, "account/logout", "{}"), 200, "")
	}
}

func TestAvatarStorageFailure(t *testing.T) {
	f := newWorker(t)
	blocked := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocked, nil, 0600); err != nil {
		t.Fatal(err)
	}
	s := testServer(t, f.URL, &memoryStore{})
	s.accounts = account.NewWithAvatars(f.URL, &memoryStore{}, blocked)
	login(t, s, false)
	expect(t, send(s, "account/avatar", `{"avatar":"lg-cat-1"}`), 500, "storage_error")
	if !s.accounts.SignedIn() {
		t.Fatal("头像保存失败不能清除登录状态")
	}
}
