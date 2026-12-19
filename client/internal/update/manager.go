// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"context"
	"errors"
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
	mu        sync.Mutex
	ctx       context.Context
	stop      context.CancelFunc
	pending   sync.WaitGroup
	source    source
	dir       string
	status    Status
	checked   time.Time
	path, sum string
	cancel    context.CancelFunc
	start     func(path, want string) error
	notes     func(url string)
	notesAt   time.Time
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
				m.Action("check")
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
		m.action("check")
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
		switch state {
		case "idle", "none", "available", "ready", "error":
			m.status.State = "checking"
			m.status.During, m.status.Message = "", ""
			m.checked = time.Now()
			m.pending.Go(m.check)
		}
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
			m.status.State = "applying"
			m.pending.Go(m.apply)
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

func (m *Manager) check() {
	v, err := m.source.latest(m.ctx)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.checked = time.Now()
	switch {
	case err != nil:
		m.fail("check", err)
	case !newer(v, m.status.Current):
		m.reset("none", "")
	case v == m.status.Version && m.path != "":
		m.status.State = "ready"
	default:
		m.reset("available", v)
	}
}

func (m *Manager) beginDownload(version string) {
	m.reset("downloading", version)
	ctx, cancel := context.WithCancel(m.ctx)
	m.cancel = cancel
	m.pending.Go(func() {
		defer cancel()
		if err := m.download(ctx); err != nil {
			m.mu.Lock()
			defer m.mu.Unlock()
			if ctx.Err() == nil {
				m.fail("download", err)
			}
		}
	})
}

var errChanged = errors.New("该版本已不再发布，请重新检查更新。")

func (m *Manager) download(ctx context.Context) error {
	// 用户看到的版本可能已过期，下载前和校验后各检查一次。
	v, err := m.source.latest(ctx)
	if err != nil {
		return err
	}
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
		if !newer(v, m.status.Current) || newer(m.status.Version, v) {
			m.mu.Unlock()
			return errChanged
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
		next, err := m.source.latest(ctx)
		if err != nil || next != v {
			os.Remove(path)
			if err != nil {
				return err
			}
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

func (m *Manager) apply() {
	v, err := m.source.latest(m.ctx)
	m.mu.Lock()
	if err == nil && newer(v, m.status.Version) {
		// 下载期间用户可能已恢复输入。换包后仍要由用户确认重启。
		m.beginDownload(v)
		m.mu.Unlock()
		return
	}
	path, want := m.path, m.sum
	if err == nil && v != m.status.Version {
		err = errChanged
	}
	m.mu.Unlock()
	if err == nil {
		var current string
		current, err = m.source.checksum(m.ctx, v)
		if err == nil && current != want {
			err = errHash
		}
	}
	if err == nil && m.ctx.Err() == nil {
		err = m.start(path, want)
	}
	if err != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.fail("apply", err)
	}
}
