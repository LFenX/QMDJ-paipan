package update

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestUpdateWithoutOneSource(t *testing.T) {
	const v = "1.2.3"
	for _, platform := range []string{"windows", "android"} {
		for _, mode := range []string{"relay-only", "github-only", "old-worker", "both-offline", "bad-manifest"} {
			t.Run(platform+"/"+mode, func(t *testing.T) {
				var installs, directSum, relaySum, relayFiles, directFiles int
				install := func(string) error { installs++; return nil }
				dir := t.TempDir()
				var m *Manager
				if platform == "android" {
					m = NewAndroid("1.0.0", dir, func(string) error { return nil }, install, nil)
				} else {
					m = New("1.0.0", dir, nil)
					m.start = install
				}
				t.Cleanup(m.Close)
				pkg := m.source.pkg
				checksum := hash("file") + "  " + pkg.name(v)
				m.source.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
					url := r.URL.String()
					relay := strings.HasPrefix(url, proxyRoot)
					if url == downloadURL(v)+"SHA256SUMS" {
						directSum++
					}
					if url == proxyRoot+"v"+v+"/SHA256SUMS" {
						relaySum++
						if directSum != 1 || mode != "relay-only" {
							t.Error("不应使用转发的校验清单")
						}
					}
					if mode == "both-offline" || relay && mode == "github-only" || !relay && mode == "relay-only" {
						return nil, errors.New("网络不可达")
					}
					if relay && mode == "old-worker" && (url != windowsPackage.relay+v || r.Method != http.MethodGet) {
						return reply(r, "", 404), nil
					}
					switch url {
					case proxyRoot + "latest":
						return reply(r, `{"version":"1.2.3"}`, 200), nil
					case releases + "/latest":
						return redirect(r, page(v)), nil
					case pkg.relay + v, downloadURL(v) + pkg.name(v):
						if r.Method == http.MethodGet {
							if relay {
								relayFiles++
							} else {
								directFiles++
							}
						}
						return reply(r, "file", 200), nil
					case downloadURL(v) + "SHA256SUMS", proxyRoot + "v" + v + "/SHA256SUMS":
						if !relay && mode == "bad-manifest" {
							return reply(r, "bad", 200), nil
						}
						return reply(r, checksum, 200), nil
					default:
						t.Error("访问了意外的更新地址")
						return reply(r, "", 404), nil
					}
				})
				m.Action("check")
				m.pending.Wait()
				st := m.Status()
				if mode == "both-offline" {
					if st.State != "error" || st.Message != errCheck.Error() || st.CheckedAt != 0 {
						t.Fatal("检查失败不能显示为已是最新", st)
					}
					return
				}
				if st.State != "available" || st.Size != 4 || st.Version != v {
					t.Fatal(st)
				}
				m.Action("download")
				m.pending.Wait()
				if mode == "bad-manifest" {
					st = m.Status()
					if st.State != "error" || st.Message != errSums.Error() || relaySum+relayFiles+directFiles != 0 {
						t.Fatal("清单错误时必须停止下载", st)
					}
					return
				}
				if m.Status().State != "ready" || directSum != 1 || (relaySum == 1) != (mode == "relay-only") {
					t.Fatal("清单来源或核对结果错误", m.Status())
				}
				wantDirect := mode == "github-only" || mode == "old-worker" && platform == "android"
				if directFiles+relayFiles != 1 || (directFiles == 1) != wantDirect {
					t.Fatal("安装包来源错误")
				}
				m.Action("apply")
				m.pending.Wait()
				if installs != 1 {
					t.Fatal("未完成安装")
				}
			})
		}
	}
}

