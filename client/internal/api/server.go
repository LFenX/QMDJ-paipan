package api

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
)

type Server struct {
	server   *http.Server
	host     string
	token    string
	version  string
	platform string
	accounts *account.Client
	refresh  accountRefresh
	updates  *update.Manager
	service  *chartapi.Service
	license  *license.Manager
	assets   http.Handler
	now      func() time.Time
}

type Option func(*Server)

func WithPlatform(platform string) Option {
	return func(s *Server) {
		// 安卓引擎也以 Linux 目标编译，只能由启动方指定宿主平台。
		if platform == "windows" || platform == "android" {
			s.platform = platform
		}
	}
}

func WithService(service *chartapi.Service) Option {
	return func(s *Server) { s.service = service }
}

func WithLicense(m *license.Manager) Option {
	return func(s *Server) { s.license = m }
}

func (s *Server) syncSession() {
	if s.license != nil {
		s.license.Sync()
	}
	if s.service != nil {
		s.service.Sync()
	}
}

type accountRefresh struct {
	sync.Mutex
	cancel context.CancelFunc
	done   chan struct{}
	closed bool
}

func (f *accountRefresh) stop() {
	f.Lock()
	f.closed = true
	done := f.done
	if f.cancel != nil {
		f.cancel()
	}
	f.Unlock()
	if done != nil {
		<-done
	}
}

func (s *Server) accountState(ctx context.Context) account.State {
	local := s.accounts.Local()
	if !local.SignedIn {
		return local
	}
	if !local.Remember {
		defer s.syncSession()
		return s.accounts.Status(ctx)
	}
	f := &s.refresh
	f.Lock()
	defer f.Unlock()
	if f.closed || f.cancel != nil {
		return local
	}
	// 窗口收到本机状态后本次 HTTP 请求就结束了，核对只随服务关闭而取消。
	work, cancel := context.WithCancel(context.Background())
	f.cancel = cancel
	f.done = make(chan struct{})
	go func() {
		defer cancel()
		s.accounts.Status(work)
		s.syncSession()
		f.Lock()
		f.cancel = nil
		close(f.done)
		f.Unlock()
	}()
	return local
}

func Start(version string, accounts *account.Client, assets http.Handler, updates *update.Manager, options ...Option) (*Server, error) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	var key [32]byte
	rand.Read(key[:])
	s := &Server{
		host: ln.Addr().String(), token: base64.RawURLEncoding.EncodeToString(key[:]),
		version: version, platform: "windows", accounts: accounts, assets: assets, updates: updates, now: time.Now,
	}
	for _, option := range options {
		option(s)
	}
	s.syncSession()
	s.server = &http.Server{
		Handler: s, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10,
		ErrorLog: log.New(io.Discard, "", 0),
	}
	go s.server.Serve(ln)
	return s, nil
}

func (s *Server) StartURL() string {
	return "http://" + s.host + "/#token=" + s.token
}

func (s *Server) Close() error {
	s.refresh.stop()
	if s.service != nil {
		s.service.Close()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := s.server.Shutdown(ctx); err != nil {
		return s.server.Close()
	}
	return nil
}

func write(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func reject(w http.ResponseWriter, status int, code, message string) {
	write(w, status, map[string]any{"error": account.Error{Code: code, Message: message}})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'")
	origins := r.Header.Values("Origin")
	// 同源 GET 通常没有 Origin。写请求必须由本窗口页面发起。
	if r.Host != s.host || len(origins) > 1 || (len(origins) == 1 && origins[0] != "http://"+s.host) ||
		(r.Method == http.MethodPost && len(origins) == 0) {
		reject(w, 400, "bad_request", "请求来源不正确")
		return
	}
	if r.URL.Path != "/api" && !strings.HasPrefix(r.URL.Path, "/api/") {
		s.assets.ServeHTTP(w, r)
		return
	}
	if len(r.Header.Values("Authorization")) != 1 ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.token)) != 1 {
		reject(w, 401, "bad_token", "请重新打开程序")
		return
	}
	result, err := s.route(w, r)
	if err == nil {
		if _, chart := chartFields[r.URL.Path]; chart && s.license != nil {
			s.license.RecordChart()
		}
		write(w, 200, result)
		return
	}
	var input *paipan.InputError
	var problem *account.Error
	switch {
	case errors.As(err, &input):
		reject(w, chartapi.StatusCode(input.Code), input.Code, input.Message)
	case errors.As(err, &problem):
		if problem.RetryAfter > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(problem.RetryAfter))
		}
		write(w, problem.Status, map[string]any{"error": problem})
	default:
		reject(w, 400, "bad_request", "请求参数有误")
	}
}

