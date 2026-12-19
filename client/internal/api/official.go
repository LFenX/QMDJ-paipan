package api

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
)

var removeKey = regexp.MustCompile(`^/api/official/keys/[a-zA-Z0-9_-]+/delete$`)

// 只把约定的摘要交给窗口。即使账号服务多返回字段，列表里也不能出现完整密钥。
type keyRecord struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Tail      string `json:"tail"`
	CreatedAt int64  `json:"created_at"`
	LastUsed  int64  `json:"last_used"`
	Calls     int64  `json:"calls"`
}

func (s *Server) officialRoute(w http.ResponseWriter, r *http.Request) (any, error) {
	if !s.accounts.SignedIn() {
		return nil, &account.Error{Status: 403, Code: "sign_in_required", Message: "请先登录"}
	}
	if r.URL.RawQuery != "" || r.URL.ForceQuery || r.URL.RawPath != "" {
		return nil, badRequest("请求地址有误")
	}
	uid := s.accounts.UID()
	target := "/v1/api-keys"
	var body any
	switch {
	case r.Method == "GET" && r.URL.Path == "/api/official":
	case r.Method == "POST" && r.URL.Path == "/api/official/keys":
		var in struct {
			Name string `json:"name"`
		}
		if err := decode(w, r, &in, fields{required: "name"}); err != nil {
			return nil, err
		}
		body = in
	case r.Method == "POST" && r.URL.Path == "/api/official/open":
		if err := decode(w, r, &struct{}{}, fields{}); err != nil {
			return nil, err
		}
		if err := s.service.OpenOfficial(); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, nil
	case r.Method == "POST" && removeKey.MatchString(r.URL.Path):
		if err := decode(w, r, &struct{}{}, fields{}); err != nil {
			return nil, err
		}
		target += strings.TrimPrefix(r.URL.Path, "/api/official/keys")
		body = struct{}{}
	default:
		return nil, &account.Error{Status: 404, Code: "not_found", Message: "没有这个接口"}
	}
	raw, err := s.accounts.Authorized(r.Context(), uid, r.Method, target, body)
	if err != nil {
		return nil, err
	}
	invalid := &account.Error{Status: 502, Code: "network_error", Message: "账号服务返回异常"}
	if r.Method == "GET" {
		var result struct {
			Keys []keyRecord `json:"keys"`
		}
		if json.Unmarshal(raw, &result) != nil || result.Keys == nil {
			return nil, invalid
		}
		return map[string]any{"url": chartapi.OfficialURL, "keys": result.Keys}, nil
	}
	if target == "/v1/api-keys" {
		var created struct {
			Key    string    `json:"key"`
			Record keyRecord `json:"record"`
		}
		if json.Unmarshal(raw, &created) != nil || created.Key == "" || created.Record.ID == "" {
			return nil, invalid
		}
		return created, nil
	}
	var deleted struct {
		OK bool `json:"ok"`
	}
	if json.Unmarshal(raw, &deleted) != nil || !deleted.OK {
		return nil, invalid
	}
	return deleted, nil
}
