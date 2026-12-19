package update

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func hash(body string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(body))) }

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func reply(req *http.Request, body string, status int) *http.Response {
	return &http.Response{StatusCode: status, Request: req, Header: http.Header{}, ContentLength: int64(len(body)), Body: io.NopCloser(strings.NewReader(body))}
}
func redirect(r *http.Request, loc string) *http.Response {
	resp := reply(r, "", 302)
	resp.Header.Set("Location", loc)
	return resp
}

func TestStrictVersions(t *testing.T) {
	for _, tc := range []struct {
		a, b  string
		newer bool
	}{
		{"0.10.0", "0.9.9", true}, {"1.2.11", "1.2.9", true}, {"1.0.0", "0.99.0", true}, {"1.0.0", "1.0.0", false}, {"0.10.0", "1.0.0", false},
		{"0.01.0", "0.0.0", false}, {"1.0.0-rc.1", "0.1.0", false}, {"1.2", "0.0.0", false}, {"2.0.0", "dev", false},
	} {
		if newer(tc.a, tc.b) != tc.newer {
			t.Error(tc)
		}
	}
}

func TestPublicRelease(t *testing.T) {
	for _, tc := range []struct {
		location, want string
		fail           bool
	}{
		{page("0.3.0"), "0.3.0", false}, {page("0.3.0-rc.2"), "", false}, {page("0.03.0"), "", false},
		{page("0.3.0?bad"), "", false}, {releases, "", false}, {releases + "/tag/1.2.3", "", true},
		{"https://example.com/tag/v1.2.3", "", true}, {releases + "/tag/untagged-draft", "", true},
	} {
		s := newSource()
		s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() != releases+"/latest" {
				t.Fatal("followed redirect")
			}
			return redirect(r, tc.location), nil
		})
		v, err := s.githubLatest(t.Context())
		if v != tc.want || (err != nil) != tc.fail {
			t.Errorf("%+v => %s, %v", tc, v, err)
		}
	}
}

func TestInstallerSize(t *testing.T) {
	for _, tc := range []struct {
		status       int
		length, want int64
	}{{200, 1024, 1024}, {200, -1, 0}, {200, maxInstaller + 1, 0}, {405, 100, 0}, {0, 0, 0}} {
		s := newSource()
		s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Method == "HEAD" && r.URL.String() == proxyRoot+"v0.2.0" {
				return reply(r, "", http.StatusNotFound), nil
			}
			if r.Method != "HEAD" || r.URL.String() != downloadURL("0.2.0")+asset("0.2.0") {
				t.Fatal(r.Method, r.URL)
			}
			if tc.status == 0 {
				return nil, errors.New("offline")
			}
			resp := reply(r, "", tc.status)
			resp.ContentLength = tc.length
			return resp, nil
		})
		if got := s.size(t.Context(), "0.2.0"); got != tc.want {
			t.Errorf("HEAD %d, length %d: got %d", tc.status, tc.length, got)
		}
	}
}

func TestChecksum(t *testing.T) {
	name := asset("0.2.0")
	sum := hash("binary")
	for _, bad := range []string{"", sum + "  other.exe", sum + "x  " + name, strings.Repeat("z", 64) + "  " + name, sum + "  " + name + "\n" + sum + "  " + name, sum + "  ../" + name} {
		if _, err := readSum(bad, name); !errors.Is(err, errSums) {
			t.Error("accepted malformed checksum")
		}
	}
	if v, err := readSum(sum+"  another.exe\n"+strings.ToUpper(sum)+" *"+name+"\r\n", name); err != nil || v != sum {
		t.Fatal(v, err)
	}
	s := newSource()
	s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != downloadURL("0.2.0")+"SHA256SUMS" {
			t.Fatal("untrusted host")
		}
		return redirect(r, "https://example.com/sha"), nil
	})
	if _, err := s.checksum(t.Context(), "0.2.0"); !errors.Is(err, errSums) {
		t.Fatal(err)
	}
}

