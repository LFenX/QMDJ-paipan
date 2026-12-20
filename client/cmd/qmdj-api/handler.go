package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

const keyPrefix = "qmdj-sk-"

var keyFormat = regexp.MustCompile("^" + keyPrefix + "[A-Za-z0-9_-]{43}$")

func failure(code string) error {
	var message string
	switch code {
	case invalid:
		message = "API 密钥无效，请检查密钥"
	case inactive:
		message = "该密钥所属账号需要激活"
	case "rate_limited":
		message = "调用过于频繁，请稍后再试"
	case "busy":
		message = "同时计算的请求过多，请稍后再试"
	case "invalid_host":
		message = "请使用正确的服务地址"
	default:
		code, message = unavailable, "暂时无法核对密钥，请稍后再试"
	}
	return &paipan.InputError{Code: code, Message: message}
}

func sourceIP(r *http.Request) netip.Addr {
	addr, err := netip.ParseAddr(r.Header.Get("CF-Connecting-IP"))
	if err != nil || addr.Zone() != "" {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		addr, _ = netip.ParseAddr(host)
	}
	return addr.Unmap()
}

func bearer(r *http.Request) string {
	if len(r.Header.Values("Authorization")) != 1 {
		return ""
	}
	kind, key, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(kind, "Bearer") || !keyFormat.MatchString(key) {
		return ""
	}
	return key
}

func keyInURL(u *url.URL) bool {
	if strings.Contains(u.Path, keyPrefix) || u.User != nil {
		return true
	}
	query, _ := url.QueryUnescape(u.RawQuery)
	if strings.Contains(query, keyPrefix) {
		return true
	}
	for name := range u.Query() {
		switch strings.ToLower(name) {
		case "key", "api_key", "api-key", "apikey", "access_token", "authorization", "token":
			return true
		}
	}
	return false
}

func rate(h http.Header, remaining, seconds int) {
	h.Set("X-RateLimit-Limit", strconv.Itoa(limit))
	h.Set("X-RateLimit-Remaining", strconv.Itoa(remaining))
	h.Set("X-RateLimit-Reset", strconv.Itoa(seconds))
}

func waitSeconds(end, now time.Time) int {
	return max(1, int((end.Sub(now)+time.Second-1)/time.Second))
}

func limited(h http.Header, seconds int) error {
	rate(h, 0, seconds)
	h.Set("Retry-After", strconv.Itoa(seconds))
	return failure("rate_limited")
}

func (k *keyring) rejectKey(h http.Header, ip netip.Addr, now time.Time) error {
	q := k.failures[ip].current(now)
	if q.used >= maxInvalid {
		return limited(h, waitSeconds(q.reset, now))
	}
	if q.used == 0 && len(k.failures) >= maxSources {
		return limited(h, 5)
	}
	q.used++
	k.failures[ip] = q
	return failure(invalid)
}

func (k *keyring) begin(w http.ResponseWriter, r *http.Request, public bool) (func(bool), error) {
	if public {
		return nil, nil
	}
	h := w.Header()
	rate(h, 0, 0)
	ip, key := sourceIP(r), bearer(r)
	digest := sha256.Sum256([]byte(key))
	// 共用一个截止时间，包括等待同一密钥的在途核对以及断线重试。
	ctx, cancel := context.WithTimeout(r.Context(), checkBudget)
	defer cancel()
	for {
		if err := r.Context().Err(); err != nil {
			return nil, err
		}
		if ctx.Err() != nil {
			return nil, failure(unavailable)
		}
		k.mu.Lock()
		now := k.now()
		if q := k.failures[ip].current(now); q.used >= maxInvalid {
			k.mu.Unlock()
			return nil, limited(h, waitSeconds(q.reset, now))
		}
		if key == "" {
			defer k.mu.Unlock()
			return nil, k.rejectKey(h, ip, now)
		}
		e := k.lookup(digest, now)
		if e == nil {
			k.mu.Unlock()
			return nil, failure(unavailable)
		}
		// 缓存仍有效时，后台上报不应让新请求排队。
		if done := e.checking; done != nil && !now.Before(e.until) {
			k.mu.Unlock()
			select {
			case <-ctx.Done():
			case <-done:
			}
			continue
		}
		if !now.Before(e.until) {
			v := e.start(key, now, false)
			k.mu.Unlock()
			k.verify(ctx, v)
			continue
		}
		defer k.mu.Unlock()
		if e.code == invalid {
			return nil, k.rejectKey(h, ip, now)
		}
		if e.code != "" {
			return nil, failure(e.code)
		}
		if record, ok := w.(*response); ok {
			record.id = e.id
		}
		q := e.quota.current(now)
		seconds := waitSeconds(q.reset, now)
		if q.used >= limit {
			return nil, limited(h, seconds)
		}
		if k.running >= maxRunning || e.running >= perKey {
			rate(h, limit-q.used, seconds)
			h.Set("Retry-After", "1")
			return nil, failure("busy")
		}
		// 先占用分钟额度，参数错误也算一次。只有完整成功的响应才累计用量。
		q.used++
		e.quota = q
		rate(h, limit-q.used, seconds)
		k.running++
		e.running++
		return func(success bool) { k.release(e, key, success) }, nil
	}
}

type response struct {
	http.ResponseWriter
	status int
	id     string
}

// ResponseController 需要穿过日志包装器设置单次下载的写入期限。
func (w *response) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *response) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
		w.ResponseWriter.WriteHeader(code)
	}
}
func (w *response) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(data)
}

func contentTag(content []byte) string {
	return fmt.Sprintf(`"%x"`, sha256.Sum256(content))
}

func document(title string, content []byte) chartapi.Page {
	return chartapi.Page{Content: content, Summary: title, ETag: contentTag(content)}
}

func (a *accountService) handler(c config, keys *keyring, out io.Writer) http.Handler {
	base, _ := url.Parse(c.origin)
	download := &latestDownload{account: a, now: time.Now}
	handler := chartapi.NewHandler(chartapi.Options{
		Version: version, Origin: c.origin, Policy: chartapi.PagePolicy + "; img-src 'self' data:", Bearer: true,
		PublicGET: map[string]http.HandlerFunc{
			legacyPath:              c.legacy.serve,
			"/download":             download.redirect,
			"/download/android":     download.android,
			"/favicon.ico":          icon("image/x-icon", favicon),
			"/apple-touch-icon.png": icon("image/png", touchIcon),
		},
		Pages: map[string]chartapi.Page{"/": document("官方 API 使用说明", home), "/guide": document("排盘规则图解", guide)},
		Validate: func(w http.ResponseWriter, r *http.Request) error {
			if !strings.EqualFold(r.Host, base.Host) && r.Host != c.listen {
				return failure("invalid_host")
			}
			if keyInURL(r.URL) {
				keys.mu.Lock()
				defer keys.mu.Unlock()
				rate(w.Header(), 0, 0)
				return keys.rejectKey(w.Header(), sourceIP(r), keys.now())
			}
			return nil
		},
		Begin: keys.begin,
	})
	audit := log.New(out, "", 0)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		record := &response{ResponseWriter: w, id: "-"}
		// 未匹配时只记占位符，绝不能回退到可能含有密钥或用户输入的原始路径。
		r.Pattern = "-"
		handler.ServeHTTP(record, r)
		if r.Context().Err() != nil {
			record.status = 499
		}
		audit.Printf("%s %s %d %s %s", started.UTC().Format(time.RFC3339Nano), r.Pattern, record.status, time.Since(started), record.id)
	})
}
