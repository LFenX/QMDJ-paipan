package account

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
)

type Store interface {
	Load() ([]byte, error)
	Save([]byte) error
}

type State struct {
	SignedIn    bool   `json:"signed_in"`
	Email       string `json:"email"`
	HasPassword bool   `json:"has_password"`
	Remember    bool   `json:"remember"`
	Offline     bool   `json:"offline"`
	LastEmail   string `json:"last_email"`
}

type session struct {
	Base        string
	Token       string
	Email       string
	HasPassword bool
	Remember    bool
	LastEmail   string
}

type Client struct {
	base  string
	http  *http.Client
	store Store
	// 账号请求按顺序生效，排盘只读取本机登录标记，不等待网络。
	mu      sync.Mutex
	active  atomic.Bool
	current session
	offline bool
}

func New(address string, store Store) *Client {
	c := &Client{base: endpoint(address), http: transport(), store: store}
	data, err := store.Load()
	defer clear(data)
	var saved session
	if err == nil && json.Unmarshal(data, &saved) == nil && saved.Base == c.base && c.Configured() {
		c.current.LastEmail = saved.LastEmail
		if saved.Remember && saved.Email != "" && saved.Token != "" {
			c.current = saved
			c.active.Store(true)
		}
	}
	return c
}

func (c *Client) Configured() bool { return c.base != "" }
func (c *Client) SignedIn() bool   { return c.active.Load() }

func (c *Client) state() State {
	s := c.current
	return State{
		SignedIn: s.Token != "", Email: s.Email, LastEmail: s.LastEmail,
		HasPassword: s.HasPassword, Remember: s.Remember, Offline: c.offline,
	}
}

func (c *Client) save(next session) *Error {
	saved := next
	if !next.Remember {
		saved = session{Base: c.base, LastEmail: next.LastEmail}
	}
	data, err := json.Marshal(saved)
	defer clear(data)
	if err != nil || c.store.Save(data) != nil {
		return &Error{Status: 500, Code: "storage_error", Message: "无法保存账号状态，请检查本机存储权限"}
	}
	c.current = next
	c.active.Store(next.Token != "")
	c.offline = false
	return nil
}

func (c *Client) forget() *Error {
	c.current = session{Base: c.base, LastEmail: c.current.LastEmail}
	c.active.Store(false)
	c.offline = false
	return c.save(c.current)
}

func (c *Client) Status(ctx context.Context) State {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.SignedIn() {
		return c.state()
	}
	result, problem := c.request(ctx, "me", Form{}, c.current.Token)
	switch {
	case problem != nil && problem.Code == "sign_in_required":
		c.forget()
	case problem != nil || result.Email != c.current.Email:
		// 网络中断、网关错误和异常响应都不能证明服务端已经撤销会话。
		c.offline = true
	default:
		c.offline = false
		if c.current.HasPassword != result.HasPassword {
			c.current.HasPassword = result.HasPassword
			c.save(c.current)
		}
	}
	return c.state()
}

var actions = map[string]string{
	"code": "otp/request", "register": "register", "login/code": "otp/verify", "login/password": "login",
	"password/reset": "password/reset", "password": "password", "logout": "logout",
}

func (c *Client) Submit(ctx context.Context, action string, in Form) (any, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, ok := actions[action]
	if !ok {
		return nil, &Error{Status: 404, Code: "not_found", Message: "没有这个接口"}
	}
	token := ""
	if action == "logout" {
		token = c.current.Token
		if err := c.forget(); err != nil {
			return nil, err
		}
		if token != "" {
			c.request(ctx, path, Form{}, token)
		}
		return c.state(), nil
	}
	if action == "password" {
		if !c.SignedIn() {
			return nil, signInRequired()
		}
		token = c.current.Token
	}
	result, problem := c.request(ctx, path, in, token)
	if problem != nil {
		if problem.Code == "sign_in_required" {
			c.forget()
		}
		if problem.Code == "network_error" && c.SignedIn() {
			c.offline = true
		}
		return nil, problem
	}
	switch action {
	case "code":
		if result.CooldownSeconds <= 0 || result.ExpiresInSeconds <= 0 {
			return nil, unavailable()
		}
		return result.Timing, nil
	case "password/reset":
		if !result.OK {
			return nil, unavailable()
		}
		if c.SignedIn() && strings.EqualFold(strings.TrimSpace(in.Email), c.current.Email) {
			if err := c.forget(); err != nil {
				return nil, err
			}
		}
		return map[string]bool{"ok": true}, nil
	case "password":
		if result.Email != c.current.Email || !result.HasPassword {
			return nil, unavailable()
		}
		next := c.current
		next.HasPassword = true
		if err := c.save(next); err != nil {
			return nil, err
		}
	default:
		if result.Token == "" || result.Email == "" || !strings.EqualFold(result.Email, strings.TrimSpace(in.Email)) {
			return nil, unavailable()
		}
		next := session{
			Base: c.base, Token: result.Token, Email: result.Email, LastEmail: result.Email,
			Remember: in.Remember && result.Remember, HasPassword: result.HasPassword,
		}
		if err := c.save(next); err != nil {
			return nil, err
		}
	}
	return c.state(), nil
}
