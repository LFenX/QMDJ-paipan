package main

import (
	"crypto/rand"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

// 名称同时受 240 字符的安装目录上限和卸载脚本的识别规则约束。
var backupName = regexp.MustCompile("^\\.qmdj-[A-Z2-7]{8}\\.bak$")

func isBackup(path string) bool {
	return backupName.MatchString(filepath.Base(path)) && isProgramFile(path)
}

// 安全软件扫描新复制的可执行文件时，可能短暂禁止删除或重命名。
func retryBackup(action func() error) error {
	deadline := time.Now().Add(5 * time.Second)
	for {
		err := action()
		remaining := time.Until(deadline)
		if err == nil || remaining <= 0 {
			return err
		}
		time.Sleep(min(200*time.Millisecond, remaining))
	}
}

func removeBackup(path string, warn func(string)) {
	err := retryBackup(func() error {
		if !isBackup(path) {
			if _, err := os.Lstat(path); os.IsNotExist(err) {
				return nil
			}
			return occupied
		}
		return os.Remove(path)
	})
	if err != nil {
		warn("暂时无法清理旧版备份，下次安装或卸载时将再次清理。")
	}
}

func cleanBackups(dir string, warn func(string)) {
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		path := filepath.Join(dir, entry.Name())
		if isBackup(path) {
			removeBackup(path, warn)
		}
	}
}

// Inno 回滚新增文件，却可能保留刚刚覆盖的新版程序。备份留在同一卷，
// 这样即使更新途中空间耗尽，也能用重命名还原原程序。
func preserveProgram(dir string, warn func(string)) (func(bool) error, error) {
	cleanBackups(dir, warn)
	if !hasProgram(dir) {
		return func(bool) error { return nil }, nil
	}
	path := filepath.Join(dir, "qmdj.exe")
	src, err := os.Open(path)
	if err != nil {
		return nil, pathError(err)
	}
	defer src.Close()
	saved := filepath.Join(dir, ".qmdj-"+rand.Text()[:8]+".bak")
	backup, err := os.OpenFile(saved, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, pathError(err)
	}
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
			// 安装已经完成，备份被占用不应阻断自动启动。
			removeBackup(saved, warn)
			return nil
		}
		err := retryBackup(func() error {
			// 不覆盖其他进程放进来的无关文件。
			if !isBackup(saved) {
				return occupied
			}
			if _, err := os.Lstat(path); os.IsNotExist(err) || hasProgram(dir) {
				return os.Rename(saved, path)
			}
			return occupied
		})
		if err != nil {
			return errors.New("无法恢复旧版程序，已保留备份。请关闭占用安装目录的程序后重试。")
		}
		return nil
	}, nil
}
