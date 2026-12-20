//go:build setupfixture

package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

var fixtureID, launchHash string

func environment() (config, error) {
	exe, err := os.Executable()
	root := filepath.Dir(exe)
	fromUpdate := filepath.Base(root) == "updates" && filepath.Base(filepath.Dir(root)) == appFolder
	if fromUpdate {
		root = filepath.Dir(filepath.Dir(root))
	}
	if err != nil || fixtureID == "" || !strings.EqualFold(filepath.Base(root), "setup-test-"+fixtureID) {
		return config{}, errors.New("安装测试目录不匹配")
	}
	c := config{local: root, appClass: "LFenX.QMDJ.Test-" + fixtureID, setupClass: "LFenX.QMDJ.InstallerTest-" + fixtureID, wizardTitle: "安装测试 - " + fixtureID}
	c.initial = filepath.Join(root, "Programs", appFolder)
	if fromUpdate {
		if len(os.Args) != 2 || os.Args[1] != "--update" || launchHash == "" {
			return c, errors.New("测试更新参数不匹配")
		}
		c.headless = true
	}
	c.preset = os.Getenv("QMDJ_TEST_INSTALL_DIR")
	c.fallback = os.Getenv("QMDJ_TEST_NO_WEBVIEW") == "1"
	return c, nil
}

func (c config) installed() *installation {
	data, err := os.ReadFile(filepath.Join(c.local, "fixture-installed.json"))
	var found installation
	if err != nil || json.Unmarshal(data, &found) != nil || c.allowInstall(found.Dir) != nil || !hasProgram(found.Dir) {
		return nil
	}
	return &found
}

func (c config) allowInstall(dir string) error {
	rel, err := filepath.Rel(c.local, dir)
	if err != nil || rel == "." || !filepath.IsLocal(rel) {
		return errors.New("安装测试目录越界")
	}
	for part := filepath.Clean(dir); !strings.EqualFold(part, c.local); part = filepath.Dir(part) {
		if filepath.Dir(part) == part {
			return errors.New("安装测试目录越界")
		}
		info, err := os.Lstat(part)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return errors.New("安装测试目录无效")
		}
	}
	return nil
}

func (c config) allowOpen(dir string) error {
	if err := c.allowInstall(dir); err != nil {
		return err
	}
	// 测试安装包可校验正式客户端的安装内容，但绝不能启动它。
	data, err := os.ReadFile(filepath.Join(dir, "qmdj.exe"))
	if err != nil || !strings.EqualFold(fmt.Sprintf("%x", sha256.Sum256(data)), launchHash) {
		return errors.New("仅允许打开隔离测试程序。")
	}
	return nil
}

func (c config) record(dir string) error {
	data, _ := json.Marshal(installation{Dir: dir, Version: version})
	return os.WriteFile(filepath.Join(c.local, "fixture-installed.json"), data, 0600)
}

func testProgram(name string) bool {
	return name == "github.com/LFenX/QMDJ-paipan/client/internal/api.test" ||
		name == "github.com/LFenX/QMDJ-paipan/client/cmd/qmdj-setup/testdata" ||
		name == "github.com/LFenX/QMDJ-paipan/client/cmd/qmdj-setup/testdata/upgrade"
}
func installID() string { return "QMDJ-paipan-test-" + fixtureID }
