package webwindow

import (
	"errors"
	"time"

	"github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

type Dialog struct {
	Class, Title, HTML string
	Width, Height      int
	Message            func(handle uintptr, command string) (response string, close bool)
	Busy               func() bool
}

const (
	wmDialogMessage = 0x8001 + iota
	wmDialogFailure
	wmDialogTimeout
)

var postMessage = user32.NewProc("PostMessageW")

func postWindowMessage(handle, msg uintptr) {
	postMessage.Call(handle, msg, 0, 0)
}

func (dialog *Dialog) Show(profile string) error {
	if setDPIAware.Find() == nil {
		setDPIAware.Call(^uintptr(3))
	}
	if v, err := webviewloader.GetAvailableCoreWebView2BrowserVersionString(""); err != nil || v == "" {
		return noWebView
	}
	return nativeWindow(dialog.Title, "", profile, "", dialog, nil)
}

func CloseClient(class string, timeout time.Duration) error {
	name, _ := windows.UTF16PtrFromString(`Local\` + class)
	deadline := time.Now().Add(timeout)
	var sent uintptr
	for time.Now().Before(deadline) {
		// 客户端退出时才释放单实例互斥量，窗口消失时可能还在保存设置。
		mutex, err := windows.OpenMutex(windows.SYNCHRONIZE, false, name)
		if errors.Is(err, windows.ERROR_FILE_NOT_FOUND) {
			return nil
		}
		if err != nil {
			break
		}
		windows.CloseHandle(mutex)
		if hwnd := existingWindow(class); hwnd != 0 && hwnd != sent {
			postWindowMessage(hwnd, wmClose)
			sent = hwnd
		}
		time.Sleep(80 * time.Millisecond)
	}
	return errors.New("奇门遁甲排盘仍在运行。请手动退出后重试。")
}
