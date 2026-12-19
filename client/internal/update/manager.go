// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"context"
	"os"
	"strings"
	"sync"
	"time"
)

type Status struct {
	State   string `json:"state"`
	During  string `json:"during"`
	Message string `json:"message"`
	Current string `json:"current"`
	Version string `json:"version"`
	Size    int64  `json:"size"`
	Done    int64  `json:"done"`
}

type Manager struct {
	mu          sync.Mutex
	ctx         context.Context
	stop        context.CancelFunc
	pending     sync.WaitGroup
	source      source
	dir         string
	status      Status
	checked     time.Time
	path, sum   string
	cancel      context.CancelFunc
	cancelCheck context.CancelFunc
	start       func(path, want string) error
	notes       func(url string)
	notesAt     time.Time
}

func New(current, dir string, exit func()) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	current = strings.TrimPrefix(current, "v")
	state := "idle"
	if !stable.MatchString(current) {
		state = "dev"
	}
	return &Manager{ctx: ctx, stop: cancel, source: newSource(), dir: dir, status: Status{State: state, Current: current},
		notes: openNotes, start: func(path, want string) error {
			if err := launch(path, want); err != nil {
				return err
			}
			exit()
			return nil
		}}
}

func (m *Manager) Run() {
	if m.Status().State == "dev" {
		return
	}
	m.pending.Go(func() {
		prune(m.ctx, m.dir)
		m.Focus()
		ticker := time.NewTicker(20 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-m.ctx.Done():
				return
			case <-ticker.C:
				m.mu.Lock()
				m.check(true)
				m.mu.Unlock()
			}
		}
	})
}

func (m *Manager) Close() {
	m.mu.Lock()
	m.stop()
	m.mu.Unlock()
	m.pending.Wait()
}

func (m *Manager) Focus() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if time.Since(m.checked) > 10*time.Minute {
		m.check(true)
	}
}

func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status
}

func (m *Manager) Action(action string) Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.action(action)
	return m.status
}

func (m *Manager) action(action string) {
	state := m.status.State
	if m.ctx.Err() != nil || state == "dev" {
		return
	}
	switch action {
	case "notes":
		v := m.status.Version
		if v == "" {
			v = m.status.Current
		}
		if time.Since(m.notesAt) > time.Second {
			m.notesAt = time.Now()
			go m.notes(page(v))
		}
	case "check":
		m.check(false)
	case "cancel":
		if state == "downloading" {
			m.cancel()
			m.reset("available", m.status.Version)
		}
	case "download":
		if state == "available" || (state == "error" && (m.status.During == "download" || m.status.During == "apply")) {
			m.beginDownload(m.status.Version)
		}
	case "apply":
		if state == "ready" {
			m.stopCheck()
			m.status.State = "applying"
			current := m.status.Version
			m.pending.Go(func() { m.apply(current) })
		}
	}
}

func (m *Manager) reset(state, version string) {
	m.status = Status{State: state, Current: m.status.Current, Version: version}
	if m.path != "" {
		os.Remove(m.path)
	}
	m.path, m.sum = "", ""
}

func (m *Manager) fail(during string, err error) {
	v := m.status.Version
	if during == "check" {
		v = ""
	}
	m.reset("error", v)
	m.status.During, m.status.Message = during, err.Error()
}

func (m *Manager) stopCheck() {
	if m.cancelCheck != nil {
		m.cancelCheck()
		m.cancelCheck = nil
	}
}

func (m *Manager) check(background bool) {
	if m.ctx.Err() != nil || m.cancelCheck != nil {
		return
	}
	switch m.status.State {
	case "idle", "none", "available", "ready", "error":
	default:
		return
	}
	before := m.status
	// 切回窗口经常是为了点击下载或重启，刷新期间仍要接受这些操作。
	if !background || before.Version == "" {
		m.status.State = "checking"
		m.status.During, m.status.Message = "", ""
	}
	ctx, cancel := context.WithCancel(m.ctx)
	m.cancelCheck = cancel
	m.checked = time.Now()
	m.pending.Go(func() {
		defer cancel()
		v, err := m.source.latest(ctx)
		m.mu.Lock()
		defer m.mu.Unlock()
		// 点击操作已接管时，迟到的检查结果不能覆盖下载或安装状态。
		if ctx.Err() != nil {
			return
		}
		m.cancelCheck = nil
		m.checked = time.Now()
		switch {
		case before.Version != "" && (err != nil || !newer(v, before.Version)):
			m.status = before
		case err != nil:
			m.fail("check", err)
		case !newer(v, before.Current):
			m.reset("none", "")
		default:
			m.reset("available", v)
		}
	})
}

func (m *Manager) beginDownload(version string) {
	m.stopCheck()
	m.reset("downloading", version)
	ctx, cancel := context.WithCancel(m.ctx)
	m.cancel = cancel
	m.pending.Go(func() {
		defer cancel()
		if err := m.download(ctx, version); err != nil {
			m.mu.Lock()
			defer m.mu.Unlock()
			if ctx.Err() == nil {
				m.fail("download", err)
			}
		}
	})
}

func (m *Manager) download(ctx context.Context, known string) error {
	v := m.source.preferNewer(ctx, known)
	progress := func(done, size int64) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if ctx.Err() == nil {
			m.status.Done, m.status.Size = done, size
		}
	}
	for ctx.Err() == nil {
		m.mu.Lock()
		if ctx.Err() != nil {
			m.mu.Unlock()
			return ctx.Err()
		}
		m.reset("downloading", v)
		m.mu.Unlock()
		sum, err := m.source.checksum(ctx, v)
		if err != nil {
			return err
		}
		path, err := m.source.download(ctx, m.dir, v, sum, progress)
		if err != nil {
			return err
		}
		if next := m.source.preferNewer(ctx, v); next != v {
			os.Remove(path)
			v = next
			continue
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if ctx.Err() != nil {
			os.Remove(path)
			return ctx.Err()
		}
		m.status.State = "ready"
		m.path, m.sum = path, sum
		m.checked = time.Now()
		return nil
	}
	return ctx.Err()
}

func (m *Manager) apply(version string) {
	v := m.source.preferNewer(m.ctx, version)
	m.mu.Lock()
	if m.ctx.Err() != nil {
		m.mu.Unlock()
		return
	}
	if v != version {
		// 下载期间用户可能已恢复输入。换包后仍要由用户确认重启。
		m.beginDownload(v)
		m.mu.Unlock()
		return
	}
	// 下载前已从 GitHub 取得校验值，断网时也可锁定并复核本地文件。
	path, want := m.path, m.sum
	m.mu.Unlock()
	if err := m.start(path, want); err != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.fail("apply", err)
	}
}
