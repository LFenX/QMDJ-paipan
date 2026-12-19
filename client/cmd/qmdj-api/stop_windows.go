package main

import (
	"errors"

	"golang.org/x/sys/windows"
)

// 计划任务可能没有控制台，命名事件可以跨登录会话通知同一监听地址的进程收尾。
// 保留系统按创建者身份分配的访问权限，不在 HTTP 监听器中开放停止操作。
func stopEvent(address string) *uint16 {
	return windows.StringToUTF16Ptr(`Global\QMDJ-API-stop-` + address)
}

func requestStop(address string) error {
	event, err := windows.OpenEvent(windows.EVENT_MODIFY_STATE, false, stopEvent(address))
	if err != nil {
		return errors.New("未找到对应的服务或没有停止权限")
	}
	defer windows.CloseHandle(event)
	if windows.SetEvent(event) != nil {
		return errors.New("无法发送停止通知")
	}
	return nil
}

func watchStop(address string, stop func()) (func(), error) {
	event, err := windows.CreateEvent(nil, 1, 0, stopEvent(address))
	if err != nil {
		if event != 0 {
			windows.CloseHandle(event)
		}
		return nil, errors.New("无法创建停止事件")
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		if result, err := windows.WaitForSingleObject(event, windows.INFINITE); err == nil && result == windows.WAIT_OBJECT_0 {
			stop()
		}
	}()
	return func() {
		windows.SetEvent(event)
		<-done
		windows.CloseHandle(event)
	}, nil
}
