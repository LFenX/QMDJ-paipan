package steps

import (
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

type Params map[string]json.RawMessage

func (p Params) Check(required, optional string) error {
	allowed := strings.Fields(required + " " + optional)
	for key := range p {
		if !slices.Contains(allowed, key) {
			return invalid("bad_request", "不认识的参数：%s", key)
		}
	}
	for _, key := range strings.Fields(required) {
		if _, ok := p[key]; !ok {
			return invalid("bad_request", "缺少参数：%s", key)
		}
	}
	return nil
}

func (p Params) Read(key string, dst any) error {
	raw, ok := p[key]
	if !ok {
		return nil
	}
	if string(raw) == "null" || json.Unmarshal(raw, dst) != nil {
		return invalid("bad_request", "参数 %s 的类型不对", key)
	}
	return nil
}

func (p Params) SolarInput(extra string) (paipan.SolarInput, error) {
	var in paipan.SolarInput
	if err := p.Check("year month day", "hour minute "+extra); err != nil {
		return in, err
	}
	for i, key := range []string{"year", "month", "day", "hour", "minute"} {
		ptr := [5]*int{&in.Year, &in.Month, &in.Day, &in.Hour, &in.Minute}[i]
		if err := p.Read(key, ptr); err != nil {
			return in, err
		}
	}
	return in, nil
}

func (p Params) Chart(kind string, now time.Time) (*paipan.Chart, error) {
	switch kind {
	case "solar", "lunar":
		extra := "type fields rules"
		if kind == "lunar" {
			extra += " is_leap_month"
		}
		in, err := p.SolarInput(extra)
		if err != nil {
			return nil, err
		}
		if kind == "solar" {
			return paipan.Solar(in)
		}
		l := paipan.LunarInput{LunarDate: paipan.LunarDate{Year: in.Year, Month: in.Month, Day: in.Day}, Hour: in.Hour, Minute: in.Minute}
		if err := p.Read("is_leap_month", &l.IsLeapMonth); err != nil {
			return nil, err
		}
		return paipan.Lunar(l)
	case "ganzhi":
		if err := p.Check("year month day hour jieqi", "type fields rules"); err != nil {
			return nil, err
		}
		var in paipan.GanzhiInput
		for i, key := range []string{"year", "month", "day", "hour", "jieqi"} {
			ptr := [5]*string{&in.Year, &in.Month, &in.Day, &in.Hour, &in.Jieqi}[i]
			if err := p.Read(key, ptr); err != nil {
				return nil, err
			}
		}
		return paipan.Ganzhi(in)
	case "now":
		if err := p.Check("", "type fields rules"); err != nil {
			return nil, err
		}
		return paipan.Solar(At(now))
	default:
		return nil, invalid("bad_request", "type 应为 solar、lunar、ganzhi 或 now")
	}
}

type Options struct {
	rules  *ruleSet
	fields []fieldPath
}

// 批量请求的公共规则和路径只解析一次，单项可以分别替换它们。
func (o Options) With(p Params) (Options, error) {
	var err error
	if raw, ok := p["rules"]; ok {
		if o.rules, err = merge(raw); err != nil {
			return Options{}, err
		}
	}
	if raw, ok := p["fields"]; ok {
		if o.fields, err = parseFields(raw); err != nil {
			return Options{}, err
		}
	}
	return o, nil
}

func (o Options) Detail(kind string, p Params, now time.Time) (any, error) {
	options, err := o.With(p)
	if err != nil {
		return nil, err
	}
	c, err := p.Chart(kind, now)
	if err != nil {
		return nil, err
	}
	return options.Result(c)
}

func (o Options) Result(c *paipan.Chart) (any, error) {
	if o.rules == nil {
		o.rules = &standard
	}
	d := calculate(c, o.rules)
	if o.fields == nil {
		return d, nil
	}
	return selectFields(d, o.fields)
}
