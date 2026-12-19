// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package webwindow

import (
	"encoding/json"
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

type point struct{ X, Y int32 }
type rect struct{ Left, Top, Right, Bottom int32 }
type placement struct {
	Length, Flags, ShowCmd   uint32
	MinPosition, MaxPosition point
	NormalPosition           rect
}

type bounds struct {
	Rect      rect
	Maximized bool
}

var (
	user32               = windows.NewLazySystemDLL("user32.dll")
	getPlacement         = user32.NewProc("GetWindowPlacement")
	setPlacement         = user32.NewProc("SetWindowPlacement")
	getDpiForSystem      = user32.NewProc("GetDpiForSystem")
	getDpiForWindow      = user32.NewProc("GetDpiForWindow")
	systemParametersInfo = user32.NewProc("SystemParametersInfoW")
	adjustForDPI         = user32.NewProc("AdjustWindowRectExForDpi")
)

const (
	width, height       = 1000, 880
	minWidth, minHeight = 900, 640
	styleResizable      = 0x00cf0000
	showNormal          = 1
	showMaximized       = 3
)

func (b bounds) valid() bool {
	w := int64(b.Rect.Right) - int64(b.Rect.Left)
	h := int64(b.Rect.Bottom) - int64(b.Rect.Top)
	return w >= 320 && h >= 240 && w <= 32768 && h <= 32768
}

func readBounds(path string) bounds {
	var b bounds
	data, err := os.ReadFile(path)
	if err == nil && json.Unmarshal(data, &b) == nil && b.valid() {
		return b
	}
	return bounds{}
}

func (b bounds) save(path string) {
	if b.valid() {
		data, _ := json.Marshal(b)
		_ = os.WriteFile(path, data, 0600)
	}
}

func snapshot(handle uintptr) bounds {
	var p placement
	p.Length = uint32(unsafe.Sizeof(p))
	if ok, _, _ := getPlacement.Call(handle, uintptr(unsafe.Pointer(&p))); ok == 0 {
		return bounds{}
	}
	// 最小化时保留还原后的正常位置与最大化意图。
	return bounds{Rect: p.NormalPosition, Maximized: p.ShowCmd == showMaximized || p.Flags&2 != 0}
}

func (b bounds) restore(handle uintptr) bool {
	if !b.valid() {
		return false
	}
	// GetWindowPlacement 和 SetWindowPlacement 使用同一套工作区坐标，避免任务栏导致位置逐次漂移。
	p := placement{ShowCmd: showNormal, NormalPosition: b.Rect}
	if b.Maximized {
		p.ShowCmd = showMaximized
	}
	p.Length = uint32(unsafe.Sizeof(p))
	ok, _, _ := setPlacement.Call(handle, uintptr(unsafe.Pointer(&p)))
	return ok != 0
}

func dpiFor(handle uintptr) int32 {
	var dpi uintptr
	if handle != 0 && getDpiForWindow.Find() == nil {
		dpi, _, _ = getDpiForWindow.Call(handle)
	}
	if dpi == 0 && getDpiForSystem.Find() == nil {
		dpi, _, _ = getDpiForSystem.Call()
	}
	if dpi == 0 {
		return 96
	}
	return int32(dpi)
}

func frame(w, h, dpi int32) point { return frameFor(w, h, dpi, styleResizable) }
func frameFor(w, h, dpi int32, style uintptr) point {
	r := rect{Right: w * dpi / 96, Bottom: h * dpi / 96}
	if adjustForDPI.Find() == nil {
		adjustForDPI.Call(uintptr(unsafe.Pointer(&r)), style, 0, 0, uintptr(dpi))
	}
	return point{r.Right - r.Left, r.Bottom - r.Top}
}

func initialRect(width, height int32, style uintptr) rect {
	var area rect
	systemParametersInfo.Call(0x30, 0, uintptr(unsafe.Pointer(&area)), 0)
	size := frameFor(width, height, dpiFor(0), style)
	if area.Right <= area.Left || area.Bottom <= area.Top {
		return rect{Right: size.X, Bottom: size.Y}
	}
	w, h := min(size.X, area.Right-area.Left), min(size.Y, area.Bottom-area.Top)
	x, y := area.Left+(area.Right-area.Left-w)/2, area.Top+(area.Bottom-area.Top-h)/2
	return rect{x, y, x + w, y + h}
}
