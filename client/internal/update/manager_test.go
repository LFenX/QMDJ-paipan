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

func waitFor(t *testing.T, m *Manager, state string) Status {
	t.Helper()
	for end := time.Now().Add(4 * time.Second); time.Now().Before(end); time.Sleep(time.Millisecond) {
		if st := m.Status(); st.State == state {
			return st
		}
	}
	t.Fatalf("wanted %s, got %+v", state, m.Status())
	return Status{}
}

func fixture(t *testing.T, onFile func(*http.Request, string) *http.Response) (*Manager, *atomic.Int32) {
	t.Helper()
	m := New("0.1.0", t.TempDir(), func() { t.Error("unexpected installation") })
	m.start = func(string) error { t.Error("unexpected start"); return errHash }
	var tag atomic.Int32
	tag.Store(2)
	m.source.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		version := "0." + string('0'+rune(tag.Load())) + ".0"
		switch url := r.URL.String(); url {
		case releases + "/latest":
			return redirect(r, page(version)), nil
		case downloadURL(version) + "SHA256SUMS":
			return reply(r, hash(version)+"  "+asset(version), 200), nil
		case windowsPackage.relay + version, downloadURL(version) + asset(version):
			if r.Method == http.MethodHead {
				return reply(r, version, 200), nil
			}
			return onFile(r, version), nil
		default:
			return reply(r, "", 404), nil
		}
	})
	t.Cleanup(m.Close)
	return m, &tag
}

func TestCheckAndFocus(t *testing.T) {
	m, tag := fixture(t, nil)
	tag.Store(1)
	m.Run()
	waitFor(t, m, "none")
	tag.Store(2)
	m.Focus()
	if m.Status().State != "none" {
		t.Fatal("too soon")
	}
	m.mu.Lock()
	m.checked = time.Now().Add(-11 * time.Minute)
	m.mu.Unlock()
	m.Focus()
	waitFor(t, m, "available")
	if m.Action("apply").State != "available" {
		t.Fatal("applied before downloading")
	}
	notes := make(chan string, 2)
	m.notes = func(url string) { notes <- url }
	m.Action("notes")
	m.Action("notes")
	select {
	case url := <-notes:
		if url != page("0.2.0") {
			t.Fatal(url)
		}
	case <-time.After(time.Second):
		t.Fatal("notes")
	}
}

func TestCancellationAndRetry(t *testing.T) {
	var count atomic.Int32
	requested := make(chan struct{})
	m, _ := fixture(t, func(r *http.Request, v string) *http.Response {
		switch count.Add(1) {
		case 1:
			close(requested)
			<-r.Context().Done()
		case 2, 3:
			return reply(r, "damaged", 200)
		}
		return reply(r, v, 200)
	})
	m.Action("check")
	waitFor(t, m, "available")
	m.Action("download")
	select {
	case <-requested:
	case <-t.Context().Done():
		t.Fatal("no request")
	case <-time.After(3 * time.Second):
		t.Fatal("no request")
	}
	for _, act := range []string{"download", "check", "apply"} {
		if m.Action(act).State != "downloading" {
			t.Fatal(act)
		}
	}
	if m.Action("cancel").State != "available" || m.Action("cancel").State != "available" {
		t.Fatal("cancel")
	}
	m.Action("download")
	if st := waitFor(t, m, "error"); st.During != "download" || st.Message != errHash.Error() {
		t.Fatal(st)
	}
	if entries, _ := os.ReadDir(m.dir); len(entries) > 0 {
		t.Fatal(entries)
	}
	m.Action("download")
	if st := waitFor(t, m, "ready"); st.Done != 5 || count.Load() != 4 {
		t.Fatal(st, count.Load())
	}
	m.Action("check")
	waitFor(t, m, "ready")
}

func TestSupersededDuringDownloadAndBeforeRestart(t *testing.T) {
	var latest *atomic.Int32
	var calls atomic.Int32
	m, tag := fixture(t, func(r *http.Request, v string) *http.Response {
		if calls.Add(1) == 1 {
			latest.Store(3)
		}
		return reply(r, v, 200)
	})
	latest = tag
	var starts atomic.Int32
	m.start = func(path string) error {
		if !strings.Contains(path, "0.4.0") {
			t.Error("wrong installer")
		}
		starts.Add(1)
		return nil
	}
	m.Action("check")
	waitFor(t, m, "available")
	m.Action("download")
	if st := waitFor(t, m, "ready"); st.Version != "0.3.0" || calls.Load() != 2 {
		t.Fatal(st)
	}
	tag.Store(4)
	m.Action("apply")
	m.pending.Wait()
	if st := m.Status(); st.State != "applying" || st.Version != "0.4.0" || starts.Load() != 1 {
		t.Fatal(st)
	}
	if entries, _ := os.ReadDir(m.dir); len(entries) != 1 || !strings.Contains(entries[0].Name(), "0.4.0") {
		t.Fatal(entries)
	}
	for range 5 {
		m.Action("apply")
	}
	m.pending.Wait()
	if starts.Load() != 1 || m.Status().State != "applying" {
		t.Fatal(starts.Load(), m.Status())
	}
}

func TestFailedStart(t *testing.T) {
	m, _ := fixture(t, func(r *http.Request, v string) *http.Response { return reply(r, v, 200) })
	m.start = func(string) error { return errors.New("无法启动测试程序") }
	m.Action("check")
	waitFor(t, m, "available")
	m.Action("download")
	waitFor(t, m, "ready")
	m.Action("apply")
	if st := waitFor(t, m, "error"); st.During != "apply" {
		t.Fatal(st)
	}
	m.Action("download")
	waitFor(t, m, "ready")
}

func TestNoReleaseOrOffline(t *testing.T) {
	m, _ := fixture(t, nil)
	m.source.client.Transport = roundTrip(func(*http.Request) (*http.Response, error) { return nil, errors.New("private transport detail") })
	m.Action("check")
	if st := waitFor(t, m, "error"); st.During != "check" || st.Message != errCheck.Error() || st.Version != "" {
		t.Fatal(st)
	}
	if m.Action("download").State != "error" {
		t.Fatal("cannot download")
	}
}
