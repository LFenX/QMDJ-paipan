package main

import (
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"

	"github.com/LFenX/QMDJ-paipan/client"
	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/api"
	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
	"github.com/LFenX/QMDJ-paipan/client/internal/webwindow"
)

var (
	version          = "dev"
	accountURL       string
	licenseMode      = "off"
	licensePublicKey string
)

const title = "奇门遁甲排盘"

func releaseConfigured(address, mode, key string) bool {
	return address == "https://qmdj-auth.lfen.ink" && mode == "enforce" && license.ValidPublicKey(key)
}

func main() {
	// 转发地址也包含正式域名，只在二进制里搜索域名无法证明账号服务配置正确。
	if len(os.Args) == 2 && os.Args[1] == "--verify-release" {
		if !releaseConfigured(accountURL, licenseMode, licensePublicKey) {
			os.Exit(1)
		}
		return
	}
	// WebView2 的默认诊断输出可能带有本机路径。
	log.SetOutput(io.Discard)
	if err := webwindow.SingleInstance(run); err != nil {
		msg, _ := windows.UTF16PtrFromString(err.Error())
		caption, _ := windows.UTF16PtrFromString(title)
		windows.MessageBox(0, msg, caption, windows.MB_OK|windows.MB_ICONERROR)
		os.Exit(1)
	}
}

func run() error {
	local, err := os.UserCacheDir()
	if err != nil {
		return errors.New("找不到当前用户的应用数据目录")
	}
	dir := filepath.Join(local, "QMDJ-paipan")
	if os.MkdirAll(dir, 0700) != nil {
		return errors.New("无法创建客户端数据目录")
	}
	accounts := account.NewWithAvatars(accountURL, account.ProtectedFile(filepath.Join(dir, "account.dat")), filepath.Join(dir, "avatars"))
	licenses, err := license.New(accounts, license.Config{
		Mode: licenseMode, PublicKey: licensePublicKey, OS: "windows", Version: version,
		Store: func(name string) account.Store { return account.ProtectedFile(filepath.Join(dir, "license", name)) },
	})
	if err != nil {
		return err
	}
	updates := update.New(version, filepath.Join(dir, "updates"), webwindow.RequestClose)
	defer updates.Close()
	service := chartapi.New(version, filepath.Join(dir, "service.json"), licenses.Access, func(address string) error {
		target, err := windows.UTF16PtrFromString(address)
		if err != nil {
			return err
		}
		return windows.ShellExecute(0, nil, target, nil, nil, windows.SW_SHOWNORMAL)
	})
	service.OnSuccess(licenses.RecordAPI)
	updates.BeforeInstall(func() (func(), error) {
		resume, err := service.Pause()
		if err != nil {
			return resume, err
		}
		return resume, licenses.Flush()
	})
	s, err := api.Start(version, accounts, client.Assets(), updates, api.WithService(service), api.WithLicense(licenses))
	if err != nil {
		return errors.New("无法启动本机接口，请重新打开程序")
	}
	stop := licenses.Run(func() license.Activity {
		active, last := webwindow.Activity()
		return license.Activity{Foreground: active, LastInput: last}
	}, service.Sync)
	defer stop()
	defer s.Close()
	updates.Run()
	return webwindow.Run(title, s.StartURL(), dir, func() {
		updates.Focus()
		licenses.Focus()
	})
}
