// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/webwindow"
)

type stage struct {
	Percent int    `json:"percent"`
	Step    string `json:"step"`
}

var stages = []struct {
	marker string
	stage
}{
	{"Setup version:", stage{10, "正在准备安装"}},
	{"qmdj-stage: check", stage{18, "正在检查安装位置"}},
	{"Starting the installation process.", stage{30, "正在准备程序文件"}},
	{"qmdj-stage: program", stage{42, "正在复制排盘程序"}},
	{"qmdj-stage: icon", stage{68, "正在安装图标"}},
	{"qmdj-stage: shortcut", stage{82, "正在创建开始菜单快捷方式"}},
	{"qmdj-stage: finish", stage{93, "正在完成安装"}},
	{"Installation process succeeded.", stage{98, "正在确认安装结果"}},
}

func progress(raw string, from int, report func(stage)) int {
	// 文件很小时轮询可能跨过多个阶段，只上报日志中确实出现的标记。
	for _, s := range stages {
		if s.Percent > from && strings.Contains(raw, s.marker) {
			report(s.stage)
			from = s.Percent
		}
	}
	return from
}

var cancelled = errors.New("安装已取消。")

func failure(raw string, code int) error {
	log := strings.ToLower(raw)
	switch {
	case strings.Contains(log, "error 5:"), strings.Contains(log, "access is denied"), strings.Contains(log, "qmdj-denied"):
		return noWrite
	case strings.Contains(log, "error 32:"), strings.Contains(log, "sharing violation"), strings.Contains(log, "qmdj-in-use"):
		return errors.New("程序文件正在使用，请关闭奇门遁甲排盘后重试。")
	case strings.Contains(log, "error 112:"), strings.Contains(log, "not enough space"):
		return noSpace
	case code == 2 || code == 5:
		return cancelled
	case code == 7 || code == 8:
		return errors.New("安装前检查未通过，请检查安装位置和磁盘空间。")
	}
	return fmt.Errorf("安装没有完成（代码 %d）。请重试或查看安装日志。", code)
}

var logName = regexp.MustCompile(`^install-[0-9]{8}-[0-9]{6}\.[0-9]{9}\.log$`)

func attemptLog(dir string, now time.Time) (*os.File, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(dir, "install-"+now.Format("20060102-150405.000000000")+".log"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	entries, _ := os.ReadDir(dir)
	var logs []string
	for _, entry := range entries {
		if entry.Type().IsRegular() && logName.MatchString(entry.Name()) && entry.Name() != filepath.Base(file.Name()) {
			logs = append(logs, entry.Name())
		}
	}
	slices.Sort(logs)
	for _, name := range logs[:max(0, len(logs)-4)] {
		_ = os.Remove(filepath.Join(dir, name))
	}
	return file, nil
}

func engineArgs(dir, log string, wizard bool) []string {
	args := []string{"/NORESTART", "/SP-", "/DIR=" + dir, "/LOG=" + log}
	if !wizard {
		args = append(args, "/VERYSILENT", "/SUPPRESSMSGBOXES")
	}
	return args
}

func runEngine(work, dir string, wizard bool, report func(stage)) error {
	path := filepath.Join(work, "qmdj-engine.exe")
	rawPath := filepath.Join(work, "engine.log")
	if len(engine) == 0 || os.WriteFile(path, engine, 0700) != nil {
		return errors.New("无法准备安装文件，请检查临时目录和磁盘空间。")
	}
	defer os.Remove(path)
	defer os.Remove(rawPath)
	cmd := exec.Command(path, engineArgs(dir, rawPath, wizard)...)
	cmd.Dir = work
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: !wizard}
	if cmd.Start() != nil {
		return errors.New("无法启动安装程序，请检查系统是否允许运行此文件。")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	poll := time.NewTicker(80 * time.Millisecond)
	defer poll.Stop()
	var last int
	for {
		select {
		case <-poll.C:
			data, _ := os.ReadFile(rawPath)
			last = progress(string(data), last, report)
		case err := <-done:
			data, _ := os.ReadFile(rawPath)
			progress(string(data), last, report)
			if err != nil {
				return failure(string(data), cmd.ProcessState.ExitCode())
			}
			return nil
		}
	}
}

func (i *installer) install(wizard, closeApp bool, report func(stage), logPath func(string)) (result error) {
	dir := i.Dir
	existing := i.found != nil && strings.EqualFold(i.found.Dir, dir)
	log, err := attemptLog(filepath.Join(i.local, appFolder, "setup"), time.Now())
	if err != nil {
		return errors.New("无法创建安装日志，请检查当前用户的应用数据目录。")
	}
	defer log.Close()
	logPath(log.Name())
	// Inno 的原始日志可能含用户名和路径，只持久化预定义阶段与中文错误原因。
	record := func(s stage) {
		fmt.Fprintf(log, "%s  %3d%%  %s\r\n", time.Now().Format("15:04:05.000"), s.Percent, s.Step)
		report(s)
	}
	defer func() {
		if result != nil {
			fmt.Fprintln(log, result.Error())
		}
	}()
	record(stage{0, "正在检查安装位置"})
	if i.choiceErr != nil {
		return i.choiceErr
	}
	if err = i.allowInstall(dir); err != nil {
		return err
	}
	if err = preflight(dir, existing); err != nil {
		return err
	}
	record(stage{2, "正在检查运行中的程序"})
	// 用户未确认安装前不关闭应用。后备向导会用 AppMutex 提示用户关闭。
	if closeApp {
		if err = webwindow.CloseClient(i.appClass, 10*time.Second); err != nil {
			return err
		}
	}
	work, err := os.MkdirTemp("", "qmdj-engine-")
	if err != nil {
		return errors.New("无法创建安装临时目录。")
	}
	defer cleanup(work)
	// 应用退出期间，其他进程可能已经占用了选中的目录。
	if err = available(dir); err != nil {
		return err
	}
	restore, err := preserveProgram(dir, func(msg string) { fmt.Fprintln(log, msg) })
	if err != nil {
		return err
	}
	err = runEngine(work, dir, wizard, record)
	if after := restore(err == nil); after != nil {
		return after
	}
	if err != nil {
		return err
	}
	if !hasProgram(dir) {
		return errors.New("安装后找不到排盘程序，请重新安装。")
	}
	if err = i.record(dir); err != nil {
		return err
	}
	record(stage{100, "安装完成"})
	return nil
}

func cleanup(work string) {
	// WebView2 的子进程退出后才会释放临时配置目录。
	for range 40 {
		if os.RemoveAll(work) == nil {
			return
		}
		time.Sleep(125 * time.Millisecond)
	}
}