func TestTransfer(t *testing.T) {
	t.Run("windows", func(t *testing.T) {
		testTransfer(t, windowsPackage, "https://qmdj-auth.lfen.ink/download/v1.2.3", "qmdj-setup-1.2.3.exe")
	})
	t.Run("android", func(t *testing.T) {
		testTransfer(t, androidPackage, "https://qmdj-auth.lfen.ink/download/android/v1.2.3", "qmdj-android-1.2.3.apk")
	})
}

func testTransfer(t *testing.T, pkg packageSpec, relay, filename string) {
	urls := []string{relay, downloadURL("1.2.3") + filename}
	for _, tc := range []struct {
		mode  string
		want  error
		calls int
	}{
		{"missing", errMissing, 2}, {"short", errDownload, 2}, {"bad", errHash, 2},
		{"corrupt-proxy", nil, 2}, {"fallback", nil, 2}, {"ok", nil, 1},
		{"old-worker", nil, 2}, {"interrupted", nil, 2},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			dir := t.TempDir()
			s := newSource()
			s.pkg = pkg
			var calls int
			s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodGet || calls > len(urls) || r.URL.String() != urls[calls-1] {
					t.Fatal("wrong order")
				}
				resp := reply(r, "file", 200)
				if calls == 2 {
					if files, _ := os.ReadDir(dir); len(files) != 0 {
						t.Fatal("retained bad copy before direct download")
					}
				}
				switch tc.mode {
				case "old-worker":
					if calls == 1 {
						resp.StatusCode = http.StatusNotFound
					}
				case "interrupted":
					if calls == 1 {
						resp.Body = io.NopCloser(io.MultiReader(strings.NewReader("fi"), iotest.ErrReader(io.ErrUnexpectedEOF)))
					}
				case "corrupt-proxy":
					if calls == 1 {
						return reply(r, "corrupt", 200), nil
					}
				case "fallback":
					if calls == 1 {
						resp.StatusCode = 502
					}
				case "missing":
					resp.StatusCode = 404
				case "bad":
					return reply(r, "corrupt", 200), nil
				case "short":
					resp.ContentLength++
				case "ok":
					resp.ContentLength = -1
				}
				return resp, nil
			})
			var done, total int64
			path, err := s.download(t.Context(), dir, "1.2.3", hash("file"), func(n, size int64) { done, total = n, size })
			if !errors.Is(err, tc.want) || calls != tc.calls {
				t.Fatal(err, calls)
			}
			if err == nil {
				if done != 4 || (tc.mode == "ok" && total != 0) {
					t.Fatal(done, total)
				}
				if data, err := os.ReadFile(path); err != nil || string(data) != "file" {
					t.Fatal("only verified bytes may survive", err)
				}
				pkg.prune(t.Context(), dir, "1.2.3")
			}
			if files, _ := os.ReadDir(dir); len(files) != 0 {
				t.Fatal("leftover", files)
			}
		})
	}
}

func TestStalledAndCancelledTransfer(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("some"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer server.Close()
	s := newSource()
	s.stall = 150 * time.Millisecond
	for _, cancelled := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		dir := t.TempDir()
		_, err := s.transfer(ctx, server.URL, dir, "0.2.0", "", func(n, _ int64) {
			if n > 0 && cancelled {
				cancel()
			}
		})
		cancel()
		if (cancelled && !errors.Is(err, context.Canceled)) || (!cancelled && !errors.Is(err, errStalled)) {
			t.Fatal(err)
		}
		if files, _ := os.ReadDir(dir); len(files) != 0 {
			t.Fatal(files)
		}
	}
}

func TestReverifyAndPrune(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "qmdj-setup-0.2.0-123.exe")
	keep := filepath.Join(dir, "other.exe")
	for _, path := range []string{keep, file} {
		if err := os.WriteFile(path, []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	start := func() error { calls++; return nil }
	if err := verified(file, hash("test"), start); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := verified(file, hash("test"), start); !errors.Is(err, errHash) || calls != 1 {
		t.Fatal(err, calls)
	}
	prune(t.Context(), dir, "0.2.0")
	if _, err := os.Stat(keep); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}
