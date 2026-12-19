package account

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
)

var deleteAPIKey = regexp.MustCompile(`^/v1/api-keys/[a-zA-Z0-9_-]+/delete$`)

var authorizedErrors = map[string]int{
	"invalid_key": 400, "key_revoked": 403, "key_expired": 403, "key_bound": 409,
	"key_device_limit": 409, "owner_required": 403, "bad_request": 400, "not_found": 404, "rate_limited": 429,
	"license_required": 403, "api_key_limit": 409, "invalid_name": 400,
}

// 核对和管理请求不持有账号锁。换账号后发出的请求不能沿用之前的身份，迟到的响应也不能注销新会话。
func (c *Client) Authorized(ctx context.Context, uid, method, path string, body any) (json.RawMessage, error) {
	s := c.active.Load()
	if s == nil || uid == "" || s.UID != uid {
		return nil, signInRequired()
	}
	// 核对 API 密钥的接口只接受调用密钥，不能带上客户端的登录会话。
	keys := path == "/v1/api-keys" || method == "POST" && deleteAPIKey.MatchString(path)
	if (!keys && path != "/v1/license/check" && path != "/v1/license/activate" && !strings.HasPrefix(path, "/v1/admin/")) ||
		strings.ContainsAny(path, ".#%\\") || (method != "GET" && method != "POST") {
		return nil, unavailable()
	}
	var b io.Reader
	if method == http.MethodPost {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, unavailable()
		}
		b = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, b)
	if err != nil {
		return nil, unavailable()
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+s.Token)
	res, err := c.http.Do(req)
	if err != nil {
		return nil, unavailable()
	}
	defer res.Body.Close()
	const maxResponse = 4 << 20
	data, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
	var result struct {
		Failure *Error `json:"error"`
	}
	if err != nil || len(data) > maxResponse || json.Unmarshal(data, &result) != nil || bytes.Contains(data, []byte(s.Token)) {
		return nil, unavailable()
	}
	if current := c.active.Load(); current == nil || current.Token != s.Token || current.UID != uid {
		return nil, signInRequired()
	}
	if res.StatusCode == 200 && result.Failure == nil {
		return data, nil
	}
	f := result.Failure
	if f == nil {
		return nil, unavailable()
	}
	if res.StatusCode == 401 && f.Code == "unauthorized" {
		c.mu.Lock()
		if c.current.Token == s.Token {
			c.forget()
		}
		c.mu.Unlock()
		return nil, signInRequired()
	}
	if authorizedErrors[f.Code] != res.StatusCode || f.Message == "" || strings.Contains(f.Message, s.Token) {
		return nil, unavailable()
	}
	f.Status = res.StatusCode
	return nil, f
}
