package chartapi

import (
	"strings"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

type route struct {
	summary  string
	postOnly bool
}

var routes = map[string]route{
	"/health":                 {"服务状态及客户端版本", false},
	"/openapi.json":           {"OpenAPI 3.1 接口说明", false},
	"/v1/fields":              {"计算值目录", false},
	"/v1/rules":               {"标准规则", false},
	"/v1/calendar/day":        {"公历与农历互换", false},
	"/v1/calendar/lunar-year": {"农历月份、天数和闰月", false},
	"/v1/calendar/jieqi":      {"公历年内的交节时刻", false},
	"/v1/paipan/solar":        {"公历排盘", false},
	"/v1/paipan/lunar":        {"农历排盘", false},
	"/v1/paipan/ganzhi":       {"干支排盘", false},
	"/v1/paipan/now":          {"按当前北京时间排盘", false},
	"/v1/detail/solar":        {"公历排盘的全部步骤", false},
	"/v1/detail/lunar":        {"农历排盘的全部步骤", false},
	"/v1/detail/ganzhi":       {"干支排盘的全部步骤", false},
	"/v1/detail/now":          {"当前北京时间的排盘步骤", false},
	"/v1/batch":               {"批量排盘", true},
	"/v1/range":               {"按固定间隔排盘", false},
}

func (h *handler) public(path string) bool {
	switch path {
	case "/health", "/openapi.json", "/v1/fields", "/v1/rules":
		return true
	}
	_, ok := h.Pages[path]
	return ok
}

func (h *handler) run(path string, p steps.Params) (any, error) {
	if kind, ok := strings.CutPrefix(path, "/v1/paipan/"); ok {
		if p["rules"] != nil {
			return nil, problem("invalid_rules", "标准盘不支持 rules，请改用 /v1/detail/")
		}
		if p["fields"] != nil {
			return nil, problem("invalid_fields", "标准盘不支持 fields，请改用 /v1/detail/")
		}
		if p["type"] != nil {
			return nil, bad("请在路径中指定输入类型")
		}
		return p.Chart(kind, h.now())
	}
	if kind, ok := strings.CutPrefix(path, "/v1/detail/"); ok {
		if p["type"] != nil {
			return nil, bad("请在路径中指定输入类型")
		}
		return (steps.Options{}).Detail(kind, p, h.now())
	}
	switch path {
	case "/v1/batch":
		return h.batch(p)
	case "/v1/range":
		return interval(p)
	case "/v1/calendar/day":
		kind := "solar"
		if err := p.Read("type", &kind); err != nil {
			return nil, err
		}
		if kind != "solar" && kind != "lunar" {
			return nil, bad("type 应为 solar 或 lunar")
		}
		if p["rules"] != nil || p["fields"] != nil {
			return nil, bad("日期转换不支持 rules 和 fields")
		}
		c, err := p.Chart(kind, h.now())
		if err != nil {
			return nil, err
		}
		return steps.Day(c), nil
	case "/v1/calendar/lunar-year", "/v1/calendar/jieqi":
		if err := p.Check("year", ""); err != nil {
			return nil, err
		}
		var year int
		if err := p.Read("year", &year); err != nil {
			return nil, err
		}
		if path == "/v1/calendar/lunar-year" {
			return paipan.LunarYear(year)
		}
		terms, err := steps.SolarTerms(year)
		return map[string]any{"year": year, "terms": terms}, err
	}
	if err := p.Check("", ""); err != nil {
		return nil, err
	}
	if doc, ok := h.Pages[path]; ok {
		return doc, nil
	}
	switch path {
	case "/health":
		return map[string]any{"ok": true, "version": h.Version}, nil
	case "/openapi.json":
		return h.openAPI(), nil
	case "/v1/fields":
		return steps.FieldsJSON, nil
	case "/v1/rules":
		return steps.RulesJSON, nil
	}
	return nil, problem("not_found", "没有这个接口")
}
