package paipan

import (
	"bufio"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"
)

func readGolden(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile("../../../golden/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func rows[T any](t *testing.T, name string, want int, check func(T)) {
	t.Helper()
	file, err := os.Open("../../../golden/" + name)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	n := 0
	for scanner.Scan() {
		var row T
		n++
		if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
			t.Fatalf("%s 第 %d 行: %v", name, n, err)
		}
		check(row)
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if n != want {
		t.Fatalf("%s 读到 %d 条，预期 %d 条", name, n, want)
	}
}

func tuple(t *testing.T, data []json.RawMessage, fields ...any) {
	t.Helper()
	if len(data) != len(fields) {
		t.Fatalf("输入字段数 %d，预期 %d", len(data), len(fields))
	}
	for i, dst := range fields {
		if err := json.Unmarshal(data[i], dst); err != nil {
			t.Fatal(err)
		}
	}
}

type dateRow struct {
	Solar  []json.RawMessage
	Lunar  []json.RawMessage
	Header string
	Board  string
}

func TestGolden(t *testing.T) {
	var boards map[string][]Palace
	if err := json.Unmarshal(readGolden(t, "boards.json"), &boards); err != nil {
		t.Fatal(err)
	}
	if len(boards) != 1080 {
		t.Fatalf("样本只有 %d 盘", len(boards))
	}
	check := func(t *testing.T, c *Chart) {
		t.Helper()
		want := boards[c.BoardKey]
		if len(want) != 9 {
			t.Fatalf("%s 缺少九宫样本", c.BoardKey)
		}
		layout := [3][3]int{{4, 9, 2}, {3, 5, 7}, {8, 1, 6}}
		var zhifu, zhishi bool
		for i, cell := range c.Palaces {
			if cell.Number != i+1 || layout[cell.Row][cell.Col] != i+1 {
				t.Fatalf("%s 宫号或坐标有误 %+v", c.BoardKey, cell)
			}
			if cell.Palace == c.Zhifu.Palace && cell.Star == c.Zhifu.Star {
				zhifu = true
			}
			if cell.IsZhishi && cell.Palace == c.Zhishi.Palace && cell.Door == c.Zhishi.Door {
				zhishi = true
			}
			// 黄金样本省略了另行校验的坐标和宫号。
			cell.Number, cell.Row, cell.Col = 0, 0, 0
			if !reflect.DeepEqual(cell, want[i]) {
				t.Fatalf("%s 第 %d 宫\n得到 %+v\n预期 %+v", c.BoardKey, i+1, cell, want[i])
			}
		}
		if !zhifu || !zhishi {
			t.Fatalf("%s 值符或值使与落宫不符", c.BoardKey)
		}
	}

	t.Run("boards", func(t *testing.T) {
		seen := make(map[string]bool)
		for _, term := range termNames {
			for i, day := range []string{"甲子", "己巳", "甲戌"} {
				for _, hour := range cycle {
					in := GanzhiInput{Pillars: Pillars{"甲子", "丙寅", day, hour}, Jieqi: term}
					c, err := Ganzhi(in)
					if err != nil {
						t.Fatalf("%+v: %v", in, err)
					}
					if c.Yuan != yuanNames[i] || c.Solar != nil || c.Lunar != nil {
						t.Fatalf("干支排盘有误 %+v", in)
					}
					check(t, c)
					seen[c.BoardKey] = true
				}
			}
		}
		if len(seen) != len(boards) {
			t.Fatalf("只核对了 %d 盘", len(seen))
		}
	})

	for file, count := range map[string]int{"solar.jsonl": 2641, "leap_months.jsonl": 2166} {
		t.Run(file, func(t *testing.T) {
			rows(t, file, count, func(r dateRow) {
				var s SolarInput
				tuple(t, r.Solar, &s.Year, &s.Month, &s.Day, &s.Hour, &s.Minute)
				l := LunarInput{Hour: s.Hour, Minute: s.Minute}
				tuple(t, r.Lunar, &l.Year, &l.Month, &l.Day, &l.IsLeapMonth)
				c, err := Solar(s)
				if err != nil {
					t.Fatalf("公历 %+v: %v", s, err)
				}
				if *c.Solar != s || c.Lunar.LunarDate != l.LunarDate || c.BoardKey != r.Board || c.Header != strings.Join(strings.Fields(r.Header), " ") {
					t.Fatalf("公历 %+v 得到 %+v %s %s，预期 %+v %s %s", s, c.Lunar, c.Header, c.BoardKey, l, r.Header, r.Board)
				}
				check(t, c)
				other, err := Lunar(l)
				if err != nil || !reflect.DeepEqual(c, other) {
					t.Fatalf("农历 %+v 与公历 %+v 排盘不一致: %v", l, s, err)
				}
			})
		})
	}
}

func TestInvalidGolden(t *testing.T) {
	type invalidRow struct {
		Kind   string
		Input  []json.RawMessage
		Reason string
	}
	rows(t, "invalid.jsonl", 20, func(r invalidRow) {
		var err error
		switch r.Kind {
		case "solar":
			var s SolarInput
			tuple(t, r.Input, &s.Year, &s.Month, &s.Day, &s.Hour, &s.Minute)
			_, err = Solar(s)
		case "lunar":
			var l LunarInput
			tuple(t, r.Input, &l.Year, &l.Month, &l.Day, &l.IsLeapMonth, &l.Hour, &l.Minute)
			_, err = Lunar(l)
		case "ganzhi":
			var g GanzhiInput
			tuple(t, r.Input, &g.Year, &g.Month, &g.Day, &g.Hour, &g.Jieqi)
			_, err = Ganzhi(g)
		default:
			t.Fatalf("未知输入方式 %s", r.Kind)
		}
		var problem *InputError
		if !errors.As(err, &problem) || problem.Code == "" || problem.Message == "" {
			t.Errorf("%s %s (%s) 未返回有效错误: %v", r.Kind, r.Input, r.Reason, err)
		}
	})
}

func BenchmarkSolar(b *testing.B) {
	in := SolarInput{Year: 2023, Month: 11, Day: 4, Hour: 15, Minute: 30}
	b.ReportAllocs()
	for b.Loop() {
		if _, err := Solar(in); err != nil {
			b.Fatal(err)
		}
	}
}
