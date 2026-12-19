package api

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
	"golang.org/x/sys/windows"
)

type localRelease struct {
	base      *url.URL
	transport http.RoundTripper
}

func (l localRelease) RoundTrip(r *http.Request) (*http.Response, error) {
	switch r.URL.Host {
	case "github.com":
		return nil, fmt.Errorf("测试环境无法直连 GitHub")
	case "qmdj-auth.lfen.ink":
		r = r.Clone(r.Context())
		r.URL.Scheme, r.URL.Host = l.base.Scheme, l.base.Host
	default:
		if r.URL.Hostname() != "127.0.0.1" {
			return nil, fmt.Errorf("测试只访问本机")
		}
	}
	return l.transport.RoundTrip(r)
}

func TestInstalledUpdate(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Dir(filepath.Dir(exe))
	id := strings.TrimPrefix(filepath.Base(root), "setup-test-")
	if !regexp.MustCompile("^[a-f0-9]{32}$").MatchString(id) || exe != filepath.Join(root, "自动更新", "qmdj.exe") {
		t.Skip("由隔离安装脚本运行")
	}
	name, _ := windows.UTF16PtrFromString("Local\\LFenX.QMDJ.Test-" + id)
	mutex, err := windows.CreateMutex(nil, false, name)
	if err != nil {
		t.Fatal("测试客户端已运行")
	}
	defer windows.CloseHandle(mutex)

	const file = "qmdj-setup-0.2.0.exe"
	payload, err := os.ReadFile(filepath.Join(root, file))
	if err != nil {
		t.Fatal("缺少测试更新包")
	}
	_, err = os.Stat(filepath.Join(root, "bad.fixture"))
	corrupt := err == nil
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/download/latest":
			fmt.Fprint(w, `{"version":"0.2.0"}`)
		case "/download/v0.2.0/SHA256SUMS":
			fmt.Fprintf(w, "%x  %s\n", sha256.Sum256(payload), file)
		case "/download/v0.2.0":
			if r.Method == http.MethodHead {
				w.Header().Set("Content-Length", fmt.Sprint(len(payload)))
				return
			}
			if corrupt {
				w.Write([]byte("bad"))
				return
			}
			w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer origin.Close()
	u, _ := url.Parse(origin.URL)
	// 只在测试二进制里替换传输层，发布版没有配置其他下载源的选项。
	previous := http.DefaultTransport
	http.DefaultTransport = localRelease{u, previous}
	defer func() { http.DefaultTransport = previous }()
	exit := make(chan struct{})
	m := update.New("0.1.9", filepath.Join(root, "QMDJ-paipan", "updates"), func() { close(exit) })
	defer m.Close()
	s, err := Start("0.1.9", account.New("", &memoryStore{}), http.NotFoundHandler(), m)
	if err != nil {
		t.Fatal("本机接口启动失败")
	}
	defer s.Close()
	m.Run()
	request := func(action string) update.Status {
		method, path := http.MethodGet, "/api/update"
		if action != "" {
			method, path = http.MethodPost, path+"/"+action
		}
		base := "http://" + s.host
		req, _ := http.NewRequest(method, base+path, strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+s.token)
		req.Header.Set("Origin", base)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal("本机请求失败")
		}
		defer res.Body.Close()
		var status update.Status
		if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&status) != nil {
			t.Fatal("更新接口异常")
		}
		return status
	}
	wait := func(want string) update.Status {
		for range 400 {
			status := request("")
			if status.State == want {
				return status
			}
			if status.State == "error" {
				t.Fatal(status.During, status.Message)
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatal("更新状态超时", want)
		return update.Status{}
	}
	if st := wait("available"); st.Version != "0.2.0" || st.Size != int64(len(payload)) {
		t.Fatal("未发现新版本")
	}
	request("download")
	if corrupt {
		st := wait("error")
		if st.During != "download" || !strings.Contains(st.Message, "校验失败") || request("apply").State != "error" {
			t.Fatal(st)
		}
		return
	}
	if st := wait("ready"); st.Done != int64(len(payload)) {
		t.Fatal(st)
	}
	if request("apply").State != "applying" {
		t.Fatal("未启动更新")
	}
	select {
	case <-exit:
	case <-time.After(8 * time.Second):
		t.Fatal("未退出", request(""))
	}
}
