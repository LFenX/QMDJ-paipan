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
const proxyRoot = "https://qmdj-auth.lfen.ink/download/"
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

type packageSpec struct {
	prefix, suffix, relay string
	cache                 *regexp.Regexp
}

func spec(prefix, suffix, relay string) packageSpec {
	pattern := "^" + regexp.QuoteMeta(prefix) + "(" + versionPattern + ")-[0-9]+(" + regexp.QuoteMeta(suffix) + "|[.]part)$"
	return packageSpec{prefix: prefix, suffix: suffix, relay: relay, cache: regexp.MustCompile(pattern)}
}

var windowsPackage = spec("qmdj-setup-", ".exe", proxyRoot+"v")
var androidPackage = spec("qmdj-android-", ".apk", proxyRoot+"android/v")

func (p packageSpec) name(version string) string { return p.prefix + version + p.suffix }
func asset(version string) string                { return windowsPackage.name(version) }
func page(version string) string                 { return releases + "/tag/v" + version }
func downloadURL(version string) string          { return releases + "/download/v" + version + "/" }

type source struct {
	pkg    packageSpec
	client http.Client
	stall  time.Duration
}

func newSource() source {
	return source{pkg: windowsPackage, client: http.Client{Transport: updateTransport(), CheckRedirect: assetRedirect}, stall: time.Minute}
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
	// Windows 只用大小作提示，网络不通时仍可下载。
	n, _ := s.probe(ctx, version)
	return n
}

func (s source) probe(ctx context.Context, version string) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	resp, err := request(ctx, &s.client, http.MethodHead, downloadURL(version)+s.pkg.name(version))
	if err != nil {
		return 0, errCheck
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusNotFound:
		return 0, errMissing
	case http.StatusOK:
		if resp.ContentLength > maxInstaller {
			return 0, nil
		}
		return max(0, resp.ContentLength), nil
	default:
		return 0, errCheck
	}
}

func (s source) lookup(ctx context.Context, current string) (string, int64, error) {
	v, err := s.latest(ctx)
	if err != nil || s.pkg != androidPackage || !newer(v, current) {
		return v, 0, err
	}
	// 版本可能只发布了 Windows 包，一次 HEAD 同时确认 APK 是否存在和大小。
	size, err := s.probe(ctx, v)
	if errors.Is(err, errMissing) {
		return "", 0, nil
	}
	return v, size, err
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
	return readSum(string(data), s.pkg.name(version))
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
