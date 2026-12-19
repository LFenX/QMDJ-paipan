package steps

import (
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/LFenX/QMDJ-paipan/client/internal/paipan"
)

var (
	trigrams     = strings.Split("坎坤震巽中乾兑艮离", "")
	directions   = strings.Fields("北 西南 东 东南 中 西北 西 东北 南")
	grounds      = strings.Split("水土木木土金金土火", "")
	elements     = strings.Split("木火土金水", "")
	relations    = []string{"同", "生", "克", "被克", "被生"}
	doorElements = strings.Split("水土木木火土金金", "")
)

func relation(i int, properties []string, ground string) (*string, *string) {
	// 自定义名称没有五行资料，不能沿用所在下标的五行。
	if i < 0 {
		return nil, nil
	}
	step := (slices.Index(elements, ground) - slices.Index(elements, properties[i]) + 5) % 5
	return &properties[i], &relations[step]
}

func calculate(c *paipan.Chart, r *ruleSet) *Result {
	d := &Result{Standard: r == &standard || reflect.DeepEqual(r, &standard), Calendar: Day(c)}
	p := c.Pillars
	d.Pillars = Pillars{Year: pillar(p.Year), Month: pillar(p.Month), Day: pillar(p.Day), Hour: pillar(p.Hour)}
	if r.DayChangeHour == 23 && c.Solar != nil && c.Solar.Hour == 23 {
		day := d.Pillars.Day.Index % 60
		d.Pillars.Day = cycle[day]
		d.Pillars.Hour = cycle[day*12%60]
	}
	day, hour := d.Pillars.Day.Index-1, d.Pillars.Hour.Index-1
	yuan := day / 5 % 3
	if r.Yuan != "" {
		yuan = slices.Index(yuanNames[:], r.Yuan)
	}
	dun := c.Dun
	if r.Dun != "" {
		dun = r.Dun
	}
	step := 1
	if dun == "阴遁" {
		step = -1
	}
	row := r.JuTable[c.Jieqi]
	ju := r.Ju
	if ju == 0 {
		ju = row[yuan]
	}
	name := c.Palaces[ju-1].Palace
	d.Key = dun + strconv.Itoa(ju) + "局-" + d.Pillars.Hour.Text
	d.Dingju = Dingju{
		DayIndex: day + 1, Yuan: yuanNames[yuan], YuanIndex: yuan + 1, DayInYuan: day%5 + 1, Jieqi: c.Jieqi,
		Dun: dun, Direction: step, JuOptions: row, Ju: ju, JuPalace: name, JuName: dun + name + "局",
	}
	d.layEarth(c, r)
	d.locate(r, hour)
	d.rotate(r)
	d.grids()
	return d
}

func fly(start, delta int) int { return (start-1+delta+9)%9 + 1 }

func (d *Result) layEarth(c *paipan.Chart, r *ruleSet) {
	d.Dipan = Dipan{StartPalace: d.Dingju.Ju, Sequence: r.Yiqi, LodgePalace: r.Lodge}
	for i, name := range r.Yiqi {
		n := fly(d.Dingju.Ju, d.Dingju.Direction*i)
		d.Dipan.Flight[i] = n
		d.Dipan.ByPalace[n-1] = name
		base := c.Palaces[n-1]
		cell := &d.Palaces[n-1]
		*cell = Palace{Number: n, Palace: base.Palace, Row: base.Row, Col: base.Col,
			Trigram: trigrams[n-1], Direction: directions[n-1], Wuxing: grounds[n-1],
			FlightOrder: i + 1, Heaven: []Item{}}
		// 调换布盘顺序不改变六仪三奇各自的原序与天干。
		order := slices.Index(standard.Yiqi[:], name)
		kind := "六仪"
		if order >= 6 {
			kind = "三奇"
		}
		stem := [9]int{4, 5, 6, 7, 8, 9, 3, 2, 1}[order]
		cell.Earth = []Item{{Text: name, FromPalace: n, Stem: cycle[stem].Stem, Order: order + 1, Kind: kind}}
	}
	lodge := &d.Palaces[r.Lodge-1]
	lodge.Earth = append(lodge.Earth, d.Palaces[4].Earth[0])
}

func (r *ruleSet) lodged(n int) int {
	if n == 5 {
		return r.Lodge
	}
	return n
}

