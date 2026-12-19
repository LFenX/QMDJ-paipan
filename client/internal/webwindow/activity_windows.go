package webwindow

import (
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	appWindow        atomic.Uintptr
	getLastInput     = user32.NewProc("GetLastInputInfo")
	openInputDesktop = user32.NewProc("OpenInputDesktop")
	closeDesktop     = user32.NewProc("CloseDesktop")
)

func Activity() (bool, time.Time) {
	handle := appWindow.Load()
	foreground, _, _ := getForeground.Call()
	if handle == 0 || foreground != handle {
		return false, time.Time{}
	}
	if minimized, _, _ := isIconic.Call(handle); minimized != 0 {
		return false, time.Time{}
	}
	// 锁屏时无法读取输入桌面。只查询最近操作距今多久，不采集按键或指针内容。
	desktop, _, _ := openInputDesktop.Call(0, 0, 1)
	if desktop == 0 {
		return false, time.Time{}
	}
	closeDesktop.Call(desktop)
	var info struct{ Size, Tick uint32 }
	info.Size = uint32(unsafe.Sizeof(info))
	if ok, _, _ := getLastInput.Call(uintptr(unsafe.Pointer(&info))); ok == 0 {
		return false, time.Time{}
	}
	// LASTINPUTINFO 使用 32 位毫秒计数器，按同样位宽相减才能处理回绕。
	idle := uint32(windows.DurationSinceBoot().Milliseconds()) - info.Tick
	return true, time.Now().Add(-time.Duration(idle) * time.Millisecond)
}
