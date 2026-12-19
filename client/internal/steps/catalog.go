package steps

import (
	_ "embed"
	"encoding/json"
)

// 离线说明页和 API 使用同一份字段和规则数据。

//go:embed fields.json
var FieldsJSON json.RawMessage

//go:embed rules.json
var RulesJSON json.RawMessage
