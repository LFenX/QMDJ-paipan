// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import (
	"errors"
	"flag"
	"io"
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
