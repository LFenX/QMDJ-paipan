package update

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"

	"golang.org/x/sys/windows"
)

func openNotes(url string) {
	target, _ := windows.UTF16PtrFromString(url)
	_ = windows.ShellExecute(0, nil, target, nil, nil, windows.SW_SHOWNORMAL)
}

func launch(path, want string) error {
	return verified(path, want, func() error {
		cmd := exec.Command(path, "--update")
		cmd.Dir = filepath.Dir(path)
		if cmd.Start() != nil {
			return errors.New("无法启动安装程序，请重新下载后再试。")
		}
		_ = cmd.Process.Release()
		return nil
	})
}

func verified(path, want string, start func() error) error {
	// 从复核文件到启动期间保持只读共享，防止已下载的文件在重启前被替换。
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return errHash
	}
	h, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return errHash
	}
	file := os.NewFile(uintptr(h), path)
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxInstaller {
		return errHash
	}
	sha := sha256.New()
	if _, err = io.Copy(sha, file); err != nil || hex.EncodeToString(sha.Sum(nil)) != want {
		return errHash
	}
	return start()
}
