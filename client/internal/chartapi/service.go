package chartapi

import (
	"context"
	_ "embed"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/localconfig"
	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

//go:embed index.html
var page []byte

const OfficialURL = "https://qmdj.lfen.ink"

const (
	defaultConcurrency = 4
	maxConcurrency     = 256
)

func (s *Service) OpenOfficial() error {
	// 官方说明页不依赖本机监听器，也不能由窗口指定任意网址。
	if s == nil || s.open == nil || s.open(OfficialURL) != nil {
		return problem("open_failed", "无法打开浏览器，请复制服务地址访问")
	}
	return nil
}

type Status struct {
	Running     bool   `json:"running"`
	Port        int    `json:"port"`
	URL         string `json:"url"`
	Requests    int64  `json:"requests"`
	Error       string `json:"error"`
	Concurrency int    `json:"concurrency"`
	Cores       int    `json:"cores"`
}

type settings struct {
	Port        int  `json:"port"`
	Enabled     bool `json:"enabled"`
	Concurrency int  `json:"concurrency"`
}

type Service struct {
	mu                         sync.Mutex
	version, path              string
	access                     func() string
	open                       func(string) error
	config                     settings
	server                     *http.Server
	listener                   net.Listener
	cancel                     context.CancelFunc
	message                    string
	authorized, paused, closed bool
	requests                   int64
	record                     func()
	inFlight                   int
}

func (s *Service) OnSuccess(record func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.record = record
}

func (s *Service) finish(success bool) {
	s.mu.Lock()
	s.inFlight--
	if success {
		s.requests++
	}
	record := s.record
	s.mu.Unlock()
	if success && record != nil {
		record()
	}
}

func New(version, path string, access func() string, open func(string) error) *Service {
	s := &Service{version: version, path: path, access: access, open: open,
		config: settings{Port: 8765, Concurrency: defaultConcurrency}}
	// 新字段缺失或类型错误时仍要保留用户原来的端口和开关。
	var saved struct {
		Port        int             `json:"port"`
		Enabled     bool            `json:"enabled"`
		Concurrency json.RawMessage `json:"concurrency"`
	}
	if localconfig.Read(path, &saved) && validPort(saved.Port) {
		s.config.Port, s.config.Enabled = saved.Port, saved.Enabled
		var n int
		if json.Unmarshal(saved.Concurrency, &n) == nil && validConcurrency(n) {
			s.config.Concurrency = n
		}
	}
	return s
}

func validPort(port int) bool     { return port >= 1024 && port <= 65535 }
func validConcurrency(n int) bool { return n >= 1 && n <= maxConcurrency }

func (s *Service) save(cfg settings) error {
	if s.config == cfg {
		return nil
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".service-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if closeErr := tmp.Close(); err != nil {
		return err
	} else if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(tmp.Name(), s.path); err != nil {
		return err
	}
	s.config = cfg
	return nil
}

func (s *Service) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status()
}

func (s *Service) status() Status {
	st := Status{Port: s.config.Port, Running: s.server != nil, Requests: s.requests, Error: s.message,
		Concurrency: s.config.Concurrency, Cores: runtime.NumCPU()}
	if st.Running {
		st.URL = "http://" + s.server.Addr
	}
	return st
}

