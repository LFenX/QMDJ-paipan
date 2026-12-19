package update

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestMixedManifest(t *testing.T) {
	const v = "1.2.3"
	windows := hash("setup") + "  qmdj-setup-1.2.3.exe\n"
	android := hash("apk") + "  qmdj-android-1.2.3.apk\n"
	for _, data := range []string{windows + android, android + windows} {
		// 已发布的 Windows 客户端直接调用这个解析器，必须仍然只取自己的条目。
		if sum, err := readSum(data, "qmdj-setup-1.2.3.exe"); err != nil || sum != hash("setup") {
			t.Fatal("旧版 Windows 解析失败", err)
		}
		for _, p := range []packageSpec{windowsPackage, androidPackage} {
			s := newSource()
			s.pkg = p
			s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				if r.URL.String() != downloadURL(v)+"SHA256SUMS" {
					t.Error("清单来源错误")
				}
				return reply(r, data, 200), nil
			})
			want := hash("setup")
			if p == androidPackage {
				want = hash("apk")
			}
			if sum, err := s.checksum(t.Context(), v); err != nil || sum != want {
				t.Fatal("安装包校验值不匹配", err)
			}
		}
	}
	for _, bad := range []string{windows, windows + android + android, windows + "bad  qmdj-android-1.2.3.apk\n"} {
		if _, err := readSum(bad, androidPackage.name(v)); err == nil {
			t.Fatal("接受了无效的安卓校验值")
		}
	}
}

func TestAndroidUpdate(t *testing.T) {
	const version = "1.2.3"
	const filename = "qmdj-android-1.2.3.apk"
	for _, mode := range []string{"windows-only", "network", "corrupt", "signer", "changed", "cached", "install"} {
		t.Run(mode, func(t *testing.T) {
			dir := t.TempDir()
			cached := filepath.Join(dir, "qmdj-android-1.2.3-12.apk")
			old := filepath.Join(dir, "qmdj-android-1.0.0-33.apk")
			other := filepath.Join(dir, "qmdj-setup-1.0.0-42.exe")
			for _, path := range []string{cached, old, other} {
				if path == cached && mode != "cached" {
					continue
				}
				if err := os.WriteFile(path, []byte("apk"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			var starts, downloads, probes, validations atomic.Int32
			notes := make(chan string, 1)
			m := NewAndroid("1.0.0", dir, func(name string) error {
				validations.Add(1)
				if mode == "signer" {
					return errors.New("签名不匹配")
				}
				return nil
			}, func(name string) error {
				starts.Add(1)
				if !strings.HasSuffix(name, ".apk") || filepath.Dir(name) != dir {
					t.Error("安装路径错误")
				}
				return nil
			}, func(address string) { notes <- address })
			t.Cleanup(m.Close)
			m.source.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				switch r.URL.String() {
				case proxyRoot + "latest":
					return reply(r, `{"version":"1.2.3"}`, 200), nil
				case downloadURL(version) + "SHA256SUMS":
					return reply(r, hash("exe")+"  "+asset(version)+"\n"+hash("apk")+"  "+filename+"\n", 200), nil
				case downloadURL(version) + filename, proxyRoot + "android/v" + version:
					direct := r.URL.String() == downloadURL(version)+filename
					if r.Method == http.MethodHead {
						probes.Add(1)
						if direct && mode != "windows-only" && mode != "network" {
							t.Error("转发已返回大小时不应再探测")
						}
						if mode == "windows-only" {
							return reply(r, "", 404), nil
						}
						if mode == "network" {
							return reply(r, "", 503), nil
						}
						return reply(r, "apk", 200), nil
					}
					if direct && (mode != "corrupt" || downloads.Load() != 1) {
						t.Error("转发失败前不应直连下载")
					}
					if r.Method != http.MethodGet {
						t.Error("应使用 GET 下载 APK")
					}
					downloads.Add(1)
					if mode == "corrupt" {
						return reply(r, "bad", 200), nil
					}
					return reply(r, "apk", 200), nil
				default:
					t.Error("安卓不应访问 Windows 转发地址或其他来源")
					return reply(r, "", 404), nil
				}
			})
			m.source.pkg.prune(t.Context(), dir, "1.0.0")
			if _, err := os.Stat(old); !os.IsNotExist(err) {
				t.Fatal("未清理过期的 APK")
			}
			if _, err := os.Stat(other); err != nil {
				t.Fatal("误删了 Windows 缓存")
			}
			m.Action("check")
			m.pending.Wait()
			if mode == "windows-only" || mode == "network" {
				if probes.Load() != 2 {
					t.Fatal("转发失败时没有直连确认 APK")
				}
				want := "none"
				if mode == "network" {
					want = "error"
				}
				if state := m.Status(); state.State != want || state.Version != "" || downloads.Load() != 0 {
					t.Fatal(state)
				}
				return
			}
			if mode != "cached" {
				if state := m.Status(); state.State != "available" || state.Size != 3 {
					t.Fatal(state)
				}
				m.Action("download")
				m.pending.Wait()
			}
			if mode == "signer" {
				state := m.Status()
				if state.State != "error" || state.During != "download" || state.Message != "签名不匹配" || starts.Load() != 0 || len(androidPackage.candidates(dir, version)) > 0 {
					t.Fatal("签名错误没有在下载完成后被拒绝", state)
				}
				return
			}
			if mode == "corrupt" {
				if downloads.Load() != 2 || validations.Load() != 0 || m.Status().State != "error" || len(androidPackage.candidates(dir, version)) > 0 || starts.Load() != 0 {
					t.Fatal("接受了损坏的下载")
				}
				return
			}
			if m.Status().State != "ready" || validations.Load() != 1 {
				t.Fatal(m.Status())
			}
			if mode == "cached" && (downloads.Load() != 0 || m.ready.path != cached) {
				t.Fatal("未复用有效缓存")
			}
			if probes.Load() != 1 {
				t.Fatal("同一版本不应重复探测", probes.Load())
			}
			m.Action("notes")
			select {
			case u := <-notes:
				if u != page(version) {
					t.Fatal(u)
				}
			case <-time.After(time.Second):
				t.Fatal("未调用系统浏览器")
			}
			if mode == "changed" {
				if err := os.WriteFile(m.ready.path, []byte("bad"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			m.Action("apply")
			m.pending.Wait()
			if mode == "changed" {
				if starts.Load() != 0 || m.Status().State != "error" {
					t.Fatal("安装前没有复核内容")
				}
			} else if starts.Load() != 1 || m.Status().State != "ready" {
				t.Fatal("应允许用户取消系统安装后再次尝试")
			}
		})
	}
}