func TestMissingAPKConfirmation(t *testing.T) {
	for _, tc := range []struct {
		marked  bool
		direct  int
		version string
		want    error
	}{
		{true, 200, "1.2.3", nil}, {true, 0, "", nil}, {true, 503, "", nil},
		{false, 404, "", nil}, {false, 0, "1.2.3", errCheck}, {false, 200, "1.2.3", nil},
	} {
		s := newSource()
		s.pkg = androidPackage
		var heads int
		s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() == proxyRoot+"latest" {
				return reply(r, `{"version":"1.2.3"}`, 200), nil
			}
			heads++
			if r.Method != http.MethodHead {
				t.Fatal("仅应探测安装包")
			}
			if r.URL.String() == androidPackage.relay+"1.2.3" {
				res := reply(r, "", 404)
				if tc.marked {
					res.Header.Set("X-QMDJ-Asset", "missing")
				}
				return res, nil
			}
			if tc.direct == 0 {
				return nil, context.DeadlineExceeded
			}
			return reply(r, "file", tc.direct), nil
		})
		v, size, err := s.lookup(t.Context(), "1.0.0")
		if !errors.Is(err, tc.want) || v != tc.version || heads != 2 || tc.direct == 200 && size != 4 {
			t.Fatalf("安卓缺包确认异常 %+v 版本 %q，大小 %d，错误 %v", tc, v, size, err)
		}
	}
}

func TestManifestFallback(t *testing.T) {
	const v = "1.2.3"
	valid := hash("file") + "  " + asset(v)
	for _, tc := range []struct {
		status   int
		body     string
		fallback bool
	}{
		{0, "", true}, {408, "", true}, {429, "", true}, {503, "", true},
		{403, "", false}, {404, "", false}, {600, "", false}, {200, "", false}, {200, "wrong  " + asset(v), false},
		{200, hash("other") + "  other.exe", false}, {200, valid + "\n" + valid, false},
		{200, valid + strings.Repeat(" ", 64<<10), false},
	} {
		s := newSource()
		attempts := 0
		s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			attempts++
			if end, ok := r.Context().Deadline(); !ok || time.Until(end) > 5*time.Second {
				t.Fatal("校验清单请求超时过长")
			}
			if attempts == 1 {
				if r.URL.String() != downloadURL(v)+"SHA256SUMS" {
					t.Fatal("必须先向 GitHub 取清单")
				}
				if tc.status == 0 {
					return nil, context.DeadlineExceeded
				}
				return reply(r, tc.body, tc.status), nil
			}
			if r.URL.String() != proxyRoot+"v"+v+"/SHA256SUMS" {
				t.Fatal("清单回退地址错误")
			}
			return reply(r, valid, 200), nil
		})
		result, err := s.checksum(t.Context(), v)
		if tc.fallback {
			if err != nil || result != hash("file") || attempts != 2 {
				t.Fatal("临时故障后未回退", tc.status)
			}
		} else if !errors.Is(err, errSums) || attempts != 1 {
			t.Fatal("不能绕过 GitHub 的明确错误", tc.status)
		}
	}
}

func TestRelayLatestAndDeadlines(t *testing.T) {
	if 2*(versionTimeout+probeTimeout+manifestTimeout) > 25*time.Second {
		t.Fatal("检查两条线路可能超过 25 秒")
	}
	for _, body := range []string{`{"version":""}`, `{}`, `{"version":null}`, `{"version":"01.2.3"}`, `{"version":"1.2.3-beta"}`, "<html>", strings.Repeat(" ", 1025)} {
		s := newSource()
		attempts := 0
		s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			attempts++
			if end, ok := r.Context().Deadline(); !ok || time.Until(end) > versionTimeout {
				t.Fatal("查询版本没有短超时")
			}
			if attempts == 1 && r.URL.String() == proxyRoot+"latest" {
				return reply(r, body, 200), nil
			}
			if attempts != 2 || r.URL.String() != releases+"/latest" {
				t.Fatal("版本查询顺序错误")
			}
			return redirect(r, page("1.2.3")), nil
		})
		got, err := s.latest(t.Context())
		if body == `{"version":""}` {
			if got != "" || attempts != 1 || err != nil {
				t.Fatal("明确的空结果应生效")
			}
		} else if got != "1.2.3" || attempts != 2 || err != nil {
			t.Fatal("无效的转发响应需要直连")
		}
	}
}