func (s *Service) Action(action string, value *int) (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := denied(s.access()); err != nil {
		return Status{}, err
	}
	if s.closed || s.paused {
		return Status{}, problem("busy", "正在更新，请稍后重试")
	}
	s.authorized = true
	switch action {
	case "start":
		dst := s.config.Port
		if value != nil {
			dst = *value
		}
		if !validPort(dst) {
			return Status{}, problem("invalid_port", "端口必须是 1024 到 65535 的整数")
		}
		if err := s.start(dst); err != nil {
			return Status{}, err
		}
	case "concurrency":
		if value == nil || !validConcurrency(*value) {
			return Status{}, problem("invalid_concurrency", "同时计算数必须是 1 到 256 的整数")
		}
		cfg := s.config
		cfg.Concurrency = *value
		if err := s.save(cfg); err != nil {
			return Status{}, problem("storage_error", "无法保存 API 服务设置")
		}
	case "stop":
		cfg := s.config
		cfg.Enabled = false
		if err := s.save(cfg); err != nil {
			return Status{}, problem("storage_error", "无法保存 API 服务设置")
		}
		s.stop()
		s.message = ""
	case "open":
		if s.server != nil && (s.open == nil || s.open(s.status().URL) != nil) {
			return Status{}, problem("open_failed", "无法打开浏览器，请复制服务地址访问")
		}
	case "status":
	default:
		return Status{}, problem("not_found", "没有这个接口")
	}
	return s.status(), nil
}

func (s *Service) options(port string) Options {
	return Options{
		Version: s.version, Origin: "http://127.0.0.1:" + port, Policy: PagePolicy,
		Pages: map[string]Page{"/": {Content: page, Summary: "离线使用说明"}},
		Validate: func(_ http.ResponseWriter, r *http.Request) error {
			if r.Host != "127.0.0.1:"+port && !strings.EqualFold(r.Host, "localhost:"+port) {
				return problem("invalid_host", "请使用本机地址和当前服务端口")
			}
			return nil
		},
		Begin: func(http.ResponseWriter, *http.Request, bool) (func(bool), error) {
			if err := denied(s.access()); err != nil {
				return nil, err
			}
			// 调低上限时已有请求自然结束，只限制新请求。
			s.mu.Lock()
			defer s.mu.Unlock()
			if n := s.config.Concurrency; s.inFlight >= n {
				hint := "可以在客户端的 API 服务面板里调高"
				if n == maxConcurrency {
					hint = "请减少同时发送的请求或稍后重试"
				}
				return nil, problem("busy", "同时计算的请求超过 "+strconv.Itoa(n)+" 个，"+hint)
			}
			s.inFlight++
			return s.finish, nil
		},
	}
}

func (s *Service) start(port int) *paipan.InputError {
	if s.server != nil && port == s.config.Port {
		return nil
	}
	number := strconv.Itoa(port)
	// 先绑定新端口并保存设置，失败时现有服务仍然可用。
	address := "127.0.0.1:" + number
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return problem("port_in_use", "端口 "+number+" 已被占用或不可用，请换一个端口")
	}
	cfg := s.config
	cfg.Port, cfg.Enabled = port, true
	if err = s.save(cfg); err != nil {
		listener.Close()
		return problem("storage_error", "无法保存 API 服务设置")
	}
	s.stop()
	s.message = ""
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	server := &http.Server{
		Addr: address, Handler: NewHandler(s.options(number)),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 45 * time.Second,
		IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10,
		ErrorLog:    log.New(io.Discard, "", 0),
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	s.server = server
	s.listener = listener
	go func() {
		err := server.Serve(listener)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.server == server && err != http.ErrServerClosed {
			s.stop()
			s.message = "API 服务已中断，请重新开启"
		}
	}()
	return nil
}

func (s *Service) stop() {
	if s.server != nil {
		s.cancel()
		// 快速开关时 Serve 可能尚未接管监听器，先确保端口立即释放。
		s.listener.Close()
		s.server.Close()
		s.server = nil
	}
}

// 登录状态变化只暂停或恢复监听，开关只由用户修改。
func (s *Service) Sync() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.paused {
		return
	}
	allowed := s.access() == ""
	if allowed == s.authorized {
		return
	}
	s.authorized = allowed
	if !allowed {
		s.stop()
		return
	}
	if s.config.Enabled {
		if err := s.start(s.config.Port); err != nil {
			s.message = err.Message
		}
	}
}

func (s *Service) Pause() (func(), error) {
	s.mu.Lock()
	s.paused = true
	s.authorized = false
	s.stop()
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		s.paused = false
		s.mu.Unlock()
		s.Sync()
	}, nil
}

func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	s.stop()
}
