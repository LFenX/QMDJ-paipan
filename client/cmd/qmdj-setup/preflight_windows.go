package main

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// FILE_CREATE 只返回本次新建的目录句柄。按句柄删除空目录，不会误删同名替换物或其他程序写入的内容。
func createProbeDir(dir string) (windows.Handle, error) {
	name, err := windows.NewNTUnicodeString("\\??\\" + dir)
	if err != nil {
		return 0, invalidDir
	}
	attr := windows.OBJECT_ATTRIBUTES{ObjectName: name, Attributes: windows.OBJ_CASE_INSENSITIVE}
	attr.Length = uint32(unsafe.Sizeof(attr))
	var handle windows.Handle
	var status windows.IO_STATUS_BLOCK
	err = windows.NtCreateFile(&handle, windows.DELETE|windows.SYNCHRONIZE, &attr, &status, nil, 0,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, windows.FILE_CREATE,
		windows.FILE_DIRECTORY_FILE|windows.FILE_SYNCHRONOUS_IO_NONALERT, 0, 0)
	if err != nil {
		if code, ok := err.(windows.NTStatus); ok {
			err = code.Errno()
		}
		return 0, pathError(err)
	}
	return handle, nil
}

func probeWrite(dir string) (result error) {
	var created []windows.Handle
	defer func() {
		for i := len(created) - 1; i >= 0; i-- {
			disposition := [4]byte{1}
			err := windows.SetFileInformationByHandle(created[i], windows.FileDispositionInfo, &disposition[0], 4)
			windows.CloseHandle(created[i])
			if err != nil && result == nil {
				result = errors.New("试写目录发生变化，请检查后重选安装位置。")
			}
		}
	}()
	var missing []string
	for parent := dir; ; parent = filepath.Dir(parent) {
		info, err := os.Stat(parent)
		if err == nil {
			if !info.IsDir() {
				return fileInWay
			}
			break
		}
		if !os.IsNotExist(err) {
			return pathError(err)
		}
		if filepath.Dir(parent) == parent {
			return noDrive
		}
		missing = append(missing, parent)
	}
	for i := len(missing) - 1; i >= 0; i-- {
		handle, err := createProbeDir(missing[i])
		if err != nil {
			return err
		}
		created = append(created, handle)
	}
	// 盘符根目录可能只允许建目录，不允许直接写文件。
	name, err := windows.UTF16PtrFromString(filepath.Join(dir, ".qmdj-"+rand.Text()[:8]))
	if err != nil {
		return invalidDir
	}
	f, err := windows.CreateFile(name, windows.GENERIC_WRITE|windows.DELETE, 0, nil, windows.CREATE_NEW,
		windows.FILE_ATTRIBUTE_TEMPORARY|windows.FILE_FLAG_DELETE_ON_CLOSE, 0)
	if err != nil {
		return pathError(err)
	}
	var count uint32
	err = windows.WriteFile(f, []byte{1}, &count, nil)
	closeErr := windows.CloseHandle(f)
	if err != nil {
		return pathError(err)
	}
	if count != 1 || closeErr != nil {
		return noWrite
	}
	return nil
}

func preflight(dir string, existing bool) error {
	if err := validatePath(dir); err != nil {
		return err
	}
	if filepath.Dir(dir) == dir {
		return invalidDir
	}
	// 选择后目录可能已被其他进程占用，更新也不能把无关文件当作本程序。
	if err := available(dir); err != nil {
		return err
	}
	if existing && !hasProgram(dir) {
		return occupied
	}
	return probeWrite(dir)
}

func (c config) selected(raw string) (string, error) {
	dir, err := pickedDir(raw)
	if err != nil {
		return "", err
	}
	if err = c.allowInstall(dir); err != nil {
		return "", err
	}
	if err = preflight(dir, false); err != nil {
		return "", err
	}
	return dir, nil
}
