package chartapi

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

const maxBody = 1 << 20

//go:embed index.html
var page []byte

type handler struct {
	version, port string
	access        func() string
	success       func()
	now           func() time.Time
	slots         chan struct{}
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
	case "busy":
		return 429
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
	if r.Host != "127.0.0.1:"+h.port && !strings.EqualFold(r.Host, "localhost:"+h.port) {
		reject(w, problem("invalid_host", "请使用本机地址和当前服务端口"))
		return
	}
	path := r.URL.Path
	if strings.HasPrefix(path, "/v1/") || path == "/health" || path == "/openapi.json" {
		header.Set("Access-Control-Allow-Origin", "*")
	}
	route, ok := routes[path]
	if !ok {
		reject(w, problem("not_found", "没有这个接口"))
		return
	}
	methods := "GET, POST, OPTIONS"
	if route.postOnly {
		methods = "POST, OPTIONS"
	}
	if r.Method == http.MethodOptions {
		header.Set("Allow", methods)
		if path != "/" {
			header.Set("Access-Control-Allow-Methods", methods)
			header.Set("Access-Control-Allow-Headers", "Content-Type")
			if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
				header.Set("Access-Control-Allow-Private-Network", "true")
			}
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost && (r.Method != http.MethodGet || route.postOnly) {
		header.Set("Allow", methods)
		reject(w, problem("method_not_allowed", "不支持这种请求方式"))
		return
	}
	if err := denied(h.access()); err != nil {
		reject(w, err)
		return
	}
	select {
	case h.slots <- struct{}{}:
		defer func() { <-h.slots }()
	default:
		reject(w, problem("busy", "同时计算的请求过多，请稍后再试"))
		return
	}
	params, err := parameters(w, r)
	if err != nil {
		reject(w, err)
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
	case []byte:
		header.Set("Content-Type", "text/html; charset=utf-8")
		header.Set("Content-Security-Policy", "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		_, err = w.Write(v)
	case *series:
		err = v.write(r.Context(), w)
	default:
		err = json.NewEncoder(w).Encode(v)
	}
	if err == nil && r.Context().Err() == nil {
		h.success()
	}
}

func parameters(w http.ResponseWriter, r *http.Request) (steps.Params, error) {
	if r.Method == http.MethodGet {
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
