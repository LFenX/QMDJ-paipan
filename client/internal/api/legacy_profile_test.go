package api

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

func profileWorker(t *testing.T, me, renew http.HandlerFunc) func() *Server {
	t.Helper()
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	issued := time.Now()
	var activated atomic.Bool
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/auth/login":
			write(w, 200, map[string]any{"email": email, "uid": "first", "remember": true, "token": rand.Text()})
		case "/v1/auth/me":
			me(w, r)
		case "/v1/license/check":
			var req struct{ Device struct{ ID string } }
			if json.NewDecoder(r.Body).Decode(&req) != nil {
				t.Error("核对请求无效")
				return
			}
			if activated.Swap(true) && renew != nil {
				renew(w, r)
				return
			}
			raw, _ := json.Marshal(map[string]any{"v": 1, "kid": "id", "uid": "first", "dev": req.Device.ID,
				"exp": 0, "ren": issued.Add(7 * 24 * time.Hour).UnixMilli(), "iat": issued.UnixMilli()})
			body := base64.RawURLEncoding.EncodeToString(raw)
			sig := base64.RawURLEncoding.EncodeToString(ed25519.Sign(private, []byte(body)))
			write(w, 200, map[string]any{"state": "active", "token": body + "." + sig, "owner": false})
		default:
			t.Error("意外请求")
		}
	}))
	t.Cleanup(remote.Close)
	sessions := &memoryStore{}
	files := map[string]*memoryStore{}
	return func() *Server {
		s := testServer(t, remote.URL, sessions)
		now := issued
		if s.accounts.SignedIn() {
			now = now.Add(31 * time.Minute)
		}
		m, err := license.New(s.accounts, license.Config{Mode: "enforce", OS: "windows", Version: s.version,
			PublicKey: base64.StdEncoding.EncodeToString(public), Now: func() time.Time { return now },
			Store: func(name string) account.Store {
				if files[name] == nil {
					files[name] = &memoryStore{}
				}
				return files[name]
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		s.license = m
		return s
	}
}

func TestLegacyProfileKeepsActivatedAccount(t *testing.T) {
	profiles := make(chan map[string]any, 2)
	profiles <- map[string]any{"email": email, "has_password": true}
	profiles <- map[string]any{"email": email, "has_password": true, "uid": "second"}
	close(profiles)
	open := profileWorker(t, func(w http.ResponseWriter, _ *http.Request) { write(w, 200, <-profiles) }, nil)
	s := open()
	login(t, s, true)
	if expect(t, send(s, "license", nil), 200, "")["state"] != "active" {
		t.Fatal("未激活")
	}
	const chart = `{"year":2026,"month":12,"day":20}`
	for _, tc := range []struct {
		uid    string
		status int
		code   string
	}{{"first", 200, ""}, {"second", 403, "license_required"}} {
		expect(t, send(s, "account", nil), 200, "")
		waitForProfile(t, s)
		expect(t, send(s, "paipan/solar", chart), tc.status, tc.code)
		if !s.accounts.Local().HasPassword || s.accounts.UID() != tc.uid || open().accounts.UID() != tc.uid {
			t.Fatal("会话与保存的账号不一致")
		}
	}
}
