package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const (
	invalid     = "invalid_api_key"
	inactive    = "license_required"
	unavailable = "auth_unavailable"

	checkBudget  = 6 * time.Second
	attemptLimit = 2500 * time.Millisecond
)

type checkFunc func(ctx context.Context, key string, calls int) (id, code string)

var safeID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,96}$`)

type accountService struct {
	base   string
	client http.Client
	slots  chan struct{}
}

func newAccountService(base, proxy string) *accountService {
	const parallel = 32
	dialer := &net.Dialer{Timeout: attemptLimit, KeepAlive: 30 * time.Second}
	tr := &http.Transport{
		Proxy: http.ProxyFromEnvironment, DialContext: dialer.DialContext, ForceAttemptHTTP2: true,
		TLSHandshakeTimeout: attemptLimit, ResponseHeaderTimeout: 5 * time.Second,
		MaxConnsPerHost: parallel, MaxIdleConnsPerHost: 8, IdleConnTimeout: 90 * time.Second,
	}
	if proxy != "" {
		installBackup(tr, proxy)
	}
	return &accountService{
		base: base, slots: make(chan struct{}, parallel),
		client: http.Client{
			// 连接可由预热和后续核对复用；密钥不能随重定向发往另一地址。
			Transport:     tr,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

func (a *accountService) keepWarm(ctx context.Context) {
	tick := time.NewTicker(45 * time.Second)
	defer tick.Stop()
	for {
		if !a.warm(ctx) && ctx.Err() == nil {
			a.warm(ctx)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (a *accountService) warm(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, attemptLimit)
	defer cancel()
	// 只需连通账号服务，不需要登录、核对密钥或触发下载。
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, a.base+"/", nil)
	if err != nil {
		return false
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return !resp.Close
}

type checkResult struct {
	id, code string
	retry    bool
}

func (a *accountService) check(ctx context.Context, key string, calls int) (string, string) {
	ctx, cancel := context.WithTimeout(ctx, checkBudget)
	defer cancel()
	result := a.attempt(ctx, key, calls)
	if result.retry {
		select {
		case <-ctx.Done():
			return "", unavailable
		case <-time.After(150 * time.Millisecond):
		}
		result = a.attempt(ctx, key, calls)
	}
	return result.id, result.code
}

func (a *accountService) attempt(ctx context.Context, key string, calls int) checkResult {
	ctx, cancel := context.WithTimeout(ctx, attemptLimit)
	defer cancel()
	select {
	case a.slots <- struct{}{}:
	case <-ctx.Done():
		return checkResult{code: unavailable}
	}
	// 部分同步调用不会被请求取消立即打断。外层按时返回，未退出的任务继续占用名额。
	done := make(chan checkResult, 1)
	var connected atomic.Bool
	trace := &httptrace.ClientTrace{GotConn: func(httptrace.GotConnInfo) { connected.Store(true) }}
	go func() {
		defer func() { <-a.slots }()
		done <- a.send(httptrace.WithClientTrace(ctx, trace), key, calls)
	}()
	var result checkResult
	select {
	case result = <-done:
	case <-ctx.Done():
		result = checkResult{code: unavailable, retry: true}
	}
	// 已连通的正计数不立即重放。账号服务按增量累加，已入账却丢失回包时，15 秒后的补报仍可能多记一批。
	if calls > 0 && connected.Load() {
		result.retry = false
	}
	return result
}

func (a *accountService) send(ctx context.Context, key string, calls int) checkResult {
	body := strings.NewReader(`{"calls":` + strconv.Itoa(calls) + "}")
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.base+"/v1/api-keys/check", body)
	if err != nil {
		return checkResult{code: unavailable}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := a.client.Do(req)
	if err != nil {
		return checkResult{code: unavailable, retry: true}
	}
	defer resp.Body.Close()
	// 明确拒绝时立即失效，即使错误响应本身不完整也不能沿用缓存。
	switch resp.StatusCode {
	case 401:
		return checkResult{code: invalid}
	case 403:
		return checkResult{code: inactive}
	case 200:
	default:
		return checkResult{code: unavailable}
	}
	const limit = 4096
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	var result struct {
		ID      string          `json:"id"`
		Failure json.RawMessage `json:"error"`
	}
	if err != nil {
		return checkResult{code: unavailable, retry: true}
	}
	if len(data) > limit || json.Unmarshal(data, &result) != nil || len(result.Failure) > 0 ||
		!safeID.MatchString(result.ID) || strings.Contains(result.ID, keyPrefix) {
		return checkResult{code: unavailable}
	}
	return checkResult{id: result.ID}
}
