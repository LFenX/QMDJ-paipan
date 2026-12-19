// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package license

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

type Status struct {
	State   string `json:"state"`
	Owner   bool   `json:"owner"`
	Label   string `json:"label"`
	Expires int64  `json:"expires_at"`
	Tail    string `json:"tail"`
	Problem string `json:"problem"`
	Usage   Usage  `json:"usage"`
}

type device struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	OS      string `json:"os"`
	Version string `json:"version"`
}

type record struct {
	Device  string `json:"device,omitempty"`
	Token   string `json:"token,omitempty"`
	Tail    string `json:"tail,omitempty"`
	State   string `json:"state"`
	Problem string `json:"problem,omitempty"`
	Checked int64  `json:"checked"`
	Latest  int64  `json:"latest"`
	Usage   ledger `json:"usage"`
}

type Config struct {
	Mode, PublicKey, OS, Version string
	Store                        func(name string) account.Store
	Now                          func() time.Time
}

type Accounts interface {
	SignedIn() bool
	UID() string
	Status(context.Context) account.State
	Authorized(context.Context, string, string, string, any) (json.RawMessage, error)
}

type Manager struct {
	accounts      Accounts
	config        Config
	key           ed25519.PublicKey
	device        device
	deviceUnsaved bool
	now           func() time.Time
	wake          chan struct{}
	// 网络请求单独排队，断网时不阻塞排盘、退出和前台计时。
	exchange    sync.Mutex
	mu          sync.Mutex
	uid         string
	signedIn    bool
	store       account.Store
	saved       record
	claims      claims
	timer       timer
	retryAt     time.Time
	writeFailed bool
}

var deviceFormat = regexp.MustCompile(`^dev-[\w-]{1,96}$`)

const deviceProblem = "无法保存本机设备编号，暂时不能激活。请检查存储空间和写入权限后重新打开程序。"

// 旧版只在 dev- 后追加随机字母和数字。新前缀与编号一起写入，即使此时退出，
// 下次仍能识别尚未迁移、又没有签名许可可供判断的旧账号记录。
const newDevicePrefix = "dev-2-"

func loadDeviceID(file account.Store) (id string, saved bool) {
	// 系统解密服务可能暂时不可用，直接换编号会多占一个设备名额。
	for range 2 {
		data, err := file.Load()
		if err == nil && deviceFormat.Match(data) {
			return string(data), true
		}
	}
	id = newDevicePrefix + rand.Text()
	return id, file.Save([]byte(id)) == nil
}

func New(accounts Accounts, cfg Config) (*Manager, error) {
	m := &Manager{accounts: accounts, config: cfg, now: time.Now, wake: make(chan struct{}, 1)}
	if cfg.Now != nil {
		m.now = cfg.Now
	}
	if cfg.Mode == "" || cfg.Mode == "off" {
		return m, nil
	}
	if cfg.Mode != "enforce" || cfg.Store == nil {
		return nil, errors.New("激活配置无效")
	}
	key, err := publicKey(cfg.PublicKey)
	if err != nil {
		return nil, err
	}
	m.key = key
	name := map[string]string{"windows": "Windows 电脑", "android": "安卓手机"}[cfg.OS]
	if name == "" {
		return nil, errors.New("不支持此设备")
	}
	id, saved := loadDeviceID(cfg.Store("device.dat"))
	m.device = device{ID: id, OS: cfg.OS, Version: cfg.Version, Name: name}
	m.deviceUnsaved = !saved
	m.Sync()
	return m, nil
}

func ValidPublicKey(text string) bool {
	_, err := publicKey(text)
	return err == nil
}

func (m *Manager) Sync() {
	if m.key == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncLocked()
}

