//go:build !windows

package update

import (
	"errors"
	"os"
)

// 通用接口和下载校验可在其他平台测试，安装包只能在 Windows 上执行。
func openInstaller(path string) (*os.File, error) { return os.Open(path) }
func openNotes(string)                            {}
func launch(string) error                         { return errors.New("安装包仅适用于 Windows。") }
