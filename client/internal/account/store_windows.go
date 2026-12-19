// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package account

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

type ProtectedFile string

func protect(value []byte, encrypt bool) ([]byte, error) {
	if len(value) == 0 || len(value) > 65536 {
		return nil, errors.New("账号状态长度无效")
	}
	input := windows.DataBlob{Size: uint32(len(value)), Data: &value[0]}
	var output windows.DataBlob
	var err error
	// 凭据只属于当前 Windows 用户，不使用整机共享的保护范围。
	if encrypt {
		err = windows.CryptProtectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	} else {
		err = windows.CryptUnprotectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	}
	runtime.KeepAlive(value)
	if err != nil {
		return nil, err
	}
	buffer := unsafe.Slice(output.Data, int(output.Size))
	defer func() { clear(buffer); windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(output.Data)))) }()
	return append([]byte(nil), buffer...), nil
}

func (path ProtectedFile) Load() ([]byte, error) {
	f, err := os.Open(string(path))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 65537))
	if err != nil {
		return nil, err
	}
	return protect(data, false)
}

func (path ProtectedFile) Save(data []byte) error {
	blob, err := protect(data, true)
	if err != nil {
		return err
	}
	dir := filepath.Dir(string(path))
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	// 同目录写完密文再替换，断电时旧的登录状态仍可读取。
	tmp, err := os.CreateTemp(dir, ".account-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, writeErr := tmp.Write(blob)
	closeErr := tmp.Close()
	if writeErr != nil {
		return writeErr
	}
	if closeErr != nil {
		return closeErr
	}
	from, err := windows.UTF16PtrFromString(tmp.Name())
	if err != nil {
		return err
	}
	to, err := windows.UTF16PtrFromString(string(path))
	if err != nil {
		return err
	}
	return windows.MoveFileEx(from, to, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH)
}

func (path ProtectedFile) Clear() error {
	err := os.Remove(string(path))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
