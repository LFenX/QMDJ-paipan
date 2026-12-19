package chartapi

import (
	"slices"
	"strings"
)

type object = map[string]any

func schema(fields object, required ...string) object {
	s := object{"type": "object", "properties": fields, "additionalProperties": false}
	if len(required) != 0 {
		s["required"] = required
	}
	return s
}

func reference(name string) object { return object{"$ref": "#/components/schemas/" + name} }
func list(items object) object     { return object{"type": "array", "items": items} }

func timeFields(kind string) object {
	if kind == "now" {
		return object{}
	}
	if kind == "ganzhi" {
		props := object{}
		for k, v := range map[string]string{"year": "丙午", "month": "庚子", "day": "戊辰", "hour": "壬子", "jieqi": "大雪"} {
			props[k] = object{"type": "string", "example": v}
		}
		return props
	}
	props := object{}
	for k, v := range map[string][3]int{"year": {1900, 2100, 2026}, "month": {1, 12, 12}, "day": {1, 31, 20}, "hour": {0, 23, 0}, "minute": {0, 59, 10}} {
		props[k] = object{"type": "integer", "minimum": v[0], "maximum": v[1], "example": v[2]}
	}
	if kind == "lunar" || kind == "day" {
		props["is_leap_month"] = object{"type": "boolean", "default": false}
	}
	if kind == "day" {
		props["type"] = object{"type": "string", "enum": []string{"solar", "lunar"}, "default": "solar"}
	}
	return props
}

func argumentSchema(path string) (object, []string) {
	kind := path[strings.LastIndex(path, "/")+1:]
	var required []string
	var props object
	switch kind {
	case "solar", "lunar", "day", "ganzhi", "now":
		props = timeFields(kind)
		if kind != "now" {
			required = []string{"year", "month", "day"}
		}
		if kind == "ganzhi" {
			required = append(required, "hour", "jieqi")
		}
	case "lunar-year", "jieqi":
		props = object{"year": object{"type": "integer", "minimum": 1900, "maximum": 2100, "example": 2026}}
		required = []string{"year"}
	case "batch":
		props = object{"items": object{"type": "array", "minItems": 1, "maxItems": 1000, "items": reference("BatchItem")}}
		required = []string{"items"}
	case "range":
		props = object{"start": reference("SolarTime"), "end": reference("SolarTime"),
			"every_minutes": object{"type": "integer", "minimum": 1, "example": 120}}
		required = []string{"start", "end", "every_minutes"}
	default:
		return object{}, nil
	}
	if strings.HasPrefix(path, "/v1/detail/") || kind == "batch" || kind == "range" {
		props["fields"] = reference("Fields")
		props["rules"] = reference("Rules")
	}
	return props, required
}

func ruleSchema() object {
	palace := object{"type": "integer", "minimum": 1, "maximum": 9}
	outer := object{"type": "integer", "enum": []int{1, 2, 3, 4, 6, 7, 8, 9}}
	order := func(n int, item object) object {
		return object{"type": "array", "items": item, "minItems": n, "maxItems": n, "uniqueItems": true}
	}
	name := object{"type": "string", "minLength": 1, "maxLength": 8}
	rules := schema(object{
		"dun":  object{"type": "string", "enum": []string{"阳遁", "阴遁"}},
		"yuan": object{"type": "string", "enum": []string{"上元", "中元", "下元"}},
		"ju":   palace, "lead_palace": palace, "target_palace": palace, "zhishi_palace": outer, "lodge": outer,
		"day_change_hour": object{"type": "integer", "enum": []int{0, 23}},
		"ju_table": object{"type": "object", "description": "以节气名为键，依次指定上、中、下元局数",
			"additionalProperties": object{"type": "array", "items": palace, "minItems": 3, "maxItems": 3}},
		"ring": order(8, outer), "yiqi": order(9, object{"type": "string", "description": "只能重排 /v1/rules 中的九项"}),
		"gods": order(8, name), "stars": order(9, name), "doors": order(8, name),
	})
	rules["description"] = "仅覆盖本次请求。全部默认值见 /v1/rules。"
	rules["example"] = object{"ju": 5}
	return rules
}

func components() object {
	fields := object{"type": "array", "items": object{"type": "string"}, "minItems": 1, "maxItems": 200, "example": []string{"key", "palaces[].star.text"}}
	options := []object{}
	for _, kind := range []string{"solar", "lunar", "ganzhi", "now"} {
		p, required := argumentSchema("/v1/detail/" + kind)
		p["type"] = object{"type": "string", "const": kind}
		options = append(options, schema(p, append(required, "type")...))
	}
	return object{"schemas": object{"Fields": fields, "Rules": ruleSchema(),
		"BatchItem": object{"oneOf": options},
		"SolarTime": schema(timeFields("solar"), "year", "month", "day"),
		"Error":     schema(object{"error": schema(object{"code": object{"type": "string"}, "message": object{"type": "string"}}, "code", "message")}, "error"),
	}}
}

func parametersForGET(props object, required []string) []object {
	names := make([]string, 0, len(props))
	for name := range props {
		if name != "rules" {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	params := make([]object, 0, len(names))
	for _, name := range names {
		field := props[name]
		switch name {
		case "fields":
			field = object{"type": "string", "description": "多个路径用英文逗号分隔", "example": "key,dingju.ju"}
		case "start", "end":
			field = object{"type": "string", "description": "经过 URL 编码的公历 JSON 时间对象"}
		}
		params = append(params, object{"name": name, "in": "query", "required": slices.Contains(required, name), "schema": field})
	}
	return params
}

func (h *handler) openAPI() object {
	paths := object{}
	for path, route := range h.routes {
		props, required := argumentSchema(path)
		pathItem := object{}
		paths[path] = pathItem
		mime := "application/json"
		out := object{"type": "object"}
		if _, ok := h.Pages[path]; ok {
			mime = "text/html"
			out = object{"type": "string"}
		}
		switch path {
		case "/v1/fields":
			out = list(object{"type": "object"})
		case "/health":
			out = schema(object{"ok": object{"type": "boolean"}, "version": object{"type": "string"}}, "ok", "version")
		case "/v1/batch":
			out = schema(object{"results": list(object{"type": "object"})}, "results")
		case "/v1/range":
			out = schema(object{"results": list(object{"type": "object"}), "next": object{"oneOf": []object{reference("SolarTime"), {"type": "null"}}}}, "results", "next")
		}
		responses := object{
			"200":     object{"description": route.summary, "content": object{mime: object{"schema": out}}},
			"default": object{"description": "调用失败", "content": object{"application/json": object{"schema": reference("Error")}}},
		}
		if !route.postOnly {
			pathItem["get"] = object{"summary": route.summary, "parameters": parametersForGET(props, required), "responses": responses}
		}
		pathItem["post"] = object{"summary": route.summary, "requestBody": object{"required": len(required) != 0,
			"content": object{"application/json": object{"schema": schema(props, required...)}}}, "responses": responses}
		if h.Bearer && h.public(path) {
			for _, operation := range pathItem {
				operation.(object)["security"] = []object{}
			}
		}
	}
	info := object{"title": "奇门遁甲排盘本机 API", "version": h.Version}
	defs := components()
	doc := object{"openapi": "3.1.0", "info": info,
		"servers": []object{{"url": h.Origin}}, "paths": paths, "components": defs}
	if h.Bearer {
		info["title"] = "奇门遁甲排盘官方 API"
		defs["securitySchemes"] = object{"bearerAuth": object{"type": "http", "scheme": "bearer"}}
		doc["security"] = []object{{"bearerAuth": []string{}}}
	}
	return doc
}
