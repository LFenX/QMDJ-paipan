package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

type fields struct{ required, optional string }

var accountFields = map[string]fields{
	"/api/account/code":           {"email purpose", ""},
	"/api/account/register":       {"email code remember", "password"},
	"/api/account/login/code":     {"email code remember", ""},
	"/api/account/login/password": {"email password remember", ""},
	"/api/account/password/reset": {"email code new_password", ""},
	"/api/account/password":       {"new_password", "current_password"},
	"/api/account/logout":         {},
}

var chartFields = map[string]fields{
	"/api/paipan/solar":  {"year month day", "hour minute"},
	"/api/paipan/lunar":  {"year month day", "is_leap_month hour minute"},
	"/api/paipan/ganzhi": {"year month day hour jieqi", ""},
}

func badRequest(message string) error {
	return &account.Error{Status: 400, Code: "bad_request", Message: message}
}

func decode(w http.ResponseWriter, r *http.Request, dst any, spec fields) error {
	limit := int64(16 << 10)
	if r.URL.Path == "/api/account/avatar" {
		// JSON 可把单个 ASCII 字符转义成六个字节，头像本身的限制在解码后检查。
		limit = 6*account.MaxAvatar + 1024
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		return badRequest("请求内容过大或无法读取")
	}
	var raw map[string]json.RawMessage
	if json.Unmarshal(data, &raw) != nil || raw == nil {
		return badRequest("请求体必须是有效的 JSON 对象")
	}
	// Go 会把 null 解码为标量零值，不能让缺失的时分或闰月标记悄悄改变结果。
	required := strings.Fields(spec.required)
	optional := strings.Fields(spec.optional)
	for _, name := range required {
		if _, ok := raw[name]; !ok {
			return badRequest("缺少参数 " + name)
		}
	}
	for name, value := range raw {
		if !slices.Contains(required, name) && !slices.Contains(optional, name) {
			return badRequest("请求含有未知参数")
		}
		if bytes.Equal(value, []byte("null")) {
			return badRequest("参数 " + name + " 不能为空")
		}
	}
	if json.Unmarshal(data, dst) != nil {
		return badRequest("参数类型有误，请检查输入")
	}
	return nil
}
