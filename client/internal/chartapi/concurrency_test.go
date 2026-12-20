package chartapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func serviceForLimit(t *testing.T) *Service {
	t.Helper()
	s := New("test", filepath.Join(t.TempDir(), "service.json"), func() string { return "" }, nil)
	t.Cleanup(s.Close)
	return s
}

func TestResizeActiveComputations(t *testing.T) {
	s := serviceForLimit(t)
	h := NewHandler(s.options("8765")).(*handler)
	change := func(n int) {
		t.Helper()
		if st, err := s.Action("concurrency", &n); err != nil || st.Concurrency != n {
			t.Fatal("调整同时计算数失败")
		}
	}
	var active []func(bool)
	fill := func(n int) {
		t.Helper()
		for len(active) < n {
			done, err := h.Begin(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil), false)
			if err != nil {
				t.Fatal("提前拒绝请求", err)
			}
			active = append(active, done)
		}
	}
	busy := func(n int) {
		t.Helper()
		r := send(h, "GET", "/v1/detail/now", "")
		detail := decoded(t, r, 429)["error"].(map[string]any)
		if detail["code"] != "busy" || !strings.Contains(detail["message"].(string), strconv.Itoa(n)+" 个") ||
			!strings.Contains(detail["message"].(string), "API 服务") || hasRateHeader(r.Header()) {
			t.Fatal("超出并发上限时提示有误")
		}
	}
	fill(4)
	busy(4)
	change(32)
	fill(32)
	busy(32)
	change(1)
	for _, done := range active {
		busy(1)
		done(true)
	}
	decoded(t, send(h, "GET", "/health", ""), 200)
	if s.Status().Requests != 33 {
		t.Fatal("调低上限后丢失了已受理的请求")
	}
}

func TestConcurrentLimitChanges(t *testing.T) {
	s := serviceForLimit(t)
	h := NewHandler(s.options("8765")).(*handler)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for range 2 {
		wg.Go(func() {
			<-start
			for range 4 {
				for _, n := range []int{32, 1, 256, 4} {
					if _, err := s.Action("concurrency", &n); err != nil {
						t.Error(err)
						return
					}
				}
			}
		})
	}
	for range 12 {
		wg.Go(func() {
			<-start
			for range 50 {
				w := send(h, "GET", "/v1/detail/now?fields=key", "")
				if w.Code != 200 && w.Code != 429 {
					t.Error("更新设置时请求异常", w.Code)
					return
				}
				_ = s.Status()
			}
		})
	}
	close(start)
	wg.Wait()
	if s.inFlight != 0 || s.Status().Concurrency != 4 {
		t.Fatal("有未释放的名额或设置未生效")
	}
}

func TestConcurrencySaveFailure(t *testing.T) {
	s := New("test", filepath.Join(t.TempDir(), "missing", "service.json"), func() string { return "" }, nil)
	defer s.Close()
	n := 32
	if _, err := s.Action("concurrency", &n); err == nil || s.Status().Concurrency != 4 {
		t.Fatal("保存失败后不应改变当前上限")
	}
}

func hasRateHeader(h http.Header) bool {
	for k := range h {
		if strings.HasPrefix(strings.ToLower(k), "x-ratelimit-") {
			return true
		}
	}
	return false
}

type limitSample struct{ path, board string }

func limitCases(t *testing.T) []limitSample {
	t.Helper()
	f, err := os.Open("../../../golden/solar.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	dec := json.NewDecoder(f)
	var samples []limitSample
	for dec.More() {
		var row struct {
			Solar [5]int
			Board string
		}
		if err := dec.Decode(&row); err != nil {
			t.Fatal(err)
		}
		a := row.Solar
		path := fmt.Sprintf("/v1/detail/solar?year=%d&month=%d&day=%d&hour=%d&minute=%d&fields=key", a[0], a[1], a[2], a[3], a[4])
		samples = append(samples, limitSample{path, row.Board})
	}
	if len(samples) == 0 {
		t.Fatal("缺少黄金样本")
	}
	return samples
}

func matchesSample(body []byte, board string) bool {
	var result struct{ Key string }
	return json.Unmarshal(body, &result) == nil && result.Key == board
}

func TestLocalAPIUnlimitedCalls(t *testing.T) {
	h := localHandler()
	samples := limitCases(t)
	for i := range 5000 {
		sample := samples[i%len(samples)]
		w := send(h, "GET", sample.path, "")
		if w.Code != 200 || hasRateHeader(w.Header()) || !matchesSample(w.Body.Bytes(), sample.board) {
			t.Fatalf("第 %d 次本机请求返回 %d，意外限流或盘面不符", i+1, w.Code)
		}
	}
}

func TestLocalAPIParallelCalls(t *testing.T) {
	s := serviceForLimit(t)
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	st, err := s.Action("start", &port)
	if err != nil {
		t.Fatal(err)
	}
	before := s.listener
	n := 32
	if _, err = s.Action("concurrency", &n); err != nil {
		t.Fatal(err)
	}
	samples := limitCases(t)
	client := &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 32}}
	defer client.CloseIdleConnections()
	start := make(chan struct{})
	var wg sync.WaitGroup
	for worker := range 32 {
		wg.Go(func() {
			<-start
			for i := range 100 {
				sample := samples[(worker*100+i)%len(samples)]
				res, err := client.Get(st.URL + sample.path)
				if err != nil {
					t.Error(err)
					return
				}
				data, err := io.ReadAll(res.Body)
				res.Body.Close()
				if err != nil || res.StatusCode != 200 || hasRateHeader(res.Header) || !matchesSample(data, sample.board) {
					t.Errorf("第 %d 路第 %d 次请求返回 %d，意外限流或结果有误", worker+1, i+1, res.StatusCode)
					return
				}
			}
		})
	}
	close(start)
	wg.Wait()
	n = 1
	final, err := s.Action("concurrency", &n)
	if err != nil || final.Concurrency != 1 || final.Requests != 3200 || final.URL != st.URL || s.listener != before {
		t.Fatal("调整上限导致监听重启、请求丢失或设置未生效")
	}
}
