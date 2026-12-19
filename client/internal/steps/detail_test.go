package steps

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

func asJSON(t *testing.T, b []byte) any {
	t.Helper()
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func compare(t *testing.T, id string, value any, expected json.RawMessage) {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	got, want := asJSON(t, raw), asJSON(t, expected)
	if !reflect.DeepEqual(got, want) {
		a, _ := json.Marshal(got)
		b, _ := json.Marshal(want)
		i := 0
		for i < len(a) && i < len(b) && a[i] == b[i] {
			i++
		}
		t.Fatalf("%s，首个差异 %d，实际 %s，期望 %s", id, i, a[max(0, i-40):min(i+70, len(a))], b[max(0, i-40):min(i+70, len(b))])
	}
}

func reference(t *testing.T, path string, count int) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	n := 0
	for s.Scan() {
		n++
		var sample struct {
			Request Params
			Status  int
			Body    json.RawMessage
		}
		if err := json.Unmarshal(s.Bytes(), &sample); err != nil {
			t.Fatal(err)
		}
		var kind string
		if err := sample.Request.Read("type", &kind); err != nil {
			t.Fatal(err)
		}
		got, err := (Options{}).Detail(kind, sample.Request, time.Time{})
		status := 200
		if err != nil {
			var input *paipan.InputError
			if !errors.As(err, &input) {
				t.Fatal(err)
			}
			got = map[string]any{"error": input}
			status = 400
		}
		if status != sample.Status {
			t.Fatalf("第 %d 条，状态 %d，预期 %d，%v", n, status, sample.Status, err)
		}
		compare(t, fmt.Sprintf("第 %d 条", n), got, sample.Body)
	}
	if s.Err() != nil || n != count {
		t.Fatal(n, s.Err())
	}
}

func TestPublishedSamples(t *testing.T) {
	reference(t, filepath.Join("..", "..", "..", "docs", "api", "samples.jsonl"), 68)
}

func TestPythonReference(t *testing.T) {
	path := os.Getenv("QMDJ_STEPS_REFERENCE")
	if path == "" {
		t.Skip("由 compare-steps.py 提供随机对照")
	}
	reference(t, path, 2200)
}

func TestGoldenBoards(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "golden", "boards.json"))
	if err != nil {
		t.Fatal(err)
	}
	var boards map[string]json.RawMessage
	if err := json.Unmarshal(b, &boards); err != nil || len(boards) != 1080 {
		t.Fatal(err, len(boards))
	}
	for _, term := range []string{"冬至", "夏至"} {
		for ju := 1; ju <= 9; ju++ {
			r := standard
			r.Ju = ju
			for _, hour := range cycle {
				c, err := paipan.Ganzhi(paipan.GanzhiInput{Pillars: paipan.Pillars{Year: "甲子", Month: "丙寅", Day: "甲子", Hour: hour.Text}, Jieqi: term})
				if err != nil {
					t.Fatal(err)
				}
				d := calculate(c, &r)
				var cells [9]map[string]any
				for i, p := range d.Palaces {
					god, door, zhishi := "", "", false
					if p.God != nil {
						god, door, zhishi = p.God.Text, p.Door.Text, p.Door.IsZhishi
					}
					earth, _ := layer(p.Earth)
					heaven, _ := layer(p.Heaven)
					cells[i] = map[string]any{"palace": p.Palace, "god": god, "door": door, "is_zhishi": zhishi, "star": p.Star.Text, "earth": earth, "heaven": heaven}
				}
				compare(t, d.Key, cells, boards[d.Key])
				delete(boards, d.Key)
			}
		}
	}
	if len(boards) != 0 {
		t.Fatal(len(boards))
	}
}

func TestEveryPublishedField(t *testing.T) {
	var fields []struct{ Path string }
	if err := json.Unmarshal(FieldsJSON, &fields); err != nil {
		t.Fatal(err)
	}
	c, err := paipan.Solar(paipan.SolarInput{Year: 2026, Month: 12, Day: 20})
	if err != nil {
		t.Fatal(err)
	}
	result := calculate(c, &standard)
	for i, f := range fields {
		raw, _ := json.Marshal([]string{f.Path})
		paths, err := parseFields(raw)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := selectFields(result, paths); err != nil {
			t.Errorf("%s %s %v", strconv.Itoa(i), f.Path, err)
		}
	}
}

func BenchmarkDetail(b *testing.B) {
	v := paipan.SolarInput{Year: 2023, Month: 11, Day: 4, Hour: 15, Minute: 30}
	b.ReportAllocs()
	for b.Loop() {
		c, err := paipan.Solar(v)
		if err != nil {
			b.Fatal(err)
		}
		calculate(c, &standard)
	}
}
