package account

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type failedStore struct{}

func (failedStore) Load() ([]byte, error) { return nil, errors.New("不可读") }
func (failedStore) Save([]byte) error     { return errors.New("保存失败") }

func (failedStore) Clear() error { return errors.New("清除失败") }

func TestNoPrivateErrorDetails(t *testing.T) {
	token := rand.Text()
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(reply{Failure: &Error{Code: "invalid_credentials", Message: token}})
	}))
	defer remote.Close()
	c := New(remote.URL, failedStore{})
	_, err := c.request(context.Background(), "password", Form{}, token)
	if err == nil || err.Code != "network_error" || strings.Contains(err.Error(), token) {
		t.Fatal("不可向页面传递私密信息")
	}
}

func TestGatewayFailureDoesNotInvalidateSession(t *testing.T) {
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(401)
		w.Write([]byte("网关拒绝请求"))
	}))
	defer remote.Close()
	c := New(remote.URL, failedStore{})
	saved := session{Token: rand.Text(), Email: "sample@example.com"}
	c.current = saved
	c.active.Store(&saved)
	state := c.Status(t.Context())
	if !state.SignedIn || !state.Offline {
		t.Fatal("网关异常不能当成账号服务确认失效")
	}
}
