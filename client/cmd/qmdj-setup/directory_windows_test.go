package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

// 托管 Windows 的 TEMP 可能含有 8.3 别名，安装器会展开为实际路径。
func sameDir(a, b string) bool {
	left, err := os.Stat(a)
	right, other := os.Stat(b)
	return err == nil && other == nil && left.IsDir() && right.IsDir() && os.SameFile(left, right)
}

func sameDestination(a, b string) bool {
	return filepath.Base(a) == filepath.Base(b) && sameDir(filepath.Dir(a), filepath.Dir(b))
}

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
		if err != nil || !sameDestination(dir, conflict+"-3") {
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
		if !sameDestination(i.Dir, initial) || i.Error != "" {
			t.Fatal(i.Dir, i.Error)
		}
	}
}

func TestHostedSystemDriveRoot(t *testing.T) {
	// 只在 GitHub 临时机器上对系统盘做实际试写。绝不尝试写入固定名称的安装目录。
	if os.Getenv("GITHUB_ACTIONS") != "true" || os.Getenv("RUNNER_ENVIRONMENT") != "github-hosted" {
		t.Skip("仅在托管 Windows 测试机上验证系统盘根目录")
	}
	const root = "C:\\"
	dest, err := pickedDir(root)
	if err != nil || !strings.EqualFold(filepath.Dir(dest), root) || !appName.MatchString(filepath.Base(dest)) {
		t.Fatal(dest, err)
	}
	unique := filepath.Join(root, "QMDJ-paipan-test-"+rand.Text())
	if _, err := os.Lstat(unique); !os.IsNotExist(err) {
		t.Fatal("测试位置已被占用")
	}
	if err := preflight(unique, false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(unique); !os.IsNotExist(err) {
		t.Fatal("根目录遗留了试写文件夹")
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
