package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestStagesFromLog(t *testing.T) {
	raw := "Setup version: 6\r\nqmdj-stage: check\r\nqmdj-stage: program"
	var got []stage
	collect := func(s stage) { got = append(got, s) }
	p := progress(raw, 0, collect)
	if p != 42 || len(got) != 3 {
		t.Fatal(got)
	}
	p = progress(raw+"\nInstallation process succeeded.", p, collect)
	if len(got) != 4 || p != 98 {
		t.Fatal(got)
	}
	if progress("incomplete", p, collect) != 98 {
		t.Fatal("progress regressed")
	}
}

func TestEngineArguments(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "中文 空格")
	log := filepath.Join(dir, "engine.log")
	for _, wizard := range []bool{false, true} {
		args := engineArgs(dir, log, wizard)
		if !slices.Contains(args, "/DIR="+dir) || !slices.Contains(args, "/LOG="+log) ||
			slices.Contains(args, "/VERYSILENT") == wizard || slices.Contains(args, "/SUPPRESSMSGBOXES") == wizard {
			t.Fatalf("wizard %v: %v", wizard, args)
		}
	}
}

func TestRejectCommandsDuringInstall(t *testing.T) {
	for _, mode := range []string{"progress", "newer", "success"} {
		i := &installer{home: mode, state: state{Screen: mode}}
		i.message(0, "install")
		if i.started || i.Screen != mode {
			t.Fatal(mode)
		}
		if mode == "progress" {
			if _, quit := i.message(0, "finish"); quit || !i.busy() {
				t.Fatal("closed while installing")
			}
		}
	}
}

func TestSafeFailure(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		code int
		want string
	}{
		{"Error 5: denied", 4, "写入"}, {"Error 32:", 4, "正在使用"}, {"Error 112:", 4, "空间"},
		{"", 5, "取消"}, {"", 7, "检查"}, {"Exception message: reader@example.com", 1, "代码 1"},
	} {
		msg := failure(tc.raw, tc.code).Error()
		if !strings.Contains(msg, tc.want) || strings.Contains(msg, "@") {
			t.Fatal(msg)
		}
	}
}

func TestKeepFiveAttempts(t *testing.T) {
	dir := t.TempDir()
	if os.WriteFile(filepath.Join(dir, "install-notes.log"), nil, 0600) != nil {
		t.Fatal("fixture")
	}
	for i := range 9 {
		f, err := attemptLog(dir, time.Date(2026, 10, 1, 0, 0, i, 0, time.UTC))
		if err != nil {
			t.Fatal(err)
		}
		f.Close()
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 6 || !strings.Contains(entries[0].Name(), "000004.") {
		t.Fatal(entries)
	}
}
