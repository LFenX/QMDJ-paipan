package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestRejectBadPathsAtSelection(t *testing.T) {
	for _, part := range []string{"CON", "aux.txt", "PrN", "NUL.", "conin$", "Lpt3.a", "COM1", "COM¹", "NUL .txt", "bad ", "bad.", "bad\tname", "bad?", "C:", ".."} {
		path := "D:\\" + part + "\\测试位置"
		if err := validatePath(path); err == nil {
			t.Errorf("未拒绝 %q", path)
		}
	}
	for _, path := range []string{"D:\\", "D:\\COM10", "D:\\中文 空格 & % ' ; , ( {app} # 😀\\"} {
		if err := validatePath(path); err != nil {
			t.Error(path, err)
		}
	}
	root := t.TempDir()
	name := root + "\\" + strings.Repeat("长", maxDir-len(utf16.Encode([]rune(root)))-3) + "😀"
	if err := preflight(name, false); err != nil {
		t.Fatal(err)
	}
	if _, err := pickedDir(name + "多"); !errors.Is(err, tooLong) {
		t.Fatal(err)
	}
	if _, err := os.Stat(name); !os.IsNotExist(err) {
		t.Fatal("留下试写目录")
	}
}

func TestSelectSiblingAndProtectOtherFiles(t *testing.T) {
	root := t.TempDir()
	conflict := filepath.Join(root, appFolder)
	if err := os.Mkdir(conflict, 0700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{filepath.Join(conflict, "qmdj.exe"), conflict + "-2", filepath.Join(conflict, "unins000.dat")} {
		if err := os.WriteFile(path, []byte("unrelated"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, raw := range []string{root, conflict, conflict + "\\"} {
		dir, err := pickedDir(raw)
		if err != nil || dir != conflict+"-3" {
			t.Fatal(dir, err)
		}
		if err := preflight(dir, false); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(dir); !os.IsNotExist(err) {
			t.Fatal("遗留空目录")
		}
	}
	if err := preflight(conflict, true); !errors.Is(err, occupied) {
		t.Fatal("不应覆盖其他同名程序")
	}
	if _, err := pickedDir(conflict + "-2"); !errors.Is(err, fileInWay) {
		t.Fatal("未说明路径已被文件占用", err)
	}
}

func TestRetryKeepsChoice(t *testing.T) {
	root := t.TempDir()
	initial := filepath.Join(root, appFolder)
	for _, updating := range []bool{true, false} {
		i := &installer{config: config{initial: initial, local: root}, state: state{Screen: "failure", Dir: filepath.Join(root, "上次选择"), Error: noWrite.Error()}}
		if updating {
			i.found = &installation{Dir: i.Dir, Version: "0.1.0"}
		}
		previous := i.Dir
		raw, _ := i.message(0, "custom")
		var s state
		if json.Unmarshal([]byte(raw), &s) != nil || s.Screen != "custom" || s.Dir != previous {
			t.Fatal(raw)
		}
		i.choose(previous+" ", true)
		if i.Error == "" || i.Dir != previous+" " {
			t.Fatal("无效名称没有保留")
		}
		i.message(0, "install")
		if i.started || i.Screen != "custom" {
			t.Fatal("无效位置不能安装")
		}
		i.message(0, "default")
		if i.Dir != initial || i.Error != "" {
			t.Fatal(i.Dir, i.Error)
		}
	}
}

func TestProbeDoesNotRemoveExistingParents(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "新文件夹", "另一层", appFolder)
	if err := preflight(dir, false); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 0 {
		t.Fatal("试写未清理干净", err)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := preflight(dir, false); err != nil {
		t.Fatal(err)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatal("影响原有空目录", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "用户文件"), []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := preflight(dir, false); !errors.Is(err, occupied) {
		t.Fatal("未重新检查已被占用的目录")
	}
}
