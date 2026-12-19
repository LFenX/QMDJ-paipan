// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

type Status struct {
	State     string `json:"state"`
	During    string `json:"during"`
	Message   string `json:"message"`
	Current   string `json:"current"`
	Version   string `json:"version"`
	Size      int64  `json:"size"`
	Done      int64  `json:"done"`
	CheckedAt int64  `json:"checked_at"`
}

type Manager struct {
	mu            sync.Mutex
	ctx           context.Context
	stop          context.CancelFunc
	pending       sync.WaitGroup
	source        source
	dir           string
	status        Status
	checked       time.Time
	ready         installer
	failedVersion string
	applyAfter    bool
	prepare       func() (func(), error)
	cancel        context.CancelFunc
	cancelCheck   context.CancelFunc
	validate      func(path string) error
	start         func(path string) error
	notes         func(url string)
	notesAt       time.Time
}

func New(current, dir string, exit func()) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	current = strings.TrimPrefix(current, "v")
	state := "idle"
	if !stable.MatchString(current) {
		state = "dev"
	}
	return &Manager{ctx: ctx, stop: cancel, source: newSource(), dir: dir, status: Status{State: state, Current: current},
		notes: openNotes, start: func(path string) error {
			if err := launch(path); err != nil {
				return err
			}
			exit()
			return nil
		}}
}

// NewAndroid 使用安卓系统网络和安装界面，下载、校验、缓存及重试仍由 Manager 处理。
func NewAndroid(current, dir string, validate, install func(string) error, notes func(string)) *Manager {
	m := New(current, dir, func() {})
	m.source.pkg = androidPackage
	m.source.client.Transport = http.DefaultTransport
	m.notes = notes
	m.validate = validate
	m.start = func(path string) error {
		if err := install(path); err != nil {
			return err
		}
		// 交给系统后仍可能取消，保留已验证文件供用户再次安装。
		m.mu.Lock()
		m.showReady()
		m.mu.Unlock()
		return nil
	}
	return m
}

// BeforeInstall 在校验通过后才收尾，启动失败时用返回的函数恢复服务。
func (m *Manager) BeforeInstall(prepare func() (resume func(), err error)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.prepare = prepare
}

