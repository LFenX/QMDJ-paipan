// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package license

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sync"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

const (
	normalCheck = 30 * time.Minute
	focusCheck  = 5 * time.Minute
	retryCheck  = 2 * time.Minute
)

type result struct {
	State   string  `json:"state"`
	Token   *string `json:"token"`
	Owner   *bool   `json:"owner"`
	Tail    string  `json:"tail"`
	Problem string  `json:"problem"`
}

var tailFormat = regexp.MustCompile(`^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$`)

func (m *Manager) accept(data []byte, now time.Time, activating bool) error {
	var r result
	if json.Unmarshal(data, &r) != nil || r.Token == nil || r.Owner == nil {
		return errInvalid
	}
	var c claims
	switch r.State {
	case "active":
		verified, err := verify(*r.Token, m.uid, m.device.ID, m.key)
		if err != nil || *r.Owner != (verified.Key == "owner") {
			return errInvalid
		}
		c = verified
		if *r.Owner || !tailFormat.MatchString(r.Tail) {
			r.Tail = ""
		}
		r.Problem = ""
	case "missing", "revoked", "expired":
		if activating || *r.Token != "" || *r.Owner {
			return errInvalid
		}
		r.Tail = ""
		if r.State != "missing" || r.Problem != "激活码的设备数已满" {
			r.Problem = ""
		}
	default:
		return errInvalid
	}
	m.claims = c
	m.saved.State, m.saved.Token, m.saved.Tail, m.saved.Problem = r.State, *r.Token, r.Tail, r.Problem
	m.saved.Checked, m.saved.Latest = now.UnixMilli(), now.UnixMilli()
	m.retryAt = time.Time{}
	if err := m.flushLocked(); err != nil && c.Key == "" {
		// 收回后即使覆盖文件失败，重启也不能重新读出旧许可。
		_ = m.store.Clear()
	}
	return nil
}

func (m *Manager) due(now time.Time, focus bool) bool {
	if !m.signedIn || m.deviceUnsaved {
		return false
	}
	if !m.retryAt.IsZero() && now.Before(m.retryAt) && m.retryAt.Sub(now) <= retryCheck {
		return false
	}
	if m.uid == "" || m.saved.Checked == 0 || !m.retryAt.IsZero() {
		return true
	}
	interval := normalCheck
	if focus {
		interval = focusCheck
	}
	age := now.UnixMilli() - m.saved.Checked
	return age >= interval.Milliseconds() || age < 0 || m.saved.Latest-now.UnixMilli() > clockTolerance.Milliseconds()
}

func unavailable() *account.Error {
	return &account.Error{Status: 502, Code: "network_error", Message: "暂时连不上激活服务"}
}

func (m *Manager) Check(ctx context.Context, focus bool) Status {
	if m.key == nil {
		return Status{State: "off"}
	}
	m.exchange.Lock()
	defer m.exchange.Unlock()
	m.mu.Lock()
	m.syncLocked()
	if !m.due(m.now(), focus) {
		defer m.mu.Unlock()
		return m.statusLocked(m.now())
	}
	missingID := m.uid == ""
	m.mu.Unlock()
	// 旧会话没有账号编号，只有账号服务能补齐它。
	if missingID {
		m.accounts.Status(ctx)
	}
	_ = m.request(ctx, nil, "")
	return m.Status()
}

func (m *Manager) Activate(ctx context.Context, key string) (Status, error) {
	if m.key == nil {
		return Status{State: "off"}, nil
	}
	// 排队等待核对时可能切换账号，激活码不能绑定到后登录的用户。
	uid := m.accounts.UID()
	m.exchange.Lock()
	defer m.exchange.Unlock()
	if err := m.request(ctx, &key, uid); err != nil {
		return Status{}, err
	}
	return m.Status(), nil
}

func (m *Manager) request(ctx context.Context, key *string, expectedUID string) error {
	if m.deviceUnsaved {
		return &account.Error{Status: 500, Code: "storage_error", Message: deviceProblem}
	}
	m.mu.Lock()
	m.syncLocked()
	uid := m.uid
	if key != nil && uid != expectedUID {
		m.mu.Unlock()
		return &account.Error{Status: 403, Code: "sign_in_required", Message: "账号已切换，请重新提交"}
	}
	if uid == "" {
		m.retryAt = m.now().Add(retryCheck)
		m.mu.Unlock()
		return unavailable()
	}
	path := "/v1/license/check"
	payload := map[string]any{"device": m.device}
	if key == nil {
		if days := m.saved.Usage.recent(m.now()); len(days) != 0 {
			payload["usage"] = days
		}
		_ = m.flushLocked()
	} else {
		path = "/v1/license/activate"
		payload["key"] = *key
	}
	m.mu.Unlock()
	data, err := m.accounts.Authorized(ctx, uid, "POST", path, payload)
	// 本机时钟偏差可能让某天的数据超出上传窗口，仍需核对许可是否已被收回。
	var problem *account.Error
	if payload["usage"] != nil && errors.As(err, &problem) && problem.Code == "bad_request" {
		delete(payload, "usage")
		data, err = m.accounts.Authorized(ctx, uid, "POST", path, payload)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncLocked()
	if m.uid != uid {
		return &account.Error{Status: 403, Code: "sign_in_required", Message: "请重新登录"}
	}
	now := m.now()
	if err == nil {
		if m.accept(data, now, key != nil) == nil {
			return nil
		}
		err = unavailable()
	}
	// 代理错误页、旧 Worker 和网络中断都不能证明许可被收回。
	if key == nil {
		m.retryAt = now.Add(retryCheck)
	}
	return err
}

func (m *Manager) Admin(ctx context.Context, method, path string, body any) (json.RawMessage, error) {
	uid := m.accounts.UID()
	if uid == "" || !m.Status().Owner || m.accounts.UID() != uid {
		return nil, &account.Error{Status: 403, Code: "owner_required", Message: "只有终极管理员可以操作"}
	}
	return m.accounts.Authorized(ctx, uid, method, path, body)
}

func (m *Manager) Focus() {
	if m.key != nil {
		select {
		case m.wake <- struct{}{}:
		default:
		}
	}
}

// 采样与联网分开运行，核对超时不应中断使用时长统计。
func (m *Manager) Run(activity func() Activity, syncService func()) func() {
	if m.key == nil {
		return func() {}
	}
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	wg.Go(func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for n := 1; ; n++ {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.Sync()
				if activity != nil && m.accounts.SignedIn() {
					m.Observe(activity())
				}
				if n%60 == 0 {
					_ = m.Flush()
				}
				syncService()
			}
		}
	})
	wg.Go(func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			focus := false
			select {
			case <-ctx.Done():
				return
			case <-m.wake:
				focus = true
			case <-ticker.C:
			}
			m.Check(ctx, focus)
			syncService()
		}
	})
	m.Focus()
	return func() {
		cancel()
		wg.Wait()
		_ = m.Flush()
	}
}
