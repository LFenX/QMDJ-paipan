//go:build setupfixture

package main

import (
	"os"
	"path/filepath"
)

func main() {
	// 验证更新后确实启动了新文件，但不能启动普通客户端或加载用户的登录状态。
	exe, err := os.Executable()
	if err != nil || os.WriteFile(filepath.Join(filepath.Dir(exe), "opened.txt"), []byte("started"), 0600) != nil {
		os.Exit(1)
	}
}