func (m *Manager) Run() {
	if m.Status().State == "dev" {
		return
	}
	m.pending.Go(func() {
		m.source.pkg.prune(m.ctx, m.dir, m.Status().Current)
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
			m.stopCheck()
			m.applyAfter = false
			if m.ready.path != "" {
				m.showReady()
			} else {
				m.reset("available", m.status.Version)
			}
		}
	case "download":
		if state == "available" || (state == "error" && (m.status.During == "download" || m.status.During == "apply")) {
			m.beginDownload(m.status.Version, false)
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
	m.status = Status{State: state, Current: m.status.Current, Version: version, CheckedAt: m.status.CheckedAt}
}

func (m *Manager) showReady() {
	m.reset("ready", m.ready.version)
	m.status.Done, m.status.Size = m.ready.size, m.ready.size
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

// 失败也应限制自动重试频率，但设置页只显示成功查询的时间。
func (m *Manager) recordCheck(err error) {
	m.checked = time.Now()
	if err == nil {
		m.status.CheckedAt = m.checked.UnixMilli()
	}
}

func (m *Manager) check(background bool) {
	if m.ctx.Err() != nil || m.cancelCheck != nil {
		return
	}
	before := m.status
	switch before.State {
	case "idle", "none", "available", "ready", "error":
	case "downloading":
		if !background {
			return
		}
	default:
		return
	}
	// 切回窗口经常是为了点击下载或重启，刷新期间仍要接受这些操作。
	if !background || before.Version == "" {
		m.status.State = "checking"
		m.status.During, m.status.Message = "", ""
	}
	ctx, cancel := context.WithCancel(m.ctx)
	m.cancelCheck = cancel
	m.pending.Go(func() {
		defer cancel()
		v, size, err := m.source.lookup(ctx, before.Current)
		var cached installer
		auto := before.State == "downloading" || before.State == "ready"
		refresh := before.State == "available" && v == before.Version
		offer := before.Version == "" || newer(v, before.Version) || refresh
		if err == nil && !auto && offer && newer(v, before.Current) {
			cached, size = m.inspect(ctx, v, size)
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if ctx.Err() != nil {
			return
		}
		m.cancelCheck = nil
		if m.status.State == "checking" {
			m.status = before
		}
		m.recordCheck(err)
		if err != nil {
			if before.Version == "" {
				m.fail("check", err)
			}
			return
		}
		// 后台查询期间下载本身也可能已经换版，不能把新进度退回旧版本。
		if m.status.Version != "" && !newer(v, m.status.Version) && !refresh {
			return
		}
		switch {
		case !newer(v, before.Current):
			m.reset("none", "")
		case auto:
			m.beginDownload(v, m.applyAfter)
		case cached.path != "":
			m.ready = cached
			m.showReady()
		case refresh && size == 0:
			return
		default:
			m.reset("available", v)
			m.status.Size = size
		}
	})
}

func (m *Manager) inspect(ctx context.Context, v string, size int64) (installer, int64) {
	if paths := m.source.pkg.candidates(m.dir, v); len(paths) > 0 {
		// 本地文件名不是可信来源，重开后必须重新取得 GitHub 校验值。
		if sum, err := m.source.checksum(ctx, v); err == nil {
			if cached := reuse(ctx, paths, v, sum); cached.path != "" && m.validatePackage(cached) == nil {
				return cached, cached.size
			}
		}
	}
	if m.source.pkg == windowsPackage {
		size = m.source.size(ctx, v)
	}
	return installer{}, size
}

func (m *Manager) validatePackage(pkg installer) error {
	if m.validate != nil {
		if err := m.validate(pkg.path); err != nil {
			// 摘要正确也可能由不同的发布者签名，不能展示为已就绪或再次复用。
			os.Remove(pkg.path)
			return err
		}
	}
	return nil
}

func (m *Manager) beginDownload(version string, applyAfter bool) {
	m.stopCheck()
	if m.cancel != nil {
		m.cancel()
	}
	m.reset("downloading", version)
	m.applyAfter = applyAfter
	ctx, cancel := context.WithCancel(m.ctx)
	m.cancel = cancel
	m.pending.Go(func() {
		defer cancel()
		if err := m.download(ctx, version); err != nil {
			m.mu.Lock()
			defer m.mu.Unlock()
			if ctx.Err() != nil {
				return
			}
			m.stopCheck()
			m.applyAfter = false
			if m.ready.path != "" {
				m.failedVersion = m.status.Version
				m.showReady()
			} else {
				m.fail("download", err)
			}
		}
	})
}

func (m *Manager) preferNewer(ctx context.Context, known string) string {
	// 查询只用于跳过中间版本，网络不稳定时仍可继续使用已知版本。
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	v, _, err := m.source.lookup(ctx, known)
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() == nil {
		m.recordCheck(err)
		if err == nil && newer(v, known) {
			return v
		}
	}
	return known
}

func (m *Manager) fetch(ctx context.Context, v string) (installer, error) {
	sum, err := m.source.checksum(ctx, v)
	if err != nil {
		return installer{}, err
	}
	if found := reuse(ctx, m.source.pkg.candidates(m.dir, v), v, sum); found.path != "" {
		return found, nil
	}
	var received int64
	progress := func(done, size int64) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if ctx.Err() == nil {
			received = done
			m.status.Done, m.status.Size = done, size
		}
	}
	path, err := m.source.download(ctx, m.dir, v, sum, progress)
	if err != nil {
		return installer{}, err
	}
	return installer{v, path, sum, received}, nil
}

func (m *Manager) download(ctx context.Context, known string) error {
	v := m.preferNewer(ctx, known)
	for ctx.Err() == nil {
		m.mu.Lock()
		if ctx.Err() != nil {
			m.mu.Unlock()
			return ctx.Err()
		}
		m.reset("downloading", v)
		m.mu.Unlock()
		pkg, err := m.fetch(ctx, v)
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := m.validatePackage(pkg); err != nil {
			return err
		}

		m.mu.Lock()
		if ctx.Err() != nil {
			m.mu.Unlock()
			return ctx.Err()
		}
		// 只有已通过校验的新包可以接替上一次的安装包。
		previous := m.ready
		m.ready = pkg
		m.failedVersion = ""
		m.mu.Unlock()
		if previous.path != "" && previous.path != pkg.path {
			os.Remove(previous.path)
		}

		if next := m.preferNewer(ctx, v); next != v {
			v = next
			continue
		}
		m.mu.Lock()
		if ctx.Err() != nil {
			m.mu.Unlock()
			return ctx.Err()
		}
		m.stopCheck()
		m.showReady()
		apply := m.applyAfter
		m.applyAfter = false
		if apply {
			m.status.State = "applying"
		}
		m.mu.Unlock()
		if apply {
			m.install()
		}
		return nil
	}
	return ctx.Err()
}

func (m *Manager) apply(version string) {
	v := m.preferNewer(m.ctx, version)
	m.mu.Lock()
	if m.ctx.Err() != nil {
		m.mu.Unlock()
		return
	}
	// 自动换版失败后，再点更新应能安装手中已校验的版本。
	if v != version && v != m.failedVersion {
		m.beginDownload(v, true)
		m.mu.Unlock()
		return
	}
	m.mu.Unlock()
	m.install()
}

func (m *Manager) install() {
	m.mu.Lock()
	pkg, prepare := m.ready, m.prepare
	m.mu.Unlock()
	err := verified(pkg.path, pkg.sum, func() error {
		if m.ctx.Err() != nil {
			return m.ctx.Err()
		}
		var resume func()
		var err error
		if prepare != nil {
			if resume, err = prepare(); err != nil {
				err = errors.New("无法保存使用记录，已停止更新。请稍后重试。")
			}
		}
		if err == nil {
			err = m.ctx.Err()
		}
		if err == nil {
			err = m.start(pkg.path)
		}
		if err != nil && resume != nil {
			resume()
		}
		return err
	})
	if err != nil && m.ctx.Err() == nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		if errors.Is(err, errHash) {
			os.Remove(pkg.path)
		}
		m.ready = installer{}
		m.fail("apply", err)
	}
}
