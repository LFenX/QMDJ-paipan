package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	invalid     = "invalid_api_key"
	inactive    = "license_required"
	unavailable = "auth_unavailable"
)

type checkFunc func(ctx context.Context, key string, calls int) (id, code string)

var safeID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,96}$`)

func accountCheck(base string) checkFunc {
	// 密钥只能发送到配置好的账号服务，不能跟随服务端跳转。
	client := &http.Client{Timeout: 2500 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, key string, calls int) (string, string) {
		body := strings.NewReader(`{"calls":` + strconv.Itoa(calls) + "}")
		req, err := http.NewRequestWithContext(ctx, "POST", base+"/v1/api-keys/check", body)
		if err != nil {
			return "", unavailable
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+key)
		resp, err := client.Do(req)
		if err != nil {
			return "", unavailable
		}
		defer resp.Body.Close()
		// 明确拒绝时立即失效，即使错误响应本身不完整也不能沿用缓存。
		switch resp.StatusCode {
		case 401:
			return "", invalid
		case 403:
			return "", inactive
		case 200:
		default:
			return "", unavailable
		}
		const limit = 4096
		data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
		var result struct {
			ID      string          `json:"id"`
			Failure json.RawMessage `json:"error"`
		}
		if err != nil || len(data) > limit || json.Unmarshal(data, &result) != nil || len(result.Failure) > 0 ||
			!safeID.MatchString(result.ID) || strings.Contains(result.ID, keyPrefix) {
			return "", unavailable
		}
		return result.ID, ""
	}
}
