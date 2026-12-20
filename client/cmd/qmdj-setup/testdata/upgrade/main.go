//go:build setupfixture && windows

package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/update"
	"golang.org/x/sys/windows"
)

var id, expected string

const file = "qmdj-setup-0.2.0.exe"

// 仅替换网络传输，沿用客户端检查、校验、下载和启动安装包的逻辑。
type localRelease []byte

func (payload localRelease) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host != "qmdj-auth.lfen.ink" {
		return nil, fmt.Errorf("隔离测试不访问网络")
	}
	var body []byte
	switch r.URL.Path {
	case "/download/latest":
		body = []byte("{\"version\":\"0.2.0\"}")
	case "/download/v0.2.0/SHA256SUMS":
		body = []byte(fmt.Sprintf("%x  %s\n", sha256.Sum256(payload), file))
	case "/download/v0.2.0":
		body = payload
	default:
		return nil, fmt.Errorf("没有此测试文件")
	}
	return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Request: r,
		ContentLength: int64(len(body)), Body: io.NopCloser(bytes.NewReader(body))}, nil
}

func main() {
	if !exercise() {
		os.Exit(1)
	}
}

func exercise() bool {
	root := os.Getenv("QMDJ_TEST_UPDATE_ROOT")
	exe, err := os.Executable()
	var record struct{ Dir string }
	data, readErr := os.ReadFile(filepath.Join(root, "fixture-installed.json"))
	if err != nil || readErr != nil || len(id) != 32 || filepath.Base(root) != "setup-test-"+id ||
		json.Unmarshal(data, &record) != nil || !strings.EqualFold(exe, filepath.Join(record.Dir, "qmdj.exe")) {
		return false
	}
	name, _ := windows.UTF16PtrFromString("Local\\LFenX.QMDJ.Test-" + id)
	mutex, err := windows.CreateMutex(nil, false, name)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(mutex)
	if len(os.Args) == 2 && os.Args[1] == "--busy" {
		// 让安装程序遇到尚未退出的测试进程，绝不接触真实客户端。
		marker := filepath.Join(root, "running.fixture")
		if os.WriteFile(marker, nil, 0600) != nil {
			return false
		}
		for range 600 {
			if _, err = os.Stat(marker); os.IsNotExist(err) {
				return true
			}
			time.Sleep(100 * time.Millisecond)
		}
		return false
	}
	payload, err := os.ReadFile(filepath.Join(root, file))
	if err != nil || !strings.EqualFold(fmt.Sprintf("%x", sha256.Sum256(payload)), expected) {
		return false
	}
	http.DefaultTransport = localRelease(payload)
	exit := make(chan struct{})
	m := update.New("0.1.8", filepath.Join(root, "QMDJ-paipan", "updates"), func() { close(exit) })
	defer m.Close()
	m.Run()
	for range 1200 {
		switch m.Status().State {
		case "available":
			m.Action("download")
		case "ready":
			m.Action("apply")
		case "error":
			return false
		}
		select {
		case <-exit:
			return true
		case <-time.After(25 * time.Millisecond):
		}
	}
	return false
}
