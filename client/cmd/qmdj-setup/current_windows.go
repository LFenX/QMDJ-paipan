//go:build !setupfixture

package main

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

func environment() (config, error) {
	local, err := os.UserCacheDir()
	c := config{local: local, appClass: "LFenX.QMDJ.Paipan", setupClass: "LFenX.QMDJ.Paipan.Installer", wizardTitle: "安装 - " + product}
	c.initial = filepath.Join(local, "Programs", appFolder)
	return c, err
}

func (c config) installed() *installation {
	// 兼容 0.1.0 的卸载登记。旧版只在当前用户下登记，不要查找其他用户的程序。
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Uninstall\LFenX.QMDJ.Paipan_is1`, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return nil
	}
	defer key.Close()
	v, _, _ := key.GetStringValue("DisplayVersion")
	for _, name := range []string{"InstallLocation", "Inno Setup: App Path"} {
		dir, _, err := key.GetStringValue(name)
		dir = filepath.Clean(strings.Trim(dir, `"`))
		if err == nil && filepath.IsAbs(dir) && len(filepath.VolumeName(dir)) == 2 && hasProgram(dir) {
			return &installation{Dir: dir, Version: v}
		}
	}
	return nil
}

func (c config) record(string) error       { return nil }
func (c config) allowInstall(string) error { return nil }
func (c config) allowOpen(string) error    { return nil }

func testProgram(string) bool { return false }
func installID() string       { return "LFenX.QMDJ.Paipan" }
