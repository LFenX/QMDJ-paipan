package paipan

import (
	"slices"
	"strings"
)

const (
	kun    = 1
	centre = 4
)

var (
	palaceNames = [...]string{"坎一", "坤二", "震三", "巽四", "中五", "乾六", "兑七", "艮八", "离九"}
	grid        = [9][2]int{{2, 1}, {0, 2}, {1, 0}, {0, 0}, {1, 1}, {2, 2}, {1, 2}, {2, 0}, {0, 1}}
	ring        = [...]int{0, 7, 2, 3, 8, 1, 6, 5}
	yiqi        = [...]string{"甲子戊", "甲戌己", "甲申庚", "甲午辛", "甲辰壬", "甲寅癸", "丁", "丙", "乙"}
	gods        = [...]string{"值符", "螣蛇", "太阴", "六合", "白虎", "玄武", "九地", "九天"}
	stars       = [...]string{"天蓬", "天芮", "天冲", "天辅", "天禽", "天心", "天柱", "天任", "天英"}
	doors       = [...]string{"休", "生", "伤", "杜", "景", "死", "惊", "开"}
)

func lodged(i int) int {
	if i == centre {
		return kun
	}
	return i
}

func (c *Chart) place(hour, step int) {
	xun, elapsed := hour/10, hour%10
	c.Xunshou = yiqi[xun]
	lead, target := 0, 0
	for i, item := range yiqi {
		n := (c.Ju.Number - 1 + step*i + 9) % 9
		c.Palaces[n] = Palace{
			Number: n + 1, Palace: palaceNames[n], Row: grid[n][0], Col: grid[n][1],
			Earth: []string{item}, Heaven: []string{},
		}
		if i == xun {
			lead = n
		}
		if strings.HasSuffix(item, stems[elapsed]) {
			target = n
		}
	}
	if elapsed == 0 {
		target = lead
	}
	c.Palaces[kun].Earth = append(c.Palaces[kun].Earth, c.Palaces[centre].Earth[0])

	// 九星按宫号飞布，值符星落中五时也保留本宫。
	c.Zhifu = Zhifu{Star: stars[lead], Palace: palaceNames[target]}
	for i := range stars {
		c.Palaces[(target+i)%9].Star = stars[(lead+i)%9]
	}

	// 值使从真实旬首宫起飞，只有落点寄宫；其余门和天盘才沿外圈转动。
	landing := lodged((lead + step*elapsed + 9) % 9)
	sourceAt := slices.Index(ring[:], lodged(lead))
	targetAt := slices.Index(ring[:], lodged(target))
	doorAt := slices.Index(ring[:], landing)
	c.Zhishi = Zhishi{Door: doors[sourceAt], Palace: palaceNames[landing]}
	c.Palaces[landing].IsZhishi = true
	for i := range ring {
		from := (sourceAt + i) % 8
		cell := &c.Palaces[ring[(targetAt+i)%8]]
		cell.God = gods[(step*i+8)%8]
		cell.Heaven = slices.Clone(c.Palaces[ring[from]].Earth)
		c.Palaces[ring[(doorAt+i)%8]].Door = doors[from]
	}
}
