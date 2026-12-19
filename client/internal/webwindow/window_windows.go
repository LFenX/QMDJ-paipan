// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package webwindow

import (
	"errors"
	"path/filepath"
	"runtime"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
	"github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

const (
	className       = "LFenX.QMDJ.Paipan"
	wmSize          = 0x0005
	wmMove          = 0x0003
	wmActivate      = 0x0006
	wmSetFocus      = 0x0007
	wmGetMinMaxInfo = 0x0024
	wmSizing        = 0x0214
	wmEnterSizeMove = 0x0231
	wmExitSizeMove  = 0x0232
	wmAdjustSize    = 0x8000
	wmDPIChanged    = 0x02e0
	wmClose         = 0x0010
	wmDestroy       = 0x0002
)

var (
	registerClass       = user32.NewProc("RegisterClassExW")
	unregisterClass     = user32.NewProc("UnregisterClassW")
	createWindow        = user32.NewProc("CreateWindowExW")
	destroyWindow       = user32.NewProc("DestroyWindow")
	defWindowProc       = user32.NewProc("DefWindowProcW")
	getMessage          = user32.NewProc("GetMessageW")
	translateMessage    = user32.NewProc("TranslateMessage")
	dispatchMessage     = user32.NewProc("DispatchMessageW")
	postQuitMessage     = user32.NewProc("PostQuitMessage")
	showWindow          = user32.NewProc("ShowWindow")
	loadImage           = user32.NewProc("LoadImageW")
	systemMetrics       = user32.NewProc("GetSystemMetrics")
	setForegroundWindow = user32.NewProc("SetForegroundWindow")
	findWindow          = user32.NewProc("FindWindowW")
	isIconic            = user32.NewProc("IsIconic")
	setWindowPos        = user32.NewProc("SetWindowPos")
	loadCursor          = user32.NewProc("LoadCursorW")
	setDPIAware         = user32.NewProc("SetProcessDpiAwarenessContext")
	noWebView           = errors.New("无法启动 WebView2")
)

type message struct {
	Window         uintptr
	Message        uint32
	WParam, LParam uintptr
	Time           uint32
	Point          point
	Private        uint32
}

type windowClass struct {
	Size, Style                        uint32
	Procedure                          uintptr
	ClassExtra, WindowExtra            int32
	Instance, Icon, Cursor, Background uintptr
	MenuName, ClassName                *uint16
	SmallIcon                          uintptr
}

type minMaxInfo struct {
	Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize point
}

func SingleInstance(run func() error) error {
	return SingleWindow(className, "", run)
}

func SingleWindow(class, wizardTitle string, run func() error) error {
	name, _ := windows.UTF16PtrFromString(`Local\` + class)
	mutex, err := windows.CreateMutex(nil, false, name)
	if mutex == 0 {
		return errors.New("无法检查已有窗口")
	}
	defer windows.CloseHandle(mutex)
	if !errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return run()
	}
	// 另一个进程可能刚拿到互斥锁，还没来得及创建窗口。
	for range 160 {
		if focusExisting(class, wizardTitle) {
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	return errors.New("已有窗口暂时没有响应，请稍后再试")
}

func existingWindow(class string) uintptr {
	name, _ := windows.UTF16PtrFromString(class)
	handle, _, _ := findWindow.Call(uintptr(unsafe.Pointer(name)), 0)
	if handle == 0 && class == className {
		return edgeWindow(0)
	}
	return handle
}

func focusExisting(class, wizardTitle string) bool {
	handle := existingWindow(class)
	if handle == 0 && wizardTitle != "" {
		name, _ := windows.UTF16PtrFromString("TWizardForm")
		title, _ := windows.UTF16PtrFromString(wizardTitle)
		handle, _, _ = findWindow.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(title)))
	}
	if handle == 0 {
		return false
	}
	if minimized, _, _ := isIconic.Call(handle); minimized != 0 {
		showWindow.Call(handle, 9)
	} else {
		showWindow.Call(handle, 5)
	}
	setForegroundWindow.Call(handle)
	return true
}

func RequestClose() {
	if hwnd := existingWindow(className); hwnd != 0 {
		postWindowMessage(hwnd, wmClose)
	}
}

func Run(title, target, dir string, focus func()) error {
	if setDPIAware.Find() == nil {
		setDPIAware.Call(^uintptr(3))
	}
	path := filepath.Join(dir, "window.json")
	if version, err := webviewloader.GetAvailableCoreWebView2BrowserVersionString(""); err == nil && version != "" {
		if err := nativeWindow(title, target, filepath.Join(dir, "WebView2"), path, nil, focus); !errors.Is(err, noWebView) {
			return err
		}
	}
	return runEdge(target, filepath.Join(dir, "Edge"), path, focus)
}

// appIcon 取打包脚本写入 exe 的 1 号图标，没有时使用系统默认图标。metric 是图标宽度的系统参数编号。
func appIcon(module windows.Handle, metric uintptr) uintptr {
	size, _, _ := systemMetrics.Call(metric)
	icon, _, _ := loadImage.Call(uintptr(module), 1, 1, size, size, 0x8000)
	return icon
}

func nativeWindow(title, target, profile, path string, dialog *Dialog, focus func()) (err error) {
	// 创建窗口、WebView2 的 COM 调用与消息泵需要留在同一个线程。
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	class, w, h, style := className, width, height, uintptr(styleResizable)
	if dialog != nil {
		class, w, h, style = dialog.Class, dialog.Width, dialog.Height, 0x00ca0000
	}
	var failed bool
	var commands = make(chan string, 16)
	loaded := dialog == nil
	var module windows.Handle
	if windows.GetModuleHandleEx(windows.GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, nil, &module) != nil {
		return errors.New("无法加载窗口模块")
	}
	view := edge.NewChromium()
	view.DataPath = profile
	view.AdditionalBrowserArgs = []string{"--no-first-run", "--disable-extensions", "--disable-sync", "--disable-background-networking"}
	// 库的默认错误处理会直接退出进程，需要将初始化失败交回启动器以便改用 Edge。
	view.SetErrorCallback(func(error) { panic(noWebView) })
	defer func() {
		if failure := recover(); failure != nil {
			if failure != noWebView {
				panic(failure)
			}
			err = noWebView
		}
	}()
	ready := false
	adjusting := false
	var dragStart rect
	proc := windows.NewCallback(func(handle, msg, wParam, lParam uintptr) uintptr {
		switch msg {
		case wmActivate:
			if ready && focus != nil && wParam&0xffff != 0 {
				focus()
			}
		case wmDialogMessage:
			if dialog != nil && ready {
				select {
				case command := <-commands:
					response, close := dialog.Message(handle, command)
					if response != "" {
						loaded = true
						view.Eval("window.render(" + response + ")")
					}
					if close {
						postWindowMessage(handle, wmClose)
					}
				default:
				}
			}
			return 0
		case wmDialogTimeout:
			if loaded {
				return 0
			}
			fallthrough
		case wmDialogFailure:
			if dialog != nil {
				failed = true
				postQuitMessage.Call(0)
				return 0
			}
		case wmAdjustSize:
			if dialog == nil && !adjusting && dragStart == (rect{}) {
				adjusting = true
				adjustWindow(handle, false, rect{})
				adjusting = false
			}
			return 0
		case wmSize:
			// 等系统完成贴边分屏或还原后再检查，避免把分屏误判为普通窗口。
			if dialog == nil && wParam == 0 && !adjusting && dragStart == (rect{}) {
				postWindowMessage(handle, wmAdjustSize)
			}
			if ready {
				if wParam == 1 {
					_ = view.Hide()
				} else {
					_ = view.Show()
					view.Resize()
				}
			}
			return 0
		case wmMove:
			if ready {
				_ = view.NotifyParentWindowPositionChanged()
			}
		case wmSetFocus:
			if ready {
				view.Focus()
			}
		case wmGetMinMaxInfo:
			if dialog != nil || !normalWindow(handle) {
				break
			}
			limits := *(**minMaxInfo)(unsafe.Pointer(&lParam))
			size := windowGeometry(handle).fitHeight(0)
			limits.MinTrackSize = point{min(size.X, limits.MaxTrackSize.X), min(size.Y, limits.MaxTrackSize.Y)}
			return 0
		case wmEnterSizeMove:
			if dialog == nil {
				dragStart = windowRect(handle)
			}
		case wmExitSizeMove:
			if dialog == nil {
				dragStart = rect{}
				postWindowMessage(handle, wmAdjustSize)
			}
		case wmSizing:
			if dialog != nil || !normalWindow(handle) {
				break
			}
			proposed := *(**rect)(unsafe.Pointer(&lParam))
			start := dragStart
			if start == (rect{}) {
				start = windowRect(handle)
			}
			*proposed = windowGeometry(handle).resize(*proposed, wParam, start)
			return 1
		case wmDPIChanged:
			suggested := *(**rect)(unsafe.Pointer(&lParam))
			position(handle, *suggested)
			return 0
		case wmClose:
			if !ready || (dialog != nil && dialog.Busy()) {
				return 0
			}
			if dialog == nil {
				snapshot(handle).save(path)
			}
		case wmDestroy:
			ready = false
			view.ShuttingDown()
			postQuitMessage.Call(0)
			return 0
		}
		result, _, _ := defWindowProc.Call(handle, msg, wParam, lParam)
		return result
	})
	cursor, _, _ := loadCursor.Call(0, 32512)
	name, _ := windows.UTF16PtrFromString(class)
	wc := windowClass{Procedure: proc, Instance: uintptr(module), Cursor: cursor, Background: 6, ClassName: name,
		Icon: appIcon(module, 11), SmallIcon: appIcon(module, 49)}
	wc.Size = uint32(unsafe.Sizeof(wc))
	if atom, _, _ := registerClass.Call(uintptr(unsafe.Pointer(&wc))); atom == 0 {
		return errors.New("注册客户端窗口失败")
	}
	defer unregisterClass.Call(uintptr(unsafe.Pointer(name)), uintptr(module))

	bounds := initialRect(int32(w), int32(h), style)
	caption, _ := windows.UTF16PtrFromString(title)
	handle, _, _ := createWindow.Call(0, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(caption)), style,
		uintptr(bounds.Left), uintptr(bounds.Top), uintptr(bounds.Right-bounds.Left), uintptr(bounds.Bottom-bounds.Top),
		0, 0, uintptr(module), 0)
	if handle == 0 {
		return errors.New("创建客户端窗口失败")
	}
	defer func() {
		if windows.IsWindow(windows.HWND(handle)) {
			destroyWindow.Call(handle)
		}
	}()
	if dialog != nil || !readBounds(path).restore(handle) {
		showWindow.Call(handle, showNormal)
	} else {
		// 在嵌入网页前迁移旧的横向尺寸，避免先绘制横版再切回竖版。
		adjustWindow(handle, false, rect{})
	}
	if !view.Embed(handle) {
		return noWebView
	}
	view.SetBackgroundColour(0xfa, 0xf9, 0xf5, 255)
	if settings, err := view.GetSettings(); err == nil {
		_ = settings.PutAreDefaultContextMenusEnabled(false)
		_ = settings.PutAreDevToolsEnabled(false)
		_ = settings.PutIsStatusBarEnabled(false)
		_ = settings.PutIsSwipeNavigationEnabled(false)
	}
	ready = true
	_ = view.Show()
	view.Resize()
	if dialog == nil {
		appWindow.Store(handle)
		defer appWindow.Store(0)
		view.Navigate(target)
	} else {
		view.ProcessFailedCallback = func(_ *edge.ICoreWebView2, _ *edge.ICoreWebView2ProcessFailedEventArgs) {
			postWindowMessage(handle, wmDialogFailure)
		}
		view.MessageCallback = func(message string, _ *edge.ICoreWebView2, args *edge.ICoreWebView2WebMessageReceivedEventArgs) {
			source, err := args.GetSource()
			if err != nil || source != "about:blank" || len(message) > 128 {
				return
			}
			// 系统选目录对话框必须离开 WebView2 回调后再打开，避免嵌套消息循环。
			select {
			case commands <- message:
				postWindowMessage(handle, wmDialogMessage)
			default:
			}
		}
		timer := time.AfterFunc(20*time.Second, func() { postWindowMessage(handle, wmDialogTimeout) })
		defer timer.Stop()
		view.NavigateToString(dialog.HTML)
	}
	var next message
	for {
		got, _, _ := getMessage.Call(uintptr(unsafe.Pointer(&next)), 0, 0, 0)
		if int32(got) <= 0 {
			if failed {
				return noWebView
			}
			return nil
		}
		translateMessage.Call(uintptr(unsafe.Pointer(&next)))
		dispatchMessage.Call(uintptr(unsafe.Pointer(&next)))
	}
}
