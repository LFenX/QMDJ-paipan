package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func holdBackup(t *testing.T, path string) func() {
	t.Helper()
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	release := sync.OnceFunc(func() { windows.CloseHandle(h) })
	t.Cleanup(release)
	return release
}

func TestOccupiedBackup(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "qmdj.exe")
	if out, err := exec.Command("go", "build", "-o", exe, "../qmdj").CombinedOutput(); err != nil {
		t.Fatal(string(out), err)
	}
	for _, tc := range []struct {
		name          string
		failure, keep bool
	}{
		{"短暂占用", false, false},
		{"恢复期间占用", true, false},
		{"持续占用并在下一次安装清理", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var warning string
			log := func(msg string) { warning = msg }
			restore, err := preserveProgram(dir, log)
			if err != nil {
				t.Fatal(err)
			}
			files, err := filepath.Glob(filepath.Join(dir, ".qmdj-*.bak"))
			if err != nil || len(files) != 1 || !isBackup(files[0]) {
				t.Fatal("没有生成可识别的备份", err)
			}
			backup := files[0]
			release := holdBackup(t, backup)
			if tc.failure {
				if err := os.Remove(exe); err != nil {
					t.Fatal(err)
				}
			}
			if !tc.keep {
				time.AfterFunc(time.Second, release)
			}
			start := time.Now()
			err = restore(!tc.failure)
			if err != nil || !hasProgram(dir) || time.Since(start) < 900*time.Millisecond {
				t.Fatal("没有等到占用解除", err)
			}
			if tc.keep {
				if warning == "" || !isBackup(backup) || time.Since(start) < 4900*time.Millisecond {
					t.Fatal("未记入日志或过早放弃重试")
				}
				release()
				if err := os.Remove(exe); err != nil {
					t.Fatal(err)
				}
				if err := available(dir); err != nil {
					t.Fatal("仅剩备份时应允许修复", err)
				}
				if _, err := preserveProgram(dir, log); err != nil {
					t.Fatal(err)
				}
			} else if warning != "" {
				t.Fatal(warning)
			}
			if _, err := os.Stat(backup); !os.IsNotExist(err) {
				t.Fatal("未清理备份")
			}
		})
	}
}

func TestProtectUnrelatedBackups(t *testing.T) {
	dir := t.TempDir()
	fake := filepath.Join(dir, ".qmdj-ABCDEFGH.bak")
	if err := os.WriteFile(fake, []byte("other"), 0600); err != nil {
		t.Fatal(err)
	}
	if available(dir) != occupied {
		t.Fatal("不能把别人的文件当作备份")
	}
	cleanBackups(dir, func(msg string) { t.Fatal(msg) })
	if data, err := os.ReadFile(fake); err != nil || string(data) != "other" {
		t.Fatal("删除了无关文件")
	}
}
