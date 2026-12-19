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

func TestRestartReusesOnlyVerifiedInstaller(t *testing.T) {
	for _, mode := range []string{"match", "changed", "offline"} {
		t.Run(mode, func(t *testing.T) {
			old := loaded(t, true)
			old.Close()
			if mode == "changed" {
				if err := os.WriteFile(old.ready.path, []byte("other"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			m, _ := fixture(t, func(r *http.Request, v string) *http.Response {
				t.Error("unexpected download")
				return reply(r, v, 200)
			})
			m.dir = old.dir
			for _, name := range []string{"qmdj-setup-0.1.0-17.exe", "qmdj-setup-0.0.9-18.exe", "qmdj-setup-0.2.0-19.part", "qmdj-setup-1.1.0-20.exe", "unrelated.part"} {
				if err := os.WriteFile(filepath.Join(m.dir, name), []byte("test"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			original := m.source.client.Transport
			var checks atomic.Int32
			m.source.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				if strings.HasSuffix(r.URL.Path, "SHA256SUMS") {
					want := downloadURL("0.2.0") + "SHA256SUMS"
					if checks.Load() == 1 && mode == "offline" {
						want = proxyRoot + "v0.2.0/SHA256SUMS"
					}
					if r.URL.String() != want {
						t.Error("untrusted checksum URL")
					}
					checks.Add(1)
					if mode == "offline" {
						return nil, errors.New("offline")
					}
				}
				return original.RoundTrip(r)
			})
			m.Run()
			want := "available"
			if mode == "match" {
				want = "ready"
			}
			st := waitFor(t, m, want)
			wantChecks := int32(1)
			if mode == "offline" {
				wantChecks = 2
			}
			if checks.Load() != wantChecks || st.Version != "0.2.0" || st.Size != 5 || (mode == "match" && st.Done != 5) {
				t.Fatal(st, checks.Load())
			}
			for _, name := range []string{"qmdj-setup-0.1.0-17.exe", "qmdj-setup-0.0.9-18.exe", "qmdj-setup-0.2.0-19.part"} {
				if _, err := os.Stat(filepath.Join(m.dir, name)); !os.IsNotExist(err) {
					t.Fatal(name, err)
				}
			}
			for _, name := range []string{"qmdj-setup-1.1.0-20.exe", "unrelated.part"} {
				if _, err := os.Stat(filepath.Join(m.dir, name)); err != nil {
					t.Fatal(name, err)
				}
			}
		})
	}
}

func TestCheckedAtAndAdvertisedSize(t *testing.T) {
	m, _ := fixture(t, nil)
	if m.Status().CheckedAt != 0 {
		t.Fatal(m.Status())
	}
	since := time.Now().UnixMilli()
	m.Action("check")
	m.pending.Wait()
	st := m.Status()
	if st.State != "available" || st.Size != 5 || st.Done != 0 || st.CheckedAt < since || st.CheckedAt > time.Now().UnixMilli() {
		t.Fatal(st)
	}
	m.source.client.Transport = roundTrip(func(*http.Request) (*http.Response, error) { return nil, errors.New("offline") })
	m.Action("check")
	m.pending.Wait()
	if m.Status() != st {
		t.Fatal("failed check replaced known offer or timestamp", m.Status())
	}
}

func TestFailedReplacementCanStillInstall(t *testing.T) {
	m, tag := fixture(t, func(r *http.Request, v string) *http.Response {
		if v == "0.3.0" {
			return reply(r, "corrupt", 200)
		}
		return reply(r, v, 200)
	})
	m.Action("check")
	m.pending.Wait()
	m.Action("download")
	m.pending.Wait()
	old := m.ready.path
	tag.Store(3)
	refocus(m)
	m.pending.Wait()
	if st := m.Status(); st.State != "ready" || st.Version != "0.2.0" || m.ready.path != old || m.failedVersion != "0.3.0" {
		t.Fatal(st)
	}
	var started string
	m.start = func(path string) error { started = path; return nil }
	m.Action("apply")
	m.pending.Wait()
	if started != old || m.Status().State != "applying" {
		t.Fatal("verified fallback not used", m.Status())
	}
}

func TestCancelReplacementBeforeRestart(t *testing.T) {
	started := make(chan struct{})
	m, tag := fixture(t, func(r *http.Request, v string) *http.Response {
		if v == "0.3.0" {
			close(started)
			<-r.Context().Done()
		}
		return reply(r, v, 200)
	})
	m.Action("check")
	m.pending.Wait()
	m.Action("download")
	m.pending.Wait()
	before := m.ready
	tag.Store(3)
	m.Action("apply")
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("no replacement download")
	}
	if st := m.Status(); st.State != "downloading" || st.Version != "0.3.0" {
		t.Fatal(st)
	}
	if _, err := os.Stat(before.path); err != nil {
		t.Fatal(err)
	}
	m.Action("cancel")
	m.pending.Wait()
	if st := m.Status(); st.State != "ready" || st.Version != "0.2.0" || m.ready != before || m.applyAfter {
		t.Fatal(st)
	}
	tag.Store(4)
	refocus(m)
	m.pending.Wait()
	if st := m.Status(); st.State != "ready" || st.Version != "0.4.0" {
		t.Fatal("cancelled restart survived later refresh", st)
	}
}

func TestBackgroundCheckSupersedesActiveTransfer(t *testing.T) {
	started := make(chan struct{})
	m, tag := fixture(t, func(r *http.Request, v string) *http.Response {
		if v == "0.2.0" {
			close(started)
			<-r.Context().Done()
		}
		return reply(r, v, 200)
	})
	m.Action("check")
	m.pending.Wait()
	m.Action("download")
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("no original download")
	}
	tag.Store(3)
	refocus(m)
	st := waitFor(t, m, "ready")
	m.pending.Wait()
	if st.Version != "0.3.0" || st.Done != 5 || st != m.Status() {
		t.Fatal(st, m.Status())
	}
}

func TestPrepareOnlyAfterVerificationAndUndoFailure(t *testing.T) {
	for _, mode := range []string{"ok", "flush", "launch", "tamper"} {
		t.Run(mode, func(t *testing.T) {
			m := loaded(t, true)
			running := true
			var events []string
			m.BeforeInstall(func() (func(), error) {
				running = false
				events = append(events, "stop", "save")
				resume := func() { running = true; events = append(events, "restore") }
				if mode == "flush" {
					return resume, errors.New("private storage detail")
				}
				return resume, nil
			})
			m.start = func(string) error {
				if running {
					t.Error("service still running")
				}
				events = append(events, "launch")
				if mode == "launch" {
					return errors.New("启动失败")
				}
				return nil
			}
			if mode == "tamper" {
				if err := os.WriteFile(m.ready.path, []byte("other"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			m.Action("apply")
			m.pending.Wait()
			want := map[string]string{"ok": "stop save launch", "flush": "stop save restore", "launch": "stop save launch restore", "tamper": ""}
			if strings.Join(events, " ") != want[mode] || running != (mode != "ok") || strings.Contains(m.Status().Message, "private") {
				t.Fatal(events, m.Status())
			}
		})
	}
}
