package chartapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

const maxBody = 1 << 20

const PagePolicy = "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

type Page struct {
	Content       []byte
	Summary, ETag string
}

type Options struct {
	Version, Origin string
	Pages           map[string]Page
	PublicGET       map[string]http.HandlerFunc
	Policy          string
	Bearer          bool
	Validate        func(http.ResponseWriter, *http.Request) error
	// 只在写完响应后计数。出错、取消或提前返回仍需归还并发名额。
	Begin func(w http.ResponseWriter, r *http.Request, public bool) (finish func(success bool), err error)
}

type handler struct {
	Options
	routes map[string]route
	now    func() time.Time
}

func NewHandler(options Options) http.Handler {
	catalog := maps.Clone(routes)
	for path, p := range options.Pages {
		catalog[path] = route{summary: p.Summary}
	}
	return &handler{Options: options, routes: catalog, now: time.Now}
}

func problem(code, message string) *paipan.InputError {
	return &paipan.InputError{Code: code, Message: message}
}
func bad(message string) *paipan.InputError { return problem("bad_request", message) }

func denied(code string) *paipan.InputError {
	switch code {
	case "":
		return nil
	case "license_required":
		return problem(code, "请先激活客户端")
	default:
		return problem("sign_in_required", "请先登录")
	}
}

func StatusCode(code string) int {
	switch code {
	case "invalid_api_key":
		return 401
	case "invalid_host", "sign_in_required", "license_required":
		return 403
	case "not_found":
		return 404
	case "method_not_allowed":
		return 405
	case "port_in_use":
		return 409
	case "body_too_large":
		return 413
	case "busy", "rate_limited":
		return 429
	case "auth_unavailable":
		return 503
	case "storage_error", "open_failed":
		return 500
	}
	return 400
}

func reject(w http.ResponseWriter, err error) {
	var input *paipan.InputError
	if !errors.As(err, &input) {
		input = bad("请求参数有误")
	}
	w.WriteHeader(StatusCode(input.Code))
	_ = json.NewEncoder(w).Encode(map[string]any{"error": input})
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	header := w.Header()
	header.Set("Content-Type", "application/json; charset=utf-8")
	header.Set("Cache-Control", "no-store")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Referrer-Policy", "no-referrer")
	path := r.URL.Path
	publicGET := h.PublicGET[path]
	if publicGET != nil {
		r.Pattern = path
	}
	if h.Bearer {
		header.Set("Access-Control-Allow-Origin", "*")
		header.Set("Access-Control-Expose-Headers", "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After")
	}
	if err := h.Validate(w, r); err != nil {
		reject(w, err)
		return
	}
	// 文档站的公开资源也要检查地址，不加入计算接口目录。
	if publicGET != nil {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			header.Set("Allow", "GET, HEAD")
			reject(w, problem("method_not_allowed", "不支持这种请求方式"))
			return
		}
		publicGET(w, r)
		return
	}
	if !h.Bearer && (strings.HasPrefix(path, "/v1/") || path == "/health" || path == "/openapi.json") {
		header.Set("Access-Control-Allow-Origin", "*")
	}
	route, ok := h.routes[path]
	if !ok {
		reject(w, problem("not_found", "没有这个接口"))
		return
	}
	r.Pattern = path
	cacheable := h.Pages[path].ETag != ""
	methods := "GET, POST, OPTIONS"
	if route.postOnly {
		methods = "POST, OPTIONS"
	} else if cacheable {
		methods = "GET, HEAD, POST, OPTIONS"
	}
	if r.Method == http.MethodOptions {
		header.Set("Allow", methods)
		if h.Bearer || path != "/" {
			header.Set("Access-Control-Allow-Methods", methods)
			if h.Bearer {
				header.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			} else {
				header.Set("Access-Control-Allow-Headers", "Content-Type")
				if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
					header.Set("Access-Control-Allow-Private-Network", "true")
				}
			}
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost && (r.Method != http.MethodGet || route.postOnly) && !(cacheable && r.Method == http.MethodHead) {
		header.Set("Allow", methods)
		reject(w, problem("method_not_allowed", "不支持这种请求方式"))
		return
	}
	finish, err := h.Begin(w, r, h.public(path))
	if err != nil {
		reject(w, err)
		return
	}
	success := false
	if finish != nil {
		defer func() { finish(success) }()
	}
	params, err := parameters(w, r)
	if err != nil {
		reject(w, err)
		return
	}
	if r.Context().Err() != nil {
		return
	}
	result, err := h.run(path, params)
	if err != nil {
		reject(w, err)
		return
	}
	if r.Context().Err() != nil {
		return
	}
	switch v := result.(type) {
	case Page:
		header.Set("Content-Type", "text/html; charset=utf-8")
		header.Set("Content-Security-Policy", h.Policy)
		if v.ETag != "" {
			header.Set("Cache-Control", "no-cache")
			header.Set("ETag", v.ETag)
			if r.Method == http.MethodGet || r.Method == http.MethodHead {
				http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(v.Content))
				return
			}
		}
		_, err = w.Write(v.Content)
	case *series:
		err = v.write(r.Context(), w)
	default:
		err = json.NewEncoder(w).Encode(v)
	}
	success = err == nil && r.Context().Err() == nil
}

func parameters(w http.ResponseWriter, r *http.Request) (steps.Params, error) {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		if r.ContentLength != 0 {
			return nil, bad("GET 请求请使用查询参数")
		}
		return query(r.URL)
	}
	if r.URL.RawQuery != "" {
		return nil, bad("POST 请求请把参数放在 JSON 对象里")
	}
	if r.ContentLength > maxBody {
		return nil, problem("body_too_large", "请求体不能超过 1 MB")
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return nil, problem("body_too_large", "请求体不能超过 1 MB")
		}
		return nil, bad("无法读取请求体")
	}
	var p steps.Params
	if len(bytes.TrimSpace(raw)) == 0 {
		return steps.Params{}, nil
	}
	if json.Unmarshal(raw, &p) != nil || p == nil {
		return nil, bad("请求体必须是 JSON 对象")
	}
	return p, nil
}

func query(u *url.URL) (steps.Params, error) {
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil, bad("查询参数格式不正确")
	}
	params := steps.Params{}
	for k, values := range q {
		if len(values) != 1 {
			return nil, bad("查询参数不能重复")
		}
		v := values[0]
		var value any = v
		switch k {
		case "fields":
			value = strings.Split(v, ",")
		case "rules":
			if !strings.HasPrefix(u.Path, "/v1/paipan/") {
				return nil, problem("invalid_rules", "请使用 POST 提交 rules")
			}
		case "year", "month", "day", "hour", "minute", "every_minutes":
			if !strings.HasSuffix(u.Path, "/ganzhi") {
				n, err := strconv.Atoi(v)
				if err != nil {
					return nil, bad(k + " 必须是整数")
				}
				value = n
			}
		case "is_leap_month":
			b, err := strconv.ParseBool(v)
			if err != nil {
				return nil, bad("is_leap_month 应为 true 或 false")
			}
			value = b
		case "start", "end":
			if !json.Valid([]byte(v)) {
				return nil, bad(k + " 必须是公历时间对象")
			}
			value = json.RawMessage(v)
		}
		params[k], _ = json.Marshal(value)
	}
	return params, nil
}
