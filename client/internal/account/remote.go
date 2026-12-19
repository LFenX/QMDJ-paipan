package account

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Error struct {
	Status     int    `json:"-"`
	Code       string `json:"code"`
	Message    string `json:"message"`
	RetryAfter int    `json:"retry_after_seconds,omitempty"`
}

func (e *Error) Error() string { return e.Message }

func unavailable() *Error {
	return &Error{Status: 502, Code: "network_error", Message: "暂时无法连接账号服务，请稍后再试"}
}

func signInRequired() *Error {
	return &Error{Status: 403, Code: "sign_in_required", Message: "请先登录"}
}

type Form struct {
	Email           string `json:"email,omitempty"`
	Purpose         string `json:"purpose,omitempty"`
	Code            string `json:"code,omitempty"`
	Password        string `json:"password,omitempty"`
	CurrentPassword string `json:"current_password,omitempty"`
	NewPassword     string `json:"new_password,omitempty"`
	Remember        bool   `json:"remember,omitempty"`
}

type Timing struct {
	CooldownSeconds  int `json:"cooldown_seconds"`
	ExpiresInSeconds int `json:"expires_in_seconds"`
}

type reply struct {
	Timing
	UID         string `json:"uid"`
	OK          bool   `json:"ok"`
	Email       string `json:"email"`
	Token       string `json:"token"`
	HasPassword bool   `json:"has_password"`
	Remember    bool   `json:"remember"`
	Failure     *Error `json:"error"`
}

func endpoint(address string) string {
	u, err := url.Parse(strings.TrimSpace(address))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return ""
	}
	// 明文连接只供回环上的本地假服务使用。
	if u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback()) {
		return ""
	}
	return strings.TrimRight(u.String(), "/")
}

func transport() *http.Client {
	return &http.Client{
		Timeout: 12 * time.Second,
		// 跳转可能把登录请求体带到其他服务。
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

var errorStatus = map[string]int{
	"account_not_found": 404, "account_exists": 409,
	"invalid_email": 400, "invalid_code": 400, "code_expired": 400, "weak_password": 400,
	"invalid_credentials": 400, "current_password_required": 400, "bad_request": 400,
	"otp_cooldown": 429, "rate_limited": 429, "mail_failed": 502,
}

func (c *Client) request(ctx context.Context, path string, in Form, token string) (reply, *Error) {
	var result reply
	if !c.Configured() {
		return result, &Error{Status: 503, Code: "service_not_configured", Message: "账号服务尚未配置"}
	}
	method := http.MethodPost
	var body io.Reader
	if path == "me" {
		method = http.MethodGet
	} else {
		data, err := json.Marshal(in)
		if err != nil {
			return result, unavailable()
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+"/v1/auth/"+path, body)
	if err != nil {
		return result, unavailable()
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return result, unavailable()
	}
	defer res.Body.Close()
	const maxReply = 16 << 10
	data, err := io.ReadAll(io.LimitReader(res.Body, maxReply+1))
	if err != nil || len(data) > maxReply || json.Unmarshal(data, &result) != nil {
		return reply{}, unavailable()
	}
	if res.StatusCode == 200 && result.Failure == nil {
		return result, nil
	}
	failure := result.Failure
	if failure == nil {
		return reply{}, unavailable()
	}
	if token != "" && res.StatusCode == 401 && failure.Code == "unauthorized" {
		return reply{}, signInRequired()
	}
	if errorStatus[failure.Code] != res.StatusCode || failure.Message == "" ||
		(token != "" && strings.Contains(failure.Message, token)) {
		return reply{}, unavailable()
	}
	failure.Status = res.StatusCode
	return reply{}, failure
}
