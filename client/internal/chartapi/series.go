package chartapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
	"github.com/LFenX/QMDJ-paipan/client/internal/steps"
)

const maxRows = 1000

type series struct {
	count   int
	row     func(int) (any, error)
	isRange bool
	next    *paipan.SolarInput
}

// 每算完一项就写出，避免同时持有一千张完整的盘。写入失败也应立即停算。
func (s *series) write(ctx context.Context, w http.ResponseWriter) error {
	encoder := json.NewEncoder(w)
	for i := 0; i < s.count; i++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		item, err := s.row(i)
		if err != nil {
			if i == 0 {
				reject(w, err)
			}
			return err
		}
		sep := ","
		if i == 0 {
			sep = `{"results":[`
		}
		if _, err := io.WriteString(w, sep); err != nil {
			return err
		}
		if err := encoder.Encode(item); err != nil {
			return err
		}
	}
	if s.isRange {
		if _, err := io.WriteString(w, `],"next":`); err != nil {
			return err
		}
		if err := encoder.Encode(s.next); err != nil {
			return err
		}
		_, err := io.WriteString(w, "}")
		return err
	}
	_, err := io.WriteString(w, "]}")
	return err
}

func (h *handler) batch(p steps.Params) (*series, error) {
	if err := p.Check("items", "rules fields"); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := p.Read("items", &items); err != nil || len(items) == 0 || len(items) > maxRows {
		return nil, bad("items 应为 1 到 1000 项")
	}
	options, err := (steps.Options{}).With(p)
	if err != nil {
		return nil, err
	}
	now := h.now()
	return &series{count: len(items), row: func(i int) (any, error) {
		var params steps.Params
		var kind string
		var result any
		var err error
		if json.Unmarshal(items[i], &params) != nil || params == nil {
			err = bad("每一项必须是对象")
		} else if err = params.Read("type", &kind); err == nil {
			result, err = options.Detail(kind, params, now)
		}
		if err != nil {
			var problem *paipan.InputError
			if !errors.As(err, &problem) {
				problem = bad("请求参数有误")
			}
			return map[string]any{"ok": false, "error": problem}, nil
		}
		return map[string]any{"ok": true, "data": result}, nil
	}}, nil
}

func endpoint(p steps.Params, key string) (time.Time, error) {
	var raw steps.Params
	if err := p.Read(key, &raw); err != nil {
		return time.Time{}, err
	}
	date, err := raw.SolarInput("")
	if err != nil {
		return time.Time{}, err
	}
	if _, err := paipan.Solar(date); err != nil {
		return time.Time{}, err
	}
	return steps.Moment(date), nil
}

func interval(p steps.Params) (*series, error) {
	if err := p.Check("start end every_minutes", "rules fields"); err != nil {
		return nil, err
	}
	start, err := endpoint(p, "start")
	if err != nil {
		return nil, err
	}
	end, err := endpoint(p, "end")
	if err != nil {
		return nil, err
	}
	if !end.After(start) {
		return nil, bad("end 必须晚于 start")
	}
	var minutes int
	if err := p.Read("every_minutes", &minutes); err != nil || minutes <= 0 {
		return nil, bad("every_minutes 必须是正整数")
	}
	options, err := (steps.Options{}).With(p)
	if err != nil {
		return nil, err
	}
	// 先用分钟数截断超长间隔，避免转换为纳秒时溢出。
	span := int(end.Sub(start) / time.Minute)
	minutes = min(minutes, span)
	total := 1 + (span-1)/minutes
	at := func(i int) paipan.SolarInput { return steps.At(start.Add(time.Duration(i*minutes) * time.Minute)) }
	out := &series{count: min(total, maxRows), isRange: true}
	if total > maxRows {
		next := at(maxRows)
		out.next = &next
	}
	out.row = func(i int) (any, error) {
		in := at(i)
		c, err := paipan.Solar(in)
		if err != nil {
			return nil, err
		}
		value, err := options.Result(c)
		if err != nil {
			return nil, err
		}
		return map[string]any{"time": in, "data": value}, nil
	}
	return out, nil
}
