// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import (
	"crypto/rand"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/LFenX/QMDJ-paipan/client/internal/webwindow"
	"golang.org/x/sys/windows"
)

//go:embed page.html
var page string
var version = "dev"

type config struct {
	local, initial, appClass, setupClass, wizardTitle string
	fallback, headless                                bool
	preset                                            string
}
type state struct {
	Screen    string `json:"screen"`
	Version   string `json:"version"`
	Installed string `json:"installed"`
	Dir       string `json:"dir"`
	Error     string `json:"error"`
	stage
}

type installer struct {
	config
	opt   options
	found *installation
	home  string
	mu    sync.Mutex
	state
	logPath                string
	choiceErr              error
	started, opening, quit bool
	done                   sync.WaitGroup
}

func newInstaller(c config, opt options) *installer {
	if c.headless {
		opt.silent = true
	}
	found := c.installed()
	home := screen(found, version)
	i := &installer{config: c, opt: opt, found: found, home: home, state: state{Version: version, Dir: c.initial, Screen: home}}
	if found != nil {
		i.Installed = found.Version
		i.Dir = found.Dir
	} else if c.preset != "" {
		i.choose(c.preset, true)
	} else {
		i.choose(c.initial, false)
	}
	return i
}

func (i *installer) choose(raw string, check bool) {
	// 即使目录不可写也保留用户的原始选择，便于从上次的位置重新选择。
	i.Dir, i.Error = raw, ""
	var dest string
	if check {
		dest, i.choiceErr = i.selected(raw)
	} else {
		dest, i.choiceErr = pickedDir(raw)
	}
	if i.choiceErr != nil {
		i.Error = i.choiceErr.Error()
		return
	}
	i.Dir = dest
}

func start(path string, args ...string) error {
	cmd := exec.Command(path, args...)
	cmd.Dir = filepath.Dir(path)
	if cmd.Start() != nil {
		return errors.New("无法打开文件，请检查文件是否仍在安装目录。")
	}
	return cmd.Process.Release()
}

func (i *installer) open() error {
	if err := i.allowOpen(i.Dir); err != nil {
		return err
	}
	if !hasProgram(i.Dir) {
		return errors.New("未找到已安装的程序，请重新安装。")
	}
	return start(filepath.Join(i.Dir, "qmdj.exe"))
}

func (i *installer) run(wizard bool) error {
	if i.choiceErr != nil {
		return i.choiceErr
	}
	existing := i.found != nil && strings.EqualFold(i.found.Dir, i.Dir)
	return i.install(i.Dir, existing, wizard, !wizard || i.opt.update, func(s stage) {
		i.mu.Lock()
		i.stage = s
		i.mu.Unlock()
	}, func(path string) {
		i.mu.Lock()
		i.logPath = path
		i.mu.Unlock()
	})
}

func (i *installer) busy() bool {
	i.mu.Lock()
	defer i.mu.Unlock()
	return i.Screen == "progress" || i.opening
}

func (i *installer) begin() {
	if i.home == "newer" || i.Screen == "progress" || i.Screen == "success" {
		return
	}
	if i.choiceErr != nil {
		i.choose(i.Dir, true)
		if i.choiceErr != nil {
			i.Screen = "custom"
			return
		}
	}
	i.Screen = "progress"
	i.stage = stage{0, "正在准备安装"}
	i.Error = ""
	i.started = true
	i.done.Add(1)
	go func() {
		defer i.done.Done()
		err := i.run(false)
		i.mu.Lock()
		defer i.mu.Unlock()
		if err != nil {
			i.Screen = "failure"
			i.Error = err.Error()
			return
		}
		i.Screen = "success"
		if i.opt.update {
			i.launch()
		}
	}()
}

func (i *installer) launch() {
	if err := i.open(); err != nil {
		i.Error = err.Error()
		return
	}
	i.quit = true
}

