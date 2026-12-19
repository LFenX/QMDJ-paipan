// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

const releases = "https://github.com/LFenX/QMDJ-paipan/releases"
const proxy = "https://qmdj-auth.lfen.ink/download/v"
const versionPattern = `(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)`

var stable = regexp.MustCompile("^" + versionPattern + "$")

func newer(a, b string) bool {
	if !stable.MatchString(a) || !stable.MatchString(b) {
		return false
	}
	// 不把长版本号转换为机器整数，以免溢出后次序反转。
	return slices.CompareFunc(strings.Split(a, "."), strings.Split(b, "."), func(x, y string) int {
		if len(x) != len(y) {
			return len(x) - len(y)
		}
		return strings.Compare(x, y)
	}) > 0
}

func asset(version string) string       { return "qmdj-setup-" + version + ".exe" }
func page(version string) string        { return releases + "/tag/v" + version }
func downloadURL(version string) string { return releases + "/download/v" + version + "/" }

type source struct {
	client http.Client
	stall  time.Duration
}

func newSource() source {
	return source{client: http.Client{Transport: updateTransport(), CheckRedirect: assetRedirect}, stall: time.Minute}
}

func assetRedirect(r *http.Request, via []*http.Request) error {
	if len(via) < 4 && r.URL.Scheme == "https" && r.URL.User == nil {
		switch r.URL.Host {
		case "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com":
			return nil
		}
	}
	return http.ErrUseLastResponse
}

func get(ctx context.Context, client *http.Client, url string) (*http.Response, error) {
	return request(ctx, client, http.MethodGet, url)
}

func request(ctx context.Context, client *http.Client, method, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "QMDJ-paipan-updater")
	req.Header.Set("Accept-Encoding", "identity")
	return client.Do(req)
}

func (s source) size(ctx context.Context, version string) int64 {
	// 大小只用于提示，缺少 Content-Length 或网络不通时仍可下载。
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	resp, err := request(ctx, &s.client, http.MethodHead, downloadURL(version)+asset(version))
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxInstaller {
		return 0
	}
	return max(0, resp.ContentLength)
}

var errCheck = errors.New("暂时无法检查更新，请检查网络后重试。")
var errSums = errors.New("无法获取安装包的校验值，请稍后重试。")

func (s source) latest(ctx context.Context) (string, error) {
	// GitHub 的 latest 只指向正式版。只读本站这个仓库的跳转目标，不打开目标网页。
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	client := s.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := get(ctx, &client, releases+"/latest")
	if err != nil {
		return "", errCheck
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return "", nil
	}
	if resp.StatusCode < 300 || resp.StatusCode >= 400 {
		return "", errCheck
	}
	loc, err := resp.Location()
	if err != nil {
		return "", errCheck
	}
	if loc.String() == releases {
		return "", nil
	}
	version, ok := strings.CutPrefix(loc.String(), releases+"/tag/v")
	if !ok {
		return "", errCheck
	}
	if len(version) > 64 || !stable.MatchString(version) {
		return "", nil
	}
	return version, nil
}

func (s source) preferNewer(ctx context.Context, known string) string {
	// 这次查询只用于跳过中间版本，网络不稳定时仍可继续使用已知版本。
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if v, err := s.latest(ctx); err == nil && newer(v, known) {
		return v
	}
	return known
}

func (s source) checksum(ctx context.Context, version string) (string, error) {
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	// 转发服务只传安装包，校验清单始终独立取自 GitHub。
	resp, err := get(ctx, &s.client, downloadURL(version)+"SHA256SUMS")
	if err != nil {
		return "", errSums
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", errSums
	}
	const limit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) > limit {
		return "", errSums
	}
	return readSum(string(data), asset(version))
}

func readSum(data, name string) (string, error) {
	var found string
	for line := range strings.SplitSeq(data, "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 || strings.TrimPrefix(fields[1], "*") != name {
			continue
		}
		if found != "" || len(fields[0]) != 64 {
			return "", errSums
		}
		if _, err := hex.DecodeString(fields[0]); err != nil {
			return "", errSums
		}
		found = strings.ToLower(fields[0])
	}
	if found == "" {
		return "", errSums
	}
	return found, nil
}