func (m *Manager) syncLocked() {
	uid, signedIn := m.accounts.UID(), m.accounts.SignedIn()
	if uid == m.uid && signedIn == m.signedIn {
		return
	}
	_ = m.flushLocked()
	m.uid, m.signedIn = uid, signedIn
	m.timer, m.claims, m.retryAt = timer{}, claims{}, time.Time{}
	m.saved, m.store, m.writeFailed = record{State: "missing"}, nil, false
	if uid == "" || !signedIn {
		return
	}
	store := m.config.Store(fmt.Sprintf("%x.dat", sha256.Sum256([]byte(uid))))
	// 临时编号仅可查看本机时长，不能覆盖原设备的许可和使用记录。
	if !m.deviceUnsaved {
		m.store = store
	}
	data, err := store.Load()
	defer clear(data)
	if err != nil || len(data) == 0 {
		return
	}
	var r record
	if json.Unmarshal(data, &r) != nil {
		return
	}
	if m.deviceUnsaved {
		m.saved.Usage = r.Usage
		return
	}
	c, verifyErr := verify(r.Token, uid, m.device.ID, m.key)
	changed := r.Device != "" && r.Device != m.device.ID
	if r.Device == "" && verifyErr != nil {
		changed = strings.HasPrefix(m.device.ID, newDevicePrefix)
	}
	if changed || verifyErr == errOtherDevice {
		m.saved.Usage = r.Usage.forNewDevice(m.now())
		return
	}
	m.saved = r
	if r.Token != "" {
		if verifyErr == nil && r.Checked > 0 {
			m.claims = c
			return
		}
		m.saved.Token, m.saved.Tail, m.saved.Checked = "", "", 0
		m.saved.State, m.saved.Problem = "missing", ""
	}
	if m.saved.State != "revoked" && m.saved.State != "expired" && m.saved.State != "missing" {
		m.saved.State, m.saved.Checked = "missing", 0
	}
}

func (m *Manager) flushLocked() error {
	if m.store == nil {
		return nil
	}
	m.saved.Device = m.device.ID
	m.saved.Latest = max(m.saved.Latest, m.now().UnixMilli())
	data, err := json.Marshal(m.saved)
	defer clear(data)
	if err == nil {
		err = m.store.Save(data)
	}
	m.writeFailed = err != nil
	if err != nil {
		return errors.New("无法保存本机许可和使用时长")
	}
	return nil
}

func (m *Manager) Flush() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.flushLocked()
}

func (m *Manager) statusLocked(now time.Time) Status {
	if m.key == nil {
		return Status{State: "off"}
	}
	if m.deviceUnsaved {
		return Status{State: "missing", Problem: deviceProblem, Usage: m.saved.Usage.summary(now)}
	}
	r := &m.saved
	stamp := now.UnixMilli()
	r.Latest = max(r.Latest, stamp)
	st := Status{State: r.State, Problem: r.Problem, Usage: r.Usage.summary(now)}
	if st.State == "" {
		st.State = "missing"
	}
	if c := m.claims; c.Key != "" {
		// 联网核对校正慢钟。其后再回拨时，仍需与最近见过的本机时间比较。
		offset := max(int64(0), c.Issued-r.Checked)
		st.State = c.state(stamp+offset, r.Latest+offset)
		st.Expires, st.Label = c.Expires, c.Label
		if st.State == "active" {
			st.Owner = c.Key == "owner"
			st.Tail = r.Tail
		}
	}
	if !m.retryAt.IsZero() || m.uid == "" {
		st.Problem = "暂时连不上激活服务"
	}
	if st.State == "stale" {
		st.Problem = "请联网核对许可后继续使用"
	}
	if m.writeFailed {
		st.Problem = "无法保存本机许可和使用时长"
	}
	return st
}

func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.key != nil {
		m.syncLocked()
	}
	return m.statusLocked(m.now())
}

func (m *Manager) Access() string {
	if !m.accounts.SignedIn() {
		return "sign_in_required"
	}
	if m.key != nil && m.Status().State != "active" {
		return "license_required"
	}
	return ""
}

func (m *Manager) Observe(a Activity) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.store != nil && m.uid == m.accounts.UID() {
		now := m.now()
		m.saved.Latest = max(m.saved.Latest, now.UnixMilli())
		m.timer.observe(&m.saved.Usage, now, a)
	}
}

func (m *Manager) count(api bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.store == nil || m.uid != m.accounts.UID() {
		return
	}
	row := m.saved.Usage.row(m.now())
	if api {
		row.Calls = min(maxCount, row.Calls+1)
	} else {
		row.Charts = min(maxCount, row.Charts+1)
	}
}
func (m *Manager) RecordChart() { m.count(false) }
func (m *Manager) RecordAPI()   { m.count(true) }
