// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import (
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const product = "奇门遁甲排盘"
const appFolder = "QMDJ-paipan"

type options struct {
	silent, update bool
}

func parseOptions(args []string) (options, error) {
	var opt options
	flags := flag.NewFlagSet("qmdj-setup", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.BoolVar(&opt.silent, "silent", false, "不显示安装窗口")
	flags.BoolVar(&opt.update, "update", false, "沿用安装位置，完成后打开程序")
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return opt, errors.New("安装参数无效，只支持 --silent 和 --update")
	}
	return opt, nil
}

type installation struct {
	Dir     string
	Version string
}

var stable = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)

func screen(found *installation, version string) string {
	if found == nil {
		return "welcome"
	}
	old, next := strings.TrimPrefix(found.Version, "v"), strings.TrimPrefix(version, "v")
	if old == next {
		return "same"
	}
	// 认不出的已装版本不能被静默降级。
	if !stable.MatchString(old) || !stable.MatchString(next) {
		return "newer"
	}
	cmp := slices.CompareFunc(strings.Split(old, "."), strings.Split(next, "."), func(a, b string) int {
		if len(a) != len(b) {
			return len(a) - len(b)
		}
		return strings.Compare(a, b)
	})
	if cmp < 0 {
		return "upgrade"
	}
	return "newer"
}

var invalidDir = errors.New("请选择本机上的有效安装目录。")
var noWrite = errors.New("无法写入安装位置，请选择有写入权限的目录。")
var occupied = errors.New("安装位置已有其他文件，请选择另一个空目录。")

func emptyFolder(path string) (bool, error) {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return true, nil
	}
	if err != nil {
		return false, noWrite
	}
	defer file.Close()
	_, err = file.Readdirnames(1)
	if err != nil && err != io.EOF {
		return false, invalidDir
	}
	return err == io.EOF, nil
}

func pickedDir(raw string) (string, error) {
	path := filepath.Clean(strings.TrimSpace(raw))
	if !filepath.IsAbs(path) || len(filepath.VolumeName(path)) != 2 ||
		strings.ContainsAny(path[2:], `<>:"|?*`) || strings.ContainsRune(path, 0) {
		return "", invalidDir
	}
	if filepath.Dir(path) == path {
		return filepath.Join(path, appFolder), nil
	}
	empty, err := emptyFolder(path)
	if err != nil {
		return "", err
	}
	if !empty {
		path = filepath.Join(path, appFolder)
	}
	return path, nil
}

func preflight(dir string, existing bool) error {
	if !filepath.IsAbs(dir) || filepath.Dir(dir) == dir {
		return invalidDir
	}
	if !existing {
		empty, err := emptyFolder(dir)
		if err != nil {
			return err
		}
		if !empty {
			return occupied
		}
	}
	// 让 Inno 自己创建目标路径，取消或失败时才可以完整回滚。
	parent := resolveInitialFolder(dir)
	if parent == "" {
		return noWrite
	}
	probe, err := os.CreateTemp(parent, ".qmdj-write-")
	if err != nil {
		return noWrite
	}
	probe.Close()
	if os.Remove(probe.Name()) != nil {
		return noWrite
	}
	return nil
}
