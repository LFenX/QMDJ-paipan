package steps

import (
	"encoding/json"
	"reflect"
	"strings"
	"sync"
)

// 只缓存程序定义的结构体类型，不缓存调用方提交的路径或计算结果。
var keys sync.Map

func jsonKeys(t reflect.Type) map[string][]int {
	if m, ok := keys.Load(t); ok {
		return m.(map[string][]int)
	}
	m := map[string][]int{}
	for _, f := range reflect.VisibleFields(t) {
		if name := f.Tag.Get("json"); name != "" {
			m[name] = f.Index
		}
	}
	keys.Store(t, m)
	return m
}

type fieldPath struct {
	name  string
	parts []string
}

func parseFields(raw json.RawMessage) ([]fieldPath, error) {
	var paths []*string
	if err := json.Unmarshal(raw, &paths); err != nil || len(paths) < 1 || len(paths) > 200 {
		return nil, invalid("invalid_fields", "fields 必须是 1 到 200 个路径")
	}
	fields := make([]fieldPath, len(paths))
	for i, path := range paths {
		if path == nil {
			return nil, invalid("invalid_fields", "fields 必须是 1 到 200 个路径")
		}
		fields[i] = fieldPath{*path, strings.Split(*path, ".")}
	}
	return fields, nil
}

func selectFields(result *Result, paths []fieldPath) (map[string]any, error) {
	out := make(map[string]any, len(paths))
	for _, path := range paths {
		value, ok := walk(reflect.ValueOf(result), path.parts)
		if !ok {
			return nil, invalid("invalid_fields", "没有这个值：%s", path.name)
		}
		out[path.name] = value
	}
	return out, nil
}

func walk(value reflect.Value, parts []string) (any, bool) {
	for i, part := range parts {
		value = reflect.Indirect(value)
		if !value.IsValid() {
			return nil, true
		}
		if value.Kind() != reflect.Struct {
			return nil, false
		}
		key, each := strings.CutSuffix(part, "[]")
		field, ok := jsonKeys(value.Type())[key]
		if !ok {
			return nil, false
		}
		value = value.FieldByIndex(field)
		if each {
			value = reflect.Indirect(value)
			if !value.IsValid() {
				return nil, true
			}
			if value.Kind() != reflect.Array && value.Kind() != reflect.Slice {
				return nil, false
			}
			list := make([]any, value.Len())
			for n := range list {
				list[n], ok = walk(value.Index(n), parts[i+1:])
				if !ok {
					return nil, false
				}
			}
			return list, true
		}
	}
	return value.Interface(), true
}
