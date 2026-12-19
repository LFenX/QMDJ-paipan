package update

import (
	"errors"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func loaded(t *testing.T, ready bool) *Manager {
	t.Helper()
	m, _ := fixture(t, func(r *http.Request, v string) *http.Response { return reply(r, v, 200) })
	m.Action("check")
	m.pending.Wait()
	if m.Status().State != "available" {
		t.Fatal(m.Status())
	}
	if ready {
		m.Action("download")
		m.pending.Wait()
		if m.Status().State != "ready" {
			t.Fatal(m.Status())
		}
	}
	return m
}

func refocus(m *Manager) {
	m.mu.Lock()
	m.checked = time.Now().Add(-11 * time.Minute)
	m.mu.Unlock()
	m.Focus()
}

func TestRefreshPreservesKnownResults(t *testing.T) {
	for _, mode := range []string{"available", "ready", "download", "apply"} {
		t.Run(mode, func(t *testing.T) {
			m := loaded(t, mode == "ready")
			if mode == "download" || mode == "apply" {
				m.fail(mode, errDownload)
			}
			before, path := m.Status(), m.ready.path
			var remote string
			m.source.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				if remote == "offline" {
					return nil, errors.New("offline")
				}
				if remote == "" {
					return reply(r, "", 404), nil
				}
				if strings.HasSuffix(r.URL.Path, "/SHA256SUMS") {
					return reply(r, hash(remote)+"  "+asset(remote), 200), nil
				}
				if !strings.HasSuffix(r.URL.Path, "/latest") {
					return reply(r, remote, 200), nil
				}
				return redirect(r, page(remote)), nil
			})
			for _, v := range []string{"offline", "", "0.1.0", "0.2.0"} {
				remote = v
				refocus(m)
				m.pending.Wait()
				if v != "offline" {
					before.CheckedAt = m.Status().CheckedAt
				}
				if m.Status() != before {
					t.Fatal(v, m.Status())
				}
				if st := m.Action("check"); st.State != "checking" {
					t.Fatal(st)
				}
				m.pending.Wait()
				if v != "offline" {
					before.CheckedAt = m.Status().CheckedAt
				}
				if m.Status() != before || path != m.ready.path {
					t.Fatal("lost previous result", m.Status())
				}
				if path != "" {
					if data, err := os.ReadFile(path); err != nil || string(data) != "0.2.0" {
						t.Fatal("removed installer", err)
					}
				}
			}
			remote = "0.3.0"
			refocus(m)
			m.pending.Wait()
			want := "available"
			if mode == "ready" {
				want = "ready"
			}
			if st := m.Status(); st.State != want || st.Version != remote || st.During != "" {
				t.Fatal(st)
			}
			if path != "" {
				if _, err := os.Stat(path); !os.IsNotExist(err) {
					t.Fatal("stale installer")
				}
			}
		})
	}
}

func TestClickWhileFocusCheckPending(t *testing.T) {
	for _, action := range []string{"download", "apply"} {
		t.Run(action, func(t *testing.T) {
			m := loaded(t, action == "apply")
			before := m.Status()
			transport := m.source.client.Transport
			started := make(chan struct{})
			var once, launched atomic.Bool
			m.source.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
				if req.URL.String() == releases+"/latest" && once.CompareAndSwap(false, true) {
					close(started)
					<-req.Context().Done()
					return redirect(req, page("0.4.0")), nil
				}
				return transport.RoundTrip(req)
			})
			m.start = func(string) error { launched.Store(true); return nil }
			refocus(m)
			select {
			case <-started:
			case <-time.After(2 * time.Second):
				t.Fatal("no focus refresh")
			}
			if m.Status() != before {
				t.Fatal("card changed during refresh")
			}
			expected := "downloading"
			if action == "apply" {
				expected = "applying"
			}
			if st := m.Action(action); st.State != expected {
				t.Fatal("click ignored", st)
			}
			m.pending.Wait()
			result := m.Status()
			if result.Version != before.Version || (action == "download" && result.State != "ready") ||
				(action == "apply" && (result.State != "applying" || !launched.Load())) {
				t.Fatal("stale refresh won", result)
			}
		})
	}
}

func TestOfflineDownloadCompletionAndApply(t *testing.T) {
	for _, corrupt := range []bool{false, true} {
		t.Run(map[bool]string{false: "intact", true: "tampered"}[corrupt], func(t *testing.T) {
			m := loaded(t, false)
			transport := m.source.client.Transport
			var queries, sums, starts atomic.Int32
			m.source.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(req.URL.Path, "/latest"):
					if d, ok := req.Context().Deadline(); !ok || time.Until(d) > 5*time.Second {
						t.Error("optional lookup exceeds five seconds")
					}
					queries.Add(1)
					return nil, errors.New("offline")
				case strings.HasSuffix(req.URL.Path, "/SHA256SUMS"):
					if sums.Add(1) > 1 {
						return nil, errors.New("offline")
					}
				}
				return transport.RoundTrip(req)
			})
			m.start = func(string) error { starts.Add(1); return nil }
			m.Action("download")
			m.pending.Wait()
			if st := m.Status(); st.State != "ready" || queries.Load() != 2 {
				t.Fatal(st, queries.Load())
			}
			path := m.ready.path
			if corrupt {
				if err := os.WriteFile(path, []byte("changed"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			m.Action("apply")
			m.pending.Wait()
			if sums.Load() != 1 || queries.Load() != 3 {
				t.Fatal(sums.Load(), queries.Load())
			}
			if corrupt {
				if starts.Load() != 0 || m.Status().During != "apply" || m.Status().Message != errHash.Error() {
					t.Fatal(m.Status())
				}
				if _, err := os.Stat(path); !os.IsNotExist(err) {
					t.Fatal("tampered file remains")
				}
			} else if starts.Load() != 1 || m.Status().State != "applying" {
				t.Fatal(m.Status())
			}
		})
	}
}
