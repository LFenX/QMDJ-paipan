package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

var adminKey = regexp.MustCompile(`^/api/admin/keys/[a-zA-Z0-9_-]+(/devices/dev-[\w-]{1,96}/remove)?$`)
var activationCode = regexp.MustCompile(`^QMDJ(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}){4}$`)

func (s *Server) licenseRoute(w http.ResponseWriter, r *http.Request) (any, error) {
	if !s.accounts.SignedIn() {
		return nil, &account.Error{Status: 403, Code: "sign_in_required", Message: "请先登录"}
	}
	path := r.URL.Path
	unknown := &account.Error{Status: 404, Code: "not_found", Message: "没有这个接口"}
	switch r.Method + " " + path {
	case "GET /api/license":
		if s.license == nil {
			return license.Status{State: "off"}, nil
		}
		// 有效许可由定时任务续期，读取时不排在网络核对后面。
		if local := s.license.Status(); local.State == "active" {
			return local, nil
		}
		status := s.license.Check(r.Context(), false)
		if !s.accounts.SignedIn() {
			return nil, &account.Error{Status: 403, Code: "sign_in_required", Message: "请重新登录"}
		}
		return status, nil
	case "POST /api/license/activate":
		var in struct {
			Key string `json:"key"`
		}
		if err := decode(w, r, &in, fields{required: "key"}); err != nil {
			return nil, err
		}
		if s.license == nil {
			return license.Status{State: "off"}, nil
		}
		return s.license.Activate(r.Context(), in.Key)
	}
	if !strings.HasPrefix(path, "/api/admin/") {
		return nil, unknown
	}
	if s.license == nil || !s.license.Status().Owner {
		return nil, &account.Error{Status: 403, Code: "owner_required", Message: "只有终极管理员可以操作"}
	}
	// 只转发已约定的管理操作。请求地址、查询参数和会话头均由本机接口重建。
	target := "/v1" + strings.TrimPrefix(path, "/api")
	var body any
	switch {
	case path == "/api/admin/usage" && r.Method == "GET":
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(q) > 1 || len(q) == 1 && len(q["days"]) != 1 {
			return nil, badRequest("查询参数有误")
		}
		days := 30
		if len(q) != 0 {
			days, err = strconv.Atoi(q.Get("days"))
		}
		if err != nil || days < 1 || days > 400 {
			return nil, badRequest("查询范围应为 1 至 400 天")
		}
		target += "?days=" + strconv.Itoa(days)
	case path == "/api/admin/keys" && r.Method == "GET":
	case path == "/api/admin/keys" && r.Method == "POST":
		var in struct {
			Label string `json:"label"`
			Days  int    `json:"days"`
			Max   int    `json:"max_devices"`
		}
		if err := decode(w, r, &in, fields{required: "label days max_devices"}); err != nil {
			return nil, err
		}
		body = in
	case r.Method == "POST" && adminKey.MatchString(path):
		if strings.HasSuffix(path, "/remove") {
			var in struct{}
			if err := decode(w, r, &in, fields{}); err != nil {
				return nil, err
			}
			body = in
		} else {
			var in struct {
				Action string `json:"action"`
				Days   *int   `json:"days,omitempty"`
			}
			if err := decode(w, r, &in, fields{"action", "days"}); err != nil {
				return nil, err
			}
			if (in.Action == "extend") != (in.Days != nil) {
				return nil, badRequest("仅延长期限时需指定天数")
			}
			body = in
		}
	default:
		return nil, unknown
	}
	raw, err := s.license.Admin(r.Context(), r.Method, target, body)
	if err != nil {
		return nil, err
	}
	var response map[string]any
	if json.Unmarshal(raw, &response) != nil || response == nil || !validAdminReply(response, path, r.Method) {
		return nil, &account.Error{Status: 502, Code: "network_error", Message: "管理服务返回异常"}
	}
	return response, nil
}

func validAdminReply(response map[string]any, path, method string) bool {
	var records []any
	switch {
	case path == "/api/admin/usage":
		return !hasPrivateData(response, false)
	case path == "/api/admin/keys" && method == "GET":
		var ok bool
		records, ok = response["keys"].([]any)
		if !ok {
			return false
		}
	case path == "/api/admin/keys":
		records = []any{response["record"]}
	default:
		records = []any{response}
	}
	// 完整激活码只允许出现在管理记录里。旧版账号服务缺少该字段时窗口按空串处理。
	for _, item := range records {
		record, ok := item.(map[string]any)
		if !ok {
			return false
		}
		code, _ := record["code"].(string)
		if code != "" && !activationCode.MatchString(code) {
			code = ""
		}
		record["code"] = code
	}
	return !hasPrivateData(response, true)
}

func hasPrivateData(data any, allowCodes bool) bool {
	switch v := data.(type) {
	case map[string]any:
		for k, item := range v {
			if k == "token" || k == "uid" || k == "key_hash" || (k == "code" && !allowCodes) || hasPrivateData(item, allowCodes) {
				return true
			}
		}
	case []any:
		for _, item := range v {
			if hasPrivateData(item, allowCodes) {
				return true
			}
		}
	}
	return false
}
