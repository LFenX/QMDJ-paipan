package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestOptions(t *testing.T) {
	opt, err := parseOptions([]string{"--silent", "--update"})
	if err != nil || !opt.update || !opt.silent {
		t.Fatal(opt, err)
	}
	for _, args := range [][]string{{"--engine", "another.exe"}, {"path"}, {"--silent=never"}} {
		if _, err := parseOptions(args); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}

func TestInstalledVersion(t *testing.T) {
	if screen(nil, "0.1.0") != "welcome" {
		t.Fatal("fresh install")
	}
	for _, tc := range [][3]string{
		{"0.1.0", "0.2.0", "upgrade"}, {"v0.1.9", "0.1.10", "upgrade"}, {"1.0.0", "0.99.9", "newer"},
		{"0.2.0", "0.2.0", "same"}, {"1.10.0", "1.9.9", "newer"}, {"unknown", "0.1.0", "newer"},
	} {
		if got := screen(&installation{Version: tc[0]}, tc[1]); got != tc[2] {
			t.Errorf("%v got %s", tc, got)
		}
	}
}

func TestDestination(t *testing.T) {
	root := t.TempDir()
	drive := filepath.VolumeName(root) + string(filepath.Separator)
	if dir, err := pickedDir(drive); err != nil || dir != filepath.Join(drive, appFolder) {
		t.Fatal(dir, err)
	}
	dir, err := pickedDir(root)
	if err != nil || !sameDir(dir, root) || preflight(dir, false) != nil {
		t.Fatal("empty", err)
	}
	nested := filepath.Join(root, "中文 空格", appFolder)
	if preflight(nested, false) != nil {
		t.Fatal("new folder")
	}
	if _, err := os.Stat(nested); !os.IsNotExist(err) {
		t.Fatal("created before install")
	}
	if err := os.WriteFile(filepath.Join(root, "notes.txt"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if dir, err = pickedDir(root); err != nil || !sameDestination(dir, filepath.Join(root, appFolder)) {
		t.Fatal("nonempty", dir, err)
	}
	if !errors.Is(preflight(root, false), occupied) || !errors.Is(preflight(root, true), occupied) {
		t.Fatal("original path")
	}
	if preflight(filepath.Join(root, "notes.txt", appFolder), false) == nil {
		t.Fatal("accepted a file as a parent")
	}
	for _, path := range []string{"", ".", "relative", filepath.Join(root, "notes.txt")} {
		if _, err := pickedDir(path); err == nil {
			t.Errorf("accepted %q", path)
		}
	}
}
