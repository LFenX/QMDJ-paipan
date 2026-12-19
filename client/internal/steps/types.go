package steps

import "github.com/LFenX/QMDJ-paipan/client/internal/paipan"

type Result struct {
	Key      string    `json:"key"`
	Standard bool      `json:"standard"`
	Calendar *Calendar `json:"calendar"`
	Pillars  Pillars   `json:"pillars"`
	Dingju   Dingju    `json:"dingju"`
	Dipan    Dipan     `json:"dipan"`
	Xunshou  Xunshou   `json:"xunshou"`
	Shigan   Shigan    `json:"shigan"`
	Tianpan  Tianpan   `json:"tianpan"`
	Bashen   Bashen    `json:"bashen"`
	Jiuxing  Jiuxing   `json:"jiuxing"`
	Bamen    Bamen     `json:"bamen"`
	Palaces  [9]Palace `json:"palaces"`
	Grids    Grids     `json:"grids"`
}

type Calendar struct {
	Solar   Solar   `json:"solar"`
	Lunar   Lunar   `json:"lunar"`
	Jieqi   Jieqi   `json:"jieqi"`
	Shichen Shichen `json:"shichen"`
}

type Solar struct {
	paipan.SolarInput
	Weekday    string `json:"weekday"`
	DayOfYear  int    `json:"day_of_year"`
	IsLeapYear bool   `json:"is_leap_year"`
}

type Lunar struct {
	paipan.LunarInfo
	MonthDays     int `json:"month_days"`
	YearLeapMonth int `json:"year_leap_month"`
}

type Term struct {
	Name  string  `json:"name"`
	Index int     `json:"index"`
	Kind  string  `json:"kind"`
	Start *string `json:"start"`
}

type Jieqi struct {
	Term
	MinutesSinceStart *int `json:"minutes_since_start"`
	Next              Next `json:"next"`
}

type Next struct {
	Term
	MinutesUntil *int `json:"minutes_until"`
}

type Shichen struct {
	Branch    string `json:"branch"`
	Index     int    `json:"index"`
	StartHour int    `json:"start_hour"`
	EndHour   int    `json:"end_hour"`
}

type Pillars struct {
	Year  Pillar `json:"year"`
	Month Pillar `json:"month"`
	Day   Pillar `json:"day"`
	Hour  Pillar `json:"hour"`
}

type Pillar struct {
	Text    string    `json:"text"`
	Index   int       `json:"index"`
	Stem    Stem      `json:"stem"`
	Branch  Branch    `json:"branch"`
	Nayin   string    `json:"nayin"`
	Xun     string    `json:"xun"`
	Xunkong [2]string `json:"xunkong"`
}

type Stem struct {
	Text    string `json:"text"`
	Index   int    `json:"index"`
	Yinyang string `json:"yinyang"`
	Wuxing  string `json:"wuxing"`
}

type Branch struct {
	Stem
	Zodiac string `json:"zodiac"`
}

type Dingju struct {
	DayIndex  int    `json:"day_index"`
	Yuan      string `json:"yuan"`
	YuanIndex int    `json:"yuan_index"`
	DayInYuan int    `json:"day_in_yuan"`
	Jieqi     string `json:"jieqi"`
	Dun       string `json:"dun"`
	Direction int    `json:"direction"`
	JuOptions [3]int `json:"ju_options"`
	Ju        int    `json:"ju"`
	JuPalace  string `json:"ju_palace"`
	JuName    string `json:"ju_name"`
}

type Dipan struct {
	StartPalace int       `json:"start_palace"`
	Flight      [9]int    `json:"flight"`
	Sequence    [9]string `json:"sequence"`
	ByPalace    [9]string `json:"by_palace"`
	LodgePalace int       `json:"lodge_palace"`
}

type Xunshou struct {
	Xun          string `json:"xun"`
	Text         string `json:"text"`
	XunIndex     int    `json:"xun_index"`
	Elapsed      int    `json:"elapsed"`
	Palace       int    `json:"palace"`
	LodgedPalace int    `json:"lodged_palace"`
}