func (s *Server) route(w http.ResponseWriter, r *http.Request) (any, error) {
	if r.URL.Path == "/api/official" || strings.HasPrefix(r.URL.Path, "/api/official/") {
		defer s.syncSession()
		return s.officialRoute(w, r)
	}
	if r.URL.Path == "/api/license" || r.URL.Path == "/api/license/activate" || strings.HasPrefix(r.URL.Path, "/api/admin/") {
		defer s.syncSession()
		return s.licenseRoute(w, r)
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /api/service", "POST /api/service/start", "POST /api/service/stop", "POST /api/service/open", "POST /api/service/concurrency":
		if s.service == nil {
			break
		}
		if r.Method == http.MethodGet {
			return s.service.Action("status", nil)
		}
		action := strings.TrimPrefix(r.URL.Path, "/api/service/")
		if action == "concurrency" {
			var in struct {
				Concurrency int `json:"concurrency"`
			}
			if err := decode(w, r, &in, fields{required: "concurrency"}); err != nil {
				return s.service.Action(action, nil)
			}
			return s.service.Action(action, &in.Concurrency)
		}
		var in struct {
			Port *int `json:"port"`
		}
		if action == "start" {
			if err := decode(w, r, &in, fields{optional: "port"}); err != nil {
				return nil, &account.Error{Status: 400, Code: "invalid_port", Message: "端口必须是 1024 到 65535 的整数"}
			}
		} else if err := decode(w, r, &in, fields{}); err != nil {
			return nil, err
		}
		return s.service.Action(action, in.Port)
	case "GET /api/update":
		return s.updates.Status(), nil
	case "POST /api/update/check", "POST /api/update/download", "POST /api/update/cancel", "POST /api/update/apply", "POST /api/update/notes":
		if err := decode(w, r, &struct{}{}, fields{}); err != nil {
			return nil, err
		}
		return s.updates.Action(strings.TrimPrefix(r.URL.Path, "/api/update/")), nil
	case "GET /api/app":
		return map[string]any{"version": s.version, "platform": s.platform, "account_service_configured": s.accounts.Configured()}, nil
	case "GET /api/account":
		return s.accountState(r.Context()), nil
	case "POST /api/account/avatar":
		if !s.accounts.SignedIn() {
			return nil, &account.Error{Status: 403, Code: "sign_in_required", Message: "请先登录"}
		}
		// 头像只在本机使用，不放进发送给账号服务的表单。
		var in struct {
			Avatar string `json:"avatar"`
		}
		if err := decode(w, r, &in, fields{required: "avatar"}); err != nil {
			return nil, &account.Error{Status: 400, Code: "invalid_avatar", Message: "请重新选择内置头像或不超过 64 KB 的图片。"}
		}
		return s.accounts.SetAvatar(in.Avatar)
	case "GET /api/calendar/lunar-year":
		year, err := strconv.Atoi(r.URL.Query().Get("year"))
		if err != nil {
			return nil, badRequest("年份必须是整数")
		}
		return paipan.LunarYear(year)
	case "GET /api/calendar/now":
		return paipan.InputsAt(s.now())
	}
	if r.Method == http.MethodPost {
		if fields, ok := accountFields[r.URL.Path]; ok {
			var form account.Form
			if err := decode(w, r, &form, fields); err != nil {
				return nil, err
			}
			defer s.syncSession()
			return s.accounts.Submit(r.Context(), strings.TrimPrefix(r.URL.Path, "/api/account/"), form)
		}
		if fields, ok := chartFields[r.URL.Path]; ok {
			if !s.accounts.SignedIn() {
				return nil, &account.Error{Status: 403, Code: "sign_in_required", Message: "请先登录"}
			}
			if s.license != nil && s.license.Access() != "" {
				return nil, &account.Error{Status: 403, Code: "license_required", Message: "请先激活客户端"}
			}
			switch r.URL.Path {
			case "/api/paipan/solar":
				var in paipan.SolarInput
				if err := decode(w, r, &in, fields); err != nil {
					return nil, err
				}
				return paipan.Solar(in)
			case "/api/paipan/lunar":
				var in paipan.LunarInput
				if err := decode(w, r, &in, fields); err != nil {
					return nil, err
				}
				return paipan.Lunar(in)
			case "/api/paipan/ganzhi":
				var in paipan.GanzhiInput
				if err := decode(w, r, &in, fields); err != nil {
					return nil, err
				}
				return paipan.Ganzhi(in)
			}
		}
	}
	return nil, &account.Error{Status: 404, Code: "not_found", Message: "没有这个接口"}
}
