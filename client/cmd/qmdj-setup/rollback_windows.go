package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
)

// Inno 回滚新增文件，却可能保留刚刚覆盖的新版程序。备份留在同一卷，
// 这样即使更新途中空间耗尽，也能用重命名还原原程序。
func preserveProgram(dir string) (func(bool) error, error) {
	if !hasProgram(dir) {
		return func(bool) error { return nil }, nil
	}
	path := filepath.Join(dir, "qmdj.exe")
	src, err := os.Open(path)
	if err != nil {
		return nil, pathError(err)
	}
	defer src.Close()
	backup, err := os.CreateTemp(dir, ".old-")
	if err != nil {
		return nil, pathError(err)
	}
	saved := backup.Name()
	_, err = io.Copy(backup, src)
	if err == nil {
		err = backup.Sync()
	}
	if closeErr := backup.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(saved)
		return nil, pathError(err)
	}
	return func(success bool) error {
		if success {
			if err := os.Remove(saved); err != nil {
				return errors.New("无法清理旧版备份，请关闭占用安装目录的程序后重试。")
			}
			return nil
		}
		// 不覆盖其他进程放进来的无关文件。
		if _, err := os.Lstat(path); os.IsNotExist(err) || hasProgram(dir) {
			if os.Rename(saved, path) == nil {
				return nil
			}
		}
		return errors.New("无法恢复旧版程序，已保留备份。请关闭占用安装目录的程序后重试。")
	}, nil
}