type Shigan struct {
	Stem         string `json:"stem"`
	IsJia        bool   `json:"is_jia"`
	Palace       int    `json:"palace"`
	LodgedPalace int    `json:"lodged_palace"`
}

type Tianpan struct {
	Rotation int     `json:"rotation"`
	Moves    [8]Move `json:"moves"`
}

type Move struct {
	From  int      `json:"from"`
	To    int      `json:"to"`
	Items []string `json:"items"`
}

type Bashen struct {
	StartPalace int        `json:"start_palace"`
	Direction   int        `json:"direction"`
	ByPalace    [9]*string `json:"by_palace"`
}

type Jiuxing struct {
	Zhifu       string    `json:"zhifu"`
	StartPalace int       `json:"start_palace"`
	Shift       int       `json:"shift"`
	ByPalace    [9]string `json:"by_palace"`
}

type Bamen struct {
	Zhishi      string     `json:"zhishi"`
	StartPalace int        `json:"start_palace"`
	Steps       int        `json:"steps"`
	Direction   int        `json:"direction"`
	Path        []int      `json:"path"`
	RawPalace   int        `json:"raw_palace"`
	Palace      int        `json:"palace"`
	Lodged      bool       `json:"lodged"`
	Rotation    int        `json:"rotation"`
	ByPalace    [9]*string `json:"by_palace"`
}

type Palace struct {
	Number           int    `json:"number"`
	Palace           string `json:"palace"`
	Row              int    `json:"row"`
	Col              int    `json:"col"`
	Trigram          string `json:"trigram"`
	Direction        string `json:"direction"`
	Wuxing           string `json:"wuxing"`
	RingPosition     *int   `json:"ring_position"`
	FlightOrder      int    `json:"flight_order"`
	God              *God   `json:"god"`
	Star             Star   `json:"star"`
	Door             *Door  `json:"door"`
	Earth            []Item `json:"earth"`
	Heaven           []Item `json:"heaven"`
	HeavenFromPalace *int   `json:"heaven_from_palace"`
}

type God struct {
	Text  string `json:"text"`
	Index int    `json:"index"`
}

type Star struct {
	Text       string  `json:"text"`
	Index      int     `json:"index"`
	HomePalace int     `json:"home_palace"`
	IsZhifu    bool    `json:"is_zhifu"`
	Wuxing     *string `json:"wuxing"`
	ToPalace   *string `json:"to_palace"`
	AtHome     bool    `json:"at_home"`
}

type Door struct {
	Text       string  `json:"text"`
	Index      int     `json:"index"`
	HomePalace int     `json:"home_palace"`
	IsZhishi   bool    `json:"is_zhishi"`
	Wuxing     *string `json:"wuxing"`
	ToPalace   *string `json:"to_palace"`
	AtHome     bool    `json:"at_home"`
	AtOpposite bool    `json:"at_opposite"`
}

type Item struct {
	Text       string `json:"text"`
	FromPalace int    `json:"from_palace"`
	Stem       Stem   `json:"stem"`
	Order      int    `json:"order"`
	Kind       string `json:"kind"`
}

type Grids struct {
	Palace          [3][3]int      `json:"palace"`
	God             [3][3]*string  `json:"god"`
	GodIndex        [3][3]*int     `json:"god_index"`
	Star            [3][3]string   `json:"star"`
	StarIndex       [3][3]int      `json:"star_index"`
	Door            [3][3]*string  `json:"door"`
	DoorIndex       [3][3]*int     `json:"door_index"`
	Heaven          [3][3][]string `json:"heaven"`
	HeavenStemIndex [3][3][]int    `json:"heaven_stem_index"`
	Earth           [3][3][]string `json:"earth"`
	EarthStemIndex  [3][3][]int    `json:"earth_stem_index"`
}
