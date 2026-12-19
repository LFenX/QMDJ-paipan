// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package webwindow

import (
	"encoding/json"
	"os"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/LFenX/QMDJ-paipan/client/internal/localconfig"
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
	monitorFromWindow    = user32.NewProc("MonitorFromWindow")
	getMonitorInfo       = user32.NewProc("GetMonitorInfoW")
	getWindowRect        = user32.NewProc("GetWindowRect")
	getClientRect        = user32.NewProc("GetClientRect")
	isZoomed             = user32.NewProc("IsZoomed")
	isArranged           = user32.NewProc("IsWindowArranged")
	systemParametersInfo = user32.NewProc("SystemParametersInfoW")
	adjustForDPI         = user32.NewProc("AdjustWindowRectExForDpi")
)

const (
	height              = 970
	boardOffset         = 270 - 48
	width               = height - boardOffset
	minWidth, minHeight = 560, 640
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
	if localconfig.Read(path, &b) && b.valid() {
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

func workArea(handle uintptr) rect {
	if handle != 0 {
		var info struct {
			Size          uint32
			Monitor, Work rect
			Flags         uint32
		}
		info.Size = uint32(unsafe.Sizeof(info))
		monitor, _, _ := monitorFromWindow.Call(handle, 2)
		if ok, _, _ := getMonitorInfo.Call(monitor, uintptr(unsafe.Pointer(&info))); ok != 0 {
			return info.Work
		}
	}
	var area rect
	systemParametersInfo.Call(0x30, 0, uintptr(unsafe.Pointer(&area)), 0)
	return area
}

func initialRect(w, h int32, style uintptr) rect {
	area, dpi := workArea(0), dpiFor(0)
	if style != styleResizable {
		return centered(area, frameFor(w, h, dpi, style))
	}
	return geometry{area, dpi, frame(0, 0, dpi)}.initial()
}

func centered(area rect, size point) rect {
	if area.Right <= area.Left || area.Bottom <= area.Top {
		return rect{Right: size.X, Bottom: size.Y}
	}
	w, h := min(size.X, area.Right-area.Left), min(size.Y, area.Bottom-area.Top)
	x, y := area.Left+(area.Right-area.Left-w)/2, area.Top+(area.Bottom-area.Top-h)/2
	return rect{x, y, x + w, y + h}
}

func position(handle uintptr, r rect) {
	setWindowPos.Call(handle, 0, uintptr(r.Left), uintptr(r.Top),
		uintptr(r.Right-r.Left), uintptr(r.Bottom-r.Top), 0x0014)
}

func normalWindow(handle uintptr) bool {
	if minimized, _, _ := isIconic.Call(handle); minimized != 0 {
		return false
	}
	if maximized, _, _ := isZoomed.Call(handle); maximized != 0 {
		return false
	}
	// 贴边分屏也会收到 SIZE_RESTORED，Windows 10 1903 起可单独判断。
	if isArranged.Find() == nil {
		arranged, _, _ := isArranged.Call(handle)
		return arranged == 0
	}
	return true
}

func windowRect(handle uintptr) rect {
	var r rect
	getWindowRect.Call(handle, uintptr(unsafe.Pointer(&r)))
	return r
}

func adjustWindow(handle uintptr, first bool, start rect) {
	if !normalWindow(handle) {
		return
	}
	var outer, client rect
	if ok, _, _ := getWindowRect.Call(handle, uintptr(unsafe.Pointer(&outer))); ok == 0 {
		return
	}
	if ok, _, _ := getClientRect.Call(handle, uintptr(unsafe.Pointer(&client))); ok == 0 {
		return
	}
	// Edge 自绘标题栏，实际非客户区与 WebView2 的系统边框不同。
	inset := point{outer.Right - outer.Left - client.Right, outer.Bottom - outer.Top - client.Bottom}
	g := geometry{workArea(handle), dpiFor(handle), inset}
	target := g.resize(outer, changedEdge(start, outer), start)
	if first {
		target = g.initial()
	}
	if target != outer {
		position(handle, target)
	}
}
