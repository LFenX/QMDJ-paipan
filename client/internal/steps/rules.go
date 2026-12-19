package steps

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"unicode/utf8"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

type ruleSet struct {
	DayChangeHour int               `json:"day_change_hour"`
	JuTable       map[string][3]int `json:"ju_table"`
	Yiqi          [9]string         `json:"yiqi"`
	Gods          [8]string         `json:"gods"`
	Stars         [9]string         `json:"stars"`
	Doors         [8]string         `json:"doors"`
	Ring          [8]int            `json:"ring"`
	Lodge         int               `json:"lodge"`
	Dun           string            `json:"dun"`
	Yuan          string            `json:"yuan"`
	Ju            int               `json:"ju"`
	LeadPalace    int               `json:"lead_palace"`
	TargetPalace  int               `json:"target_palace"`
	ZhishiPalace  int               `json:"zhishi_palace"`
}

var standard = func() ruleSet {
	var r ruleSet
	if err := json.Unmarshal(RulesJSON, &r); err != nil {
		panic(err)
	}
	return r
}()

var yuanNames = [3]string{"上元", "中元", "下元"}

func invalid(code, message string, args ...any) error {
	return &paipan.InputError{Code: code, Message: fmt.Sprintf(message, args...)}
}

func badRule(message string, args ...any) error { return invalid("invalid_rules", message, args...) }

func integer(v any) (int, bool) {
	number, ok := v.(json.Number)
	if !ok {
		return 0, false
	}
	n, err := strconv.Atoi(string(number))
	return n, err == nil
}

func merge(raw json.RawMessage) (*ruleSet, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return &standard, nil
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if first, err := d.Token(); err != nil || first != json.Delim('{') {
		return nil, badRule("rules 必须是对象")
	}
	// 固定数组随请求复制，定局表只有被改动时需要复制。
	r := standard
	seen := map[string]bool{}
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		var value any
		if err != nil || !ok || d.Decode(&value) != nil || seen[name] {
			return nil, badRule("rules 必须是对象")
		}
		seen[name] = true
		if err := r.override(name, value); err != nil {
			return nil, err
		}
	}
	if _, err := d.Token(); err != nil {
		return nil, badRule("rules 必须是对象")
	}
	return &r, nil
}

func (r *ruleSet) override(name string, value any) error {
	if value == nil {
		switch name {
		case "dun", "yuan", "ju", "lead_palace", "target_palace", "zhishi_palace":
			return nil
		case "day_change_hour", "ju_table", "yiqi", "gods", "stars", "doors", "ring", "lodge":
			return badRule("%s 不能是 null", name)
		}
	}
	switch name {
	case "day_change_hour":
		n, ok := integer(value)
		if !ok || n != 0 && n != 23 {
			return badRule("day_change_hour 只能是 0 或 23")
		}
		r.DayChangeHour = n
	case "dun":
		if value != "阳遁" && value != "阴遁" {
			return badRule("dun 只能是阳遁或阴遁")
		}
		r.Dun = value.(string)
	case "yuan":
		text, _ := value.(string)
		if !slices.Contains(yuanNames[:], text) {
			return badRule("yuan 只能是上元、中元或下元")
		}
		r.Yuan = text
	case "ju", "lead_palace", "target_palace", "zhishi_palace", "lodge":
		n, ok := integer(value)
		restrict := name == "zhishi_palace" || name == "lodge"
		if !ok || n < 1 || n > 9 || restrict && n == 5 {
			msg := "%s 必须是 1 到 9 的整数"
			if restrict {
				msg += "，不能是 5"
			}
			return badRule(msg, name)
		}
		field := map[string]*int{"ju": &r.Ju, "lead_palace": &r.LeadPalace, "target_palace": &r.TargetPalace, "zhishi_palace": &r.ZhishiPalace, "lodge": &r.Lodge}
		*field[name] = n
	case "ju_table":
		table, ok := value.(map[string]any)
		if !ok {
			return badRule("ju_table 必须是对象")
		}
		r.JuTable = maps.Clone(standard.JuTable)
		for term, raw := range table {
			row, exists := r.JuTable[term]
			if !exists {
				return badRule("ju_table 里的“%s”不是二十四节气", term)
			}
			items, _ := raw.([]any)
			const message = "ju_table 里“%s”必须是三个 1 到 9 的整数"
			if len(items) != 3 {
				return badRule(message, term)
			}
			for i, n := range items {
				v, ok := integer(n)
				if !ok || v < 1 || v > 9 {
					return badRule(message, term)
				}
				row[i] = v
			}
			r.JuTable[term] = row
		}
	case "ring":
		items, _ := value.([]any)
		if len(items) != 8 {
			return badRule("ring 必须有 8 项")
		}
		var used [10]bool
		for i, raw := range items {
			n, ok := integer(raw)
			if !ok || n < 1 || n > 9 || n == 5 || used[n] {
				return badRule("ring 必须是 1、2、3、4、6、7、8、9 的一种排列")
			}
			r.Ring[i] = n
			used[n] = true
		}
	case "yiqi", "gods", "stars", "doors":
		dst := map[string][]string{"yiqi": r.Yiqi[:], "gods": r.Gods[:], "stars": r.Stars[:], "doors": r.Doors[:]}[name]
		items, _ := value.([]any)
		if len(items) != len(dst) {
			return badRule("%s 必须有 %d 项", name, len(dst))
		}
		for i, v := range items {
			text, _ := v.(string)
			repeated := slices.Contains(dst[:i], text)
			if name == "yiqi" {
				if repeated || !slices.Contains(standard.Yiqi[:], text) {
					return badRule("yiqi 只能调整九项的先后次序")
				}
			} else if text == "" || repeated || utf8.RuneCountInString(text) > 8 {
				return badRule("%s 的每一项必须是 1 到 8 个字，不能重复", name)
			}
			dst[i] = text
		}
	default:
		return badRule("不认识的规则：%s", name)
	}
	return nil
}
