package main

import (
	"bytes"
	"crypto/sha256"
	"debug/buildinfo"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

// 为卸载程序、临时文件名和结尾的空字符预留空间。Windows 按 UTF-16 计数。
const maxDir = 240

var (
	invalidDir = errors.New("请选择本机上的有效目录，例如 D:\\软件。")
	tooLong    = fmt.Errorf("安装路径过长，请选择较短的位置（最多 %d 个字符，部分符号占两个）。", maxDir)
	noDrive    = errors.New("找不到这个磁盘，请连接磁盘后重试，或换一个安装位置。")
	noWrite    = errors.New("没有写入权限，请换一个可写的目录，或使用默认位置。")
	occupied   = errors.New("安装位置已被其他文件占用，请换一个目录，或使用默认位置。")
	fileInWay  = errors.New("路径中的文件名已被占用，请改选文件夹，或使用默认位置。")
	noSpace    = errors.New("磁盘空间不足，请清理空间后重试，或换一个磁盘。")
	appName    = regexp.MustCompile("(?i)^QMDJ-paipan(-[0-9]+)?$")
)

func pathError(err error) error {
	switch {
	case errors.Is(err, windows.ERROR_DISK_FULL), errors.Is(err, windows.ERROR_HANDLE_DISK_FULL):
		return noSpace
	case errors.Is(err, windows.ERROR_FILENAME_EXCED_RANGE):
		return tooLong
	case errors.Is(err, windows.ERROR_INVALID_DRIVE), errors.Is(err, windows.ERROR_NOT_READY):
		return noDrive
	case errors.Is(err, windows.ERROR_DIRECTORY), errors.Is(err, windows.ERROR_FILE_EXISTS):
		return fileInWay
	}
	return noWrite
}

func validatePath(raw string) error {
	if !filepath.IsAbs(raw) || len(filepath.VolumeName(raw)) != 2 ||
		!(raw[0] >= 'A' && raw[0] <= 'Z' || raw[0] >= 'a' && raw[0] <= 'z') || strings.ContainsAny(raw[2:], "<>:\"|?*") {
		return invalidDir
	}
	for _, r := range raw {
		if r < 32 {
			return invalidDir
		}
	}
	for _, part := range strings.FieldsFunc(raw[2:], func(r rune) bool { return r == '\\' || r == '/' }) {
		if strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
			return errors.New("文件夹名称不能以点或空格结尾，请改选其他目录。")
		}
		// 部分系统允许带扩展名的设备别名通过 IsLocal，安装器必须统一拒绝。
		stem, _, _ := strings.Cut(part, ".")
		stem = strings.TrimRight(stem, " ")
		if !filepath.IsLocal(part) || (stem != "" && !filepath.IsLocal(stem)) {
			return errors.New("文件夹名称使用了 Windows 保留名（如 CON、NUL 或 COM1），请换一个名称。")
		}
	}
	if len(utf16.Encode([]rune(filepath.Clean(raw)))) > maxDir {
		return tooLong
	}
	return nil
}

// 保存实际位置，避免盘符映射在更新前消失，或把目录联接本身当作可卸载的目录。
func actualDir(raw string) (string, error) {
	if err := validatePath(raw); err != nil {
		return "", err
	}
	path := filepath.Clean(raw)
	parent := path
	for {
		fi, err := os.Stat(parent)
		if err == nil {
			if !fi.IsDir() {
				return "", fileInWay
			}
			break
		}
		if !os.IsNotExist(err) {
			return "", pathError(err)
		}
		if filepath.Dir(parent) == parent {
			return "", noDrive
		}
		parent = filepath.Dir(parent)
	}
	file, err := os.Open(parent)
	if err != nil {
		return "", pathError(err)
	}
	defer file.Close()
	buf := make([]uint16, 32768)
	n, err := windows.GetFinalPathNameByHandle(windows.Handle(file.Fd()), &buf[0], uint32(len(buf)), 0)
	if err != nil {
		return "", pathError(err)
	}
	if n >= uint32(len(buf)) {
		return "", tooLong
	}
	resolved := strings.TrimPrefix(windows.UTF16ToString(buf[:n]), "\\\\?\\")
	tail, err := filepath.Rel(parent, path)
	if err != nil {
		return "", invalidDir
	}
	// 临时目录有时仅大小写与磁盘记录不同，应保留调用方选中的拼写。
	if strings.EqualFold(resolved, parent) {
		return path, nil
	}
	resolved = filepath.Join(resolved, tail)
	return resolved, validatePath(resolved)
}

func hasProgram(dir string) bool {
	return isProgramFile(filepath.Join(dir, "qmdj.exe"))
}

func isProgramFile(path string) bool {
	fi, err := os.Lstat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return false
	}
	// 0.1.0 还没有完整的版本资源，但已有 Go 的主包路径。同名文件不能作为修复或启动依据。
	info, err := buildinfo.ReadFile(path)
	return err == nil && (info.Path == "github.com/LFenX/QMDJ-paipan/client/cmd/qmdj" || testProgram(info.Path))
}

func ownUninstaller(dir string) bool {
	file, err := os.Open(filepath.Join(dir, "unins000.dat"))
	if err != nil {
		return false
	}
	defer file.Close()
	var header [128]byte
	_, err = io.ReadFull(file, header[:])
	return err == nil && bytes.HasPrefix(header[:64], []byte("Inno Setup Uninstall Log")) &&
		strings.TrimRight(string(header[64:]), "\x00 ") == installID()
}

func ownIcon(dir string) bool {
	// 只剩图标时要核对内容，不能凭一个通用文件名覆盖别人的目录。
	file, err := os.Open(filepath.Join(dir, "qmdj.ico"))
	if err != nil {
		return false
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 20033))
	return err == nil && fmt.Sprintf("%x", sha256.Sum256(data)) == "a0562576c2de5cecf5d10c0c920ed8f7d956e4c29e7de947cb1b10f09bd69c73"
}

func available(dir string) error {
	if err := validatePath(dir); err != nil {
		return err
	}
	stat, err := os.Lstat(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return pathError(err)
	}
	if !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
		return occupied
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return pathError(err)
	}
	if len(entries) == 0 {
		return nil
	}
	program := hasProgram(dir)
	for _, item := range entries {
		switch strings.ToLower(item.Name()) {
		case "qmdj.exe":
			if !program {
				return occupied
			}
		case "qmdj.ico":
			if !item.Type().IsRegular() || (!program && !ownIcon(dir)) {
				return occupied
			}
		case "unins000.dat", "unins000.msg", "unins000.exe":
			if !item.Type().IsRegular() || !ownUninstaller(dir) {
				return occupied
			}
		default:
			if !program && !isBackup(filepath.Join(dir, item.Name())) {
				return occupied
			}
		}
	}
	return nil
}

func pickedDir(raw string) (string, error) {
	path, err := actualDir(raw)
	if err != nil {
		return "", err
	}
	if filepath.Dir(filepath.Clean(raw)) != filepath.Clean(raw) {
		if err := available(path); !errors.Is(err, occupied) {
			return path, err
		}
		if appName.MatchString(filepath.Base(path)) {
			path = filepath.Dir(path)
		}
	}
	for n := 1; n <= 1000; n++ {
		name := appFolder
		if n > 1 {
			name = fmt.Sprintf("%s-%d", name, n)
		}
		dest := filepath.Join(path, name)
		if err := available(dest); !errors.Is(err, occupied) {
			return dest, err
		}
	}
	return "", occupied
}
