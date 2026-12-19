// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package webwindow

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var (
	findWindowEx  = user32.NewProc("FindWindowExW")
	getForeground = user32.NewProc("GetForegroundWindow")
	setProp       = user32.NewProc("SetPropW")
	getProp       = user32.NewProc("GetPropW")
	edgeMark, _   = windows.UTF16PtrFromString(className + ".Edge")
)

func edgeExecutable() string {
	isFile := func(path string) bool { st, err := os.Stat(path); return err == nil && st.Mode().IsRegular() }
	for _, root := range []registry.Key{registry.CURRENT_USER, registry.LOCAL_MACHINE} {
		key, err := registry.OpenKey(root, `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe`, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		path, _, err := key.GetStringValue("")
		key.Close()
		if err == nil && isFile(path) {
			return path
		}
	}
	for _, key := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		if dir := os.Getenv(key); dir != "" {
			path := filepath.Join(dir, "Microsoft", "Edge", "Application", "msedge.exe")
			if isFile(path) {
				return path
			}
		}
	}
	return ""
}

func edgeProcesses(pid uint32) map[uint32]bool {
	// Edge 启动器可能把应用窗口交给同名子进程后立即退出。
	ids := map[uint32]bool{pid: true}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return ids
	}
	defer windows.CloseHandle(snap)
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(snap, &entry); err == nil; err = windows.Process32Next(snap, &entry) {
		if entry.ParentProcessID == pid && windows.UTF16ToString(entry.ExeFile[:]) == "msedge.exe" {
			ids[entry.ProcessID] = true
		}
	}
	return ids
}

func edgeWindow(pid uint32) uintptr {
	var owners map[uint32]bool
	if pid != 0 {
		owners = edgeProcesses(pid)
	}
	class, _ := windows.UTF16PtrFromString("Chrome_WidgetWin_1")
	var handle uintptr
	for {
		handle, _, _ = findWindowEx.Call(0, handle, uintptr(unsafe.Pointer(class)), 0)
		if handle == 0 {
			return 0
		}
		if pid == 0 {
			if marked, _, _ := getProp.Call(handle, uintptr(unsafe.Pointer(edgeMark))); marked != 0 {
				return handle
			}
			continue
		}
		var owner uint32
		hwnd := windows.HWND(handle)
		windows.GetWindowThreadProcessId(hwnd, &owner)
		if owners[owner] && windows.IsWindowVisible(hwnd) {
			return handle
		}
	}
}

type edgeResize struct {
	stable, pending rect
}

func (e *edgeResize) settled(r rect, dragging bool) bool {
	if dragging || r == e.stable {
		e.pending = rect{}
		return false
	}
	// 有些 Edge 版本自己处理拖动，不能单靠系统的移动状态判断结束。
	if e.pending != r {
		e.pending = r
		return false
	}
	e.pending = rect{}
	return true
}

func edgeDragging(handle uintptr, thread uint32) bool {
	const inMoveSize = 0x0002
	var info windows.GUIThreadInfo
	info.Size = uint32(unsafe.Sizeof(info))
	return windows.GetGUIThreadInfo(thread, &info) == nil &&
		(info.Flags&inMoveSize != 0 || info.Capture == windows.HWND(handle))
}

func runEdge(target, profile, path string, focus func()) error {
	program := edgeExecutable()
	if program == "" {
		return errors.New("未找到 WebView2 或 Microsoft Edge，请安装 WebView2 运行时后重试")
	}
	// 独立配置目录防止启动请求被用户正在使用的 Edge 进程接管。
	cmd := exec.Command(program, "--user-data-dir="+profile, "--no-first-run", "--no-default-browser-check",
		"--disable-background-mode", "--disable-sync", fmt.Sprintf("--window-size=%d,%d", width, height), "--app="+target)
	if cmd.Start() != nil {
		return errors.New("无法启动 Microsoft Edge 应用窗口")
	}
	defer cmd.Process.Release()
	pid := uint32(cmd.Process.Pid)
	var handle uintptr
	for range 150 {
		handle = edgeWindow(pid)
		if handle != 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if handle == 0 {
		return errors.New("未能打开 Microsoft Edge 应用窗口")
	}
	if _, err := windows.GetWindowThreadProcessId(windows.HWND(handle), &pid); err != nil {
		return errors.New("无法识别 Edge 窗口")
	}
	setProp.Call(handle, uintptr(unsafe.Pointer(edgeMark)), 1)
	appWindow.Store(handle)
	defer appWindow.Store(0)
	// Edge 可能沿用浏览器自己记住的位置。首次打开时以客户端工作区为准。
	adjustWindow(handle, !readBounds(path).restore(handle), rect{})
	resize := edgeResize{stable: windowRect(handle)}
	// 浏览器关闭应用窗口后可能仍驻留，接口的生存期应跟随窗口。
	var last bounds
	var active bool
	for windows.IsWindow(windows.HWND(handle)) {
		var owner uint32
		thread, _ := windows.GetWindowThreadProcessId(windows.HWND(handle), &owner)
		if owner != pid {
			break
		}
		foreground, _, _ := getForeground.Call()
		if foreground == handle && !active {
			focus()
		}
		active = foreground == handle
		if !normalWindow(handle) {
			resize = edgeResize{}
		} else if resize.settled(windowRect(handle), edgeDragging(handle, thread)) {
			adjustWindow(handle, false, resize.stable)
			resize.stable = windowRect(handle)
		}
		if b := snapshot(handle); b.valid() {
			last = b
		}
		time.Sleep(100 * time.Millisecond)
	}
	last.save(path)
	return nil
}
