package paipan

import "fmt"

type SolarInput struct {
	Year   int `json:"year"`
	Month  int `json:"month"`
	Day    int `json:"day"`
	Hour   int `json:"hour"`
	Minute int `json:"minute"`
}

type LunarDate struct {
	Year        int  `json:"year"`
	Month       int  `json:"month"`
	Day         int  `json:"day"`
	IsLeapMonth bool `json:"is_leap_month"`
}

type LunarInput struct {
	LunarDate
	Hour   int `json:"hour"`
	Minute int `json:"minute"`
}

type LunarInfo struct {
	LunarDate
	Text   string `json:"text"`
	Zodiac string `json:"zodiac"`
}

type Pillars struct {
	Year  string `json:"year"`
	Month string `json:"month"`
	Day   string `json:"day"`
	Hour  string `json:"hour"`
}

type GanzhiInput struct {
	Pillars
	Jieqi string `json:"jieqi"`
}

type Ju struct {
	Number int    `json:"number"`
	Palace string `json:"palace"`
}

type Zhifu struct {
	Star   string `json:"star"`
	Palace string `json:"palace"`
}

type Zhishi struct {
	Door   string `json:"door"`
	Palace string `json:"palace"`
}

type Palace struct {
	Number   int      `json:"number"`
	Palace   string   `json:"palace"`
	Row      int      `json:"row"`
	Col      int      `json:"col"`
	God      string   `json:"god"`
	Door     string   `json:"door"`
	IsZhishi bool     `json:"is_zhishi"`
	Star     string   `json:"star"`
	Earth    []string `json:"earth"`
	Heaven   []string `json:"heaven"`
}

type Chart struct {
	BoardKey string      `json:"board_key"`
	Header   string      `json:"header"`
	Pillars  Pillars     `json:"pillars"`
	Jieqi    string      `json:"jieqi"`
	Dun      string      `json:"dun"`
	Yuan     string      `json:"yuan"`
	Ju       Ju          `json:"ju"`
	Xunshou  string      `json:"xunshou"`
	Zhifu    Zhifu       `json:"zhifu"`
	Zhishi   Zhishi      `json:"zhishi"`
	Solar    *SolarInput `json:"solar"`
	Lunar    *LunarInfo  `json:"lunar"`
	Palaces  [9]Palace   `json:"palaces"`
}

type InputError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *InputError) Error() string { return e.Message }

func invalid(code, message string, args ...any) error {
	return &InputError{Code: code, Message: fmt.Sprintf(message, args...)}
}
