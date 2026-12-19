// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import "golang.org/x/sys/windows/registry"

func systemProxy() string {
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer key.Close()
	if enabled, _, err := key.GetIntegerValue("ProxyEnable"); err != nil || enabled == 0 {
		return ""
	}
	server, _, _ := key.GetStringValue("ProxyServer")
	return server
}
