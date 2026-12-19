package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func waitForRequest(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(3 * time.Second):
		t.Fatal("没有等到后台核对")
	}
}

func TestColdStartWhileWorkerStalls(t *testing.T) {
	stalled, release := context.WithCancel(t.Context())
	defer release()
	me, renew := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	open := profileWorker(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(me)
		}
		select {
		case <-stalled.Done():
			reject(w, 401, "unauthorized", "登录已失效")
		case <-r.Context().Done():
		}
	}, func(w http.ResponseWriter, r *http.Request) {
		close(renew)
		<-r.Context().Done()
	})
	first := open()
	login(t, first, true)
	if expect(t, send(first, "license", nil), 200, "")["state"] != "active" {
		t.Fatal("没有保存有效许可")
	}
	// 冷启动时上次核对已经过去 31 分钟，两项核对都必须真的连到不响应的服务。
	restarted := open()
	s, err := Start(restarted.version, restarted.accounts, restarted.assets, restarted.updates, WithLicense(restarted.license))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	stop := s.license.Run(nil, s.syncSession)
	defer stop()
	waitForRequest(t, renew)
	client := &http.Client{Timeout: 2 * time.Second}
	request := func(path, body string, want int) map[string]any {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "POST"
		}
		base := "http://" + s.host
		req, _ := http.NewRequest(method, base+"/api/"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+s.token)
		req.Header.Set("Origin", base)
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(path, "未能及时响应")
		}
		defer res.Body.Close()
		var data map[string]any
		if res.StatusCode != want || json.NewDecoder(res.Body).Decode(&data) != nil {
			t.Fatal(path, res.StatusCode)
		}
		return data
	}
	start := time.Now()
	profile := request("account", "", 200)
	lic := request("license", "", 200)
	elapsed := time.Since(start)
	t.Logf("账户与有效许可共耗时 %v", elapsed)
	if profile["signed_in"] != true || lic["state"] != "active" || elapsed >= 200*time.Millisecond {
		t.Fatal("冷启动读取未满足 200 毫秒要求")
	}
	waitForRequest(t, me)
	for range 4 {
		if request("account", "", 200)["email"] != email {
			t.Fatal("核对期间应能读取本地状态")
		}
	}
	const chart = `{"year":2026,"month":12,"day":20}`
	request("paipan/solar", chart, 200)
	release()
	waitForProfile(t, s)
	if calls.Load() != 1 || s.accounts.SignedIn() || open().accounts.SignedIn() {
		t.Fatal("后台核对应复用请求，撤销后应清理本机登录")
	}
	if request("paipan/solar", chart, 403)["error"].(map[string]any)["code"] != "sign_in_required" {
		t.Fatal("撤销后必须重新登录")
	}
}

func TestProfileCannotSignOutNewSession(t *testing.T) {
	pending, release := make(chan struct{}), make(chan struct{})
	open := profileWorker(t, func(w http.ResponseWriter, r *http.Request) {
		close(pending)
		select {
		case <-release:
			reject(w, 401, "unauthorized", "登录已失效")
		case <-r.Context().Done():
		}
	}, nil)
	s := open()
	login(t, s, true)
	expect(t, send(s, "account", nil), 200, "")
	waitForRequest(t, pending)
	login(t, s, true)
	close(release)
	waitForProfile(t, s)
	if !s.accounts.SignedIn() || !open().accounts.SignedIn() {
		t.Fatal("之前会话的核对不能清除新登录")
	}
}

func TestShutdownCancelsProfileCheck(t *testing.T) {
	entered, stopped := make(chan struct{}), make(chan struct{})
	open := profileWorker(t, func(_ http.ResponseWriter, r *http.Request) {
		close(entered)
		<-r.Context().Done()
		close(stopped)
	}, nil)
	initial := open()
	login(t, initial, true)
	s, err := Start(initial.version, initial.accounts, initial.assets, initial.updates)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	expect(t, send(s, "account", nil), 200, "")
	waitForRequest(t, entered)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	waitForRequest(t, stopped)
	if s.accounts.Local().Offline {
		t.Fatal("关闭客户端取消的请求不应标为网络故障")
	}
}