func (d *Result) locate(r *ruleSet, hour int) {
	xun, elapsed := hour/10, hour%10
	text := standard.Yiqi[xun]
	lead := r.LeadPalace
	if lead == 0 {
		lead = slices.Index(d.Dipan.ByPalace[:], text) + 1
	}
	target := r.TargetPalace
	if target == 0 {
		target = lead
		if elapsed != 0 {
			target = slices.IndexFunc(d.Dipan.ByPalace[:], func(item string) bool { return strings.HasSuffix(item, stems[elapsed]) }) + 1
		}
	}
	d.Xunshou = Xunshou{Xun: cycle[xun*10].Text, Text: text, XunIndex: xun + 1, Elapsed: elapsed, Palace: lead, LodgedPalace: r.lodged(lead)}
	d.Shigan = Shigan{Stem: stems[elapsed], IsJia: elapsed == 0, Palace: target, LodgedPalace: r.lodged(target)}
	// 值使从真实旬首宫起飞，仅在最后一步判断中五寄宫。
	path := make([]int, elapsed+1)
	for i := range path {
		path[i] = fly(lead, i*d.Dingju.Direction)
	}
	raw := path[elapsed]
	landing := r.ZhishiPalace
	if landing == 0 {
		landing = r.lodged(raw)
	}
	d.Bamen = Bamen{StartPalace: lead, Steps: elapsed, Direction: d.Dingju.Direction, Path: path,
		RawPalace: raw, Palace: landing, Lodged: raw == 5 && r.ZhishiPalace == 0}
}

func (d *Result) rotate(r *ruleSet) {
	ring := r.Ring
	source := slices.Index(ring[:], d.Xunshou.LodgedPalace)
	target := slices.Index(ring[:], d.Shigan.LodgedPalace)
	doorAt := slices.Index(ring[:], d.Bamen.Palace)
	d.Tianpan.Rotation = (target - source + 8) % 8
	d.Bashen = Bashen{StartPalace: d.Shigan.LodgedPalace, Direction: d.Dingju.Direction}
	d.Bamen.Zhishi = r.Doors[source]
	d.Bamen.Rotation = (doorAt - source + 8) % 8
	for i, n := range ring {
		cell := &d.Palaces[n-1]
		pos := i + 1
		cell.RingPosition = &pos
		from := ring[(i+8-d.Tianpan.Rotation)%8]
		cell.HeavenFromPalace = &from
		cell.Heaven = d.Palaces[from-1].Earth
		d.Tianpan.Moves[i] = Move{From: from, To: n}
		god := ((i-target)*d.Dingju.Direction + 8) % 8
		cell.God = &God{Text: r.Gods[god], Index: god + 1}
		d.Bashen.ByPalace[n-1] = &cell.God.Text
		door := (i + 8 - d.Bamen.Rotation) % 8
		name := r.Doors[door]
		e, rel := relation(slices.Index(standard.Doors[:], name), doorElements, cell.Wuxing)
		cell.Door = &Door{Text: name, Index: door + 1, HomePalace: ring[door], IsZhishi: n == d.Bamen.Palace,
			Wuxing: e, ToPalace: rel, AtHome: i == door, AtOpposite: (door-i+8)%8 == 4}
		d.Bamen.ByPalace[n-1] = &cell.Door.Text
	}
	// 九星按九宫号飞布，不受外圈转动次序或中五寄宫影响。
	shift := (d.Shigan.Palace - d.Xunshou.Palace + 9) % 9
	d.Jiuxing = Jiuxing{Zhifu: r.Stars[d.Xunshou.Palace-1], StartPalace: d.Shigan.Palace, Shift: shift}
	for i := range d.Palaces {
		cell := &d.Palaces[i]
		index := (i + 9 - shift) % 9
		name := r.Stars[index]
		e, rel := relation(slices.Index(standard.Stars[:], name), grounds, cell.Wuxing)
		cell.Star = Star{Text: name, Index: index + 1, HomePalace: index + 1, IsZhifu: i+1 == d.Shigan.Palace,
			Wuxing: e, ToPalace: rel, AtHome: i == index}
		d.Jiuxing.ByPalace[i] = name
	}
}

func layer(items []Item) ([]string, []int) {
	texts, indices := make([]string, len(items)), make([]int, len(items))
	for i, item := range items {
		texts[i], indices[i] = item.Text, item.Stem.Index
	}
	return texts, indices
}

func (d *Result) grids() {
	g := &d.Grids
	for i := range d.Palaces {
		p := &d.Palaces[i]
		row, col := p.Row, p.Col
		g.Palace[row][col] = p.Number
		g.Star[row][col] = p.Star.Text
		g.StarIndex[row][col] = p.Star.Index
		g.Earth[row][col], g.EarthStemIndex[row][col] = layer(p.Earth)
		g.Heaven[row][col], g.HeavenStemIndex[row][col] = layer(p.Heaven)
		if p.RingPosition != nil {
			g.God[row][col], g.GodIndex[row][col] = &p.God.Text, &p.God.Index
			g.Door[row][col], g.DoorIndex[row][col] = &p.Door.Text, &p.Door.Index
			d.Tianpan.Moves[*p.RingPosition-1].Items = g.Heaven[row][col]
		}
	}
}
