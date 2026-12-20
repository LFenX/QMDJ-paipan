package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"
)

const fallbackDownload = "https://github.com/LFenX/QMDJ-paipan/releases/latest"

var releaseVersion = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)

type latestDownload struct {
	account *accountService
	now     func() time.Time

	mu         sync.Mutex
	version    string
	expires    time.Time
	refreshing chan struct{}
}

func (d *latestDownload) redirect(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Location", d.target(r.Context()))
	w.WriteHeader(http.StatusFound)
}

func (d *latestDownload) target(ctx context.Context) string {
	d.mu.Lock()
	if !d.now().Before(d.expires) {
		if done := d.refreshing; done != nil {
			d.mu.Unlock()
			select {
			case <-done:
			case <-ctx.Done():
			}
			d.mu.Lock()
		} else {
			d.refreshing = make(chan struct{})
			d.mu.Unlock()
			// 一批请求共用这次查询，不跟随第一个访问者取消。超时和返回大小单独限制。
			version, ok := d.latest()
			d.mu.Lock()
			if ok {
				d.version = version
				d.expires = d.now().Add(time.Minute)
			}
			close(d.refreshing)
			d.refreshing = nil
		}
	}
	version := d.version
	d.mu.Unlock()
	if version == "" {
		return fallbackDownload
	}
	return d.account.base + "/download/v" + version
}

func (d *latestDownload) latest() (string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.account.base+"/download/latest", nil)
	if err != nil {
		return "", false
	}
	res, err := d.account.client.Do(req)
	if err != nil {
		return "", false
	}
	defer res.Body.Close()
	const limit = 1024
	if res.StatusCode != http.StatusOK || res.ContentLength > limit {
		return "", false
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	var v struct {
		Version *string `json:"version"`
	}
	if err != nil || len(body) > limit || json.Unmarshal(body, &v) != nil || v.Version == nil {
		return "", false
	}
	version := *v.Version
	if len(version) > 64 || version != "" && !releaseVersion.MatchString(version) {
		return "", false
	}
	return version, true
}
