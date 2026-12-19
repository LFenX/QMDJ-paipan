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
	Clear() error
}

type State struct {
	Avatar      string `json:"avatar"`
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
	UID         string
	Email       string
	HasPassword bool
	Remember    bool
	LastEmail   string
}

type Client struct {
	avatarDir string
	base      string
	http      *http.Client
	store     Store
	// 登录变更按顺序生效，核对结果只对发起请求的那份会话有效。
	mu        sync.Mutex
	active    atomic.Pointer[session]
	current   session
	offline   bool
	persisted bool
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
			c.persisted = true
			c.active.Store(&saved)
		}
	}
	return c
}

func (c *Client) Configured() bool { return c.base != "" }
func (c *Client) SignedIn() bool   { return c.active.Load() != nil }

func (c *Client) UID() string {
	if s := c.active.Load(); s != nil {
		return s.UID
	}
	return ""
}

func (c *Client) state() State {
	s := c.current
	return State{
		Avatar:   c.loadAvatar(),
		SignedIn: s.Token != "", Email: s.Email, LastEmail: s.LastEmail,
		HasPassword: s.HasPassword, Remember: s.Remember, Offline: c.offline,
	}
}

func (c *Client) save(next session) {
	saved := next
	if !next.Remember {
		saved = session{Base: c.base, LastEmail: next.LastEmail}
	}
	data, err := json.Marshal(saved)
	defer clear(data)
	if err == nil && c.store.Save(data) == nil {
		c.persisted = saved.Token != ""
	} else {
		// 验证码已被消费，保存失败不能让用户重做注册或登录。
		next.Remember = false
		if c.persisted && c.store.Clear() == nil {
			c.persisted = false
		}
	}
	c.current = next
	if next.Token != "" {
		c.active.Store(&next)
	} else {
		c.active.Store(nil)
	}
	c.offline = false
}

func (c *Client) forget() {
	c.active.Store(nil)
	c.save(session{Base: c.base, LastEmail: c.current.LastEmail})
}

func (c *Client) Local() State {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.state()
}

func (c *Client) Status(ctx context.Context) State {
	current := c.active.Load()
	if current == nil {
		return c.Local()
	}
	// 核对可能一直等到网络超时，此时窗口仍需要反复读取本地状态。
	result, problem := c.request(ctx, "me", Form{}, current.Token)
	c.mu.Lock()
	defer c.mu.Unlock()
	if current != c.active.Load() || ctx.Err() != nil {
		return c.state()
	}
	switch {
	case problem != nil && problem.Code == "sign_in_required":
		c.forget()
	case problem != nil || result.Email != c.current.Email:
		// 网络中断、网关错误和异常响应都不能证明服务端已经撤销会话。
		c.offline = true
	default:
		c.offline = false
		// 旧版账号服务不返回编号，不能据此解除当前会话和离线许可的绑定。
		if result.UID == "" {
			result.UID = c.current.UID
		}
		if c.current.HasPassword != result.HasPassword || c.current.UID != result.UID {
			c.current.UID = result.UID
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
		c.forget()
		if token != "" {
			c.request(ctx, path, Form{}, token)
		}
		if c.persisted {
			return nil, &Error{Status: 500, Code: "storage_error", Message: "未能清除本机登录信息，请重试退出登录"}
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
			c.forget()
		}
		return map[string]bool{"ok": true}, nil
	case "password":
		if result.Email != c.current.Email || !result.HasPassword {
			return nil, unavailable()
		}
		next := c.current
		next.HasPassword = true
		c.save(next)
	default:
		if result.Token == "" || result.Email == "" || !strings.EqualFold(result.Email, strings.TrimSpace(in.Email)) {
			return nil, unavailable()
		}
		next := session{
			Base: c.base, Token: result.Token, UID: result.UID, Email: result.Email, LastEmail: result.Email,
			Remember: in.Remember && result.Remember, HasPassword: result.HasPassword,
		}
		c.save(next)
	}
	return c.state(), nil
}