func (i *installer) message(handle uintptr, cmd string) (string, bool) {
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.quit {
		return "", true
	}
	if i.Screen != "progress" && !i.opening {
		switch cmd {
		case "ready":
			if i.opt.update && !i.started && i.home != "newer" {
				i.begin()
			}
		case "custom":
			if i.Screen == "failure" || i.Screen == "welcome" {
				i.Screen = "custom"
			}
		case "default":
			if i.Screen == "custom" {
				i.choose(i.initial, true)
			}
		case "back":
			if i.Screen == "custom" {
				if i.found != nil {
					i.Dir, i.choiceErr = i.found.Dir, nil
				} else {
					i.choose(i.initial, false)
				}
				i.Screen = i.home
				if i.choiceErr == nil {
					i.Error = ""
				}
			}
		case "pick":
			if i.Screen == "custom" {
				i.opening = true
				i.mu.Unlock()
				dir, ok, err := pickFolder(handle, "选择安装位置", i.Dir)
				i.mu.Lock()
				i.opening = false
				if err != nil {
					i.Error = "无法打开目录选择器，请重试。"
				} else if ok {
					i.choose(dir, true)
				}
			}
		case "install":
			i.begin()
		case "open":
			if i.Screen == "success" || i.Screen == "same" || i.Screen == "newer" {
				i.launch()
			}
		case "log":
			if i.Screen == "failure" && i.logPath != "" {
				system, _ := windows.GetSystemDirectory()
				if system != "" {
					_ = start(filepath.Join(system, "notepad.exe"), i.logPath)
				}
			}
		case "finish":
			return "", true
		}
	}
	data, _ := json.Marshal(i.state)
	return string(data), i.quit
}

func (i *installer) show() error {
	if i.opt.silent {
		if i.home == "newer" {
			return errors.New("已有更新的版本，已取消安装。")
		}
		if err := i.run(false); err != nil {
			return err
		}
		if i.opt.update {
			return i.open()
		}
		return nil
	}
	profile, err := os.MkdirTemp("", "qmdj-setup-")
	if err == nil {
		defer cleanup(profile)
		if !i.fallback {
			key := rand.Text() + ":"
			html := strings.NewReplacer("__SESSION__", key, "__ICON__", base64.StdEncoding.EncodeToString(icon)).Replace(page)
			dialog := webwindow.Dialog{Title: "安装" + product, Class: i.setupClass, Width: 560, Height: 500, HTML: html, Busy: i.busy,
				Message: func(handle uintptr, text string) (string, bool) {
					cmd, ok := strings.CutPrefix(text, key)
					if !ok {
						return "", false
					}
					return i.message(handle, cmd)
				}}
			err = dialog.Show(profile)
			// 渲染进程中途退出也要等 Inno 完成，绝不能再启动一轮安装。
			i.done.Wait()
			if err == nil || i.started {
				return nil
			}
		}
	}
	if i.home == "newer" {
		return i.open()
	}
	if err = i.run(true); errors.Is(err, cancelled) {
		return nil
	} else if err != nil {
		return err
	}
	if i.opt.update {
		return i.open()
	}
	return nil
}

func main() {
	log.SetOutput(io.Discard)
	opt, err := parseOptions(os.Args[1:])
	if err == nil && len(engine) == 0 {
		err = errors.New("请使用 client/scripts/build-installer.ps1 构建安装程序。")
	}
	if err == nil {
		c, e := environment()
		if e != nil {
			err = errors.New("无法确定当前用户的安装目录。")
		} else {
			err = webwindow.SingleWindow(c.setupClass, c.wizardTitle, func() error { return newInstaller(c, opt).show() })
		}
	}
	if err != nil {
		if !opt.silent {
			message, _ := windows.UTF16PtrFromString(err.Error())
			title, _ := windows.UTF16PtrFromString("安装" + product)
			windows.MessageBox(0, message, title, windows.MB_OK|windows.MB_ICONERROR)
		}
		os.Exit(1)
	}
}
