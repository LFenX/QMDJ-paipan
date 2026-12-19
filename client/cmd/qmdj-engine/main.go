//go:build qmdj_mobile && webui

package main

import (
	"context"
	"embed"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/api"
	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
)

//go:embed all:dist
var bundled embed.FS

var version = "dev"
var accountURL string
var licenseMode = "off"
var licensePublicKey string
var channel = "debug"

func main() {
	log.SetOutput(io.Discard)
	os.Setenv("SSL_CERT_DIR", "/apex/com.android.conscrypt/cacerts:/system/etc/security/cacerts")
	transport := http.DefaultTransport.(*http.Transport).Clone()
	host := connect(os.Stdin, os.Stdout, transport.CloseIdleConnections)
	transport.DialContext = host.dial
	transport.Proxy = host.proxy
	http.DefaultTransport = transport

	assets, err := fs.Sub(bundled, "dist")
	if err != nil {
		return
	}
	accounts := account.NewWithAvatars(accountURL, protectedFile{host: host}, "avatars")
	licenses, err := license.New(accounts, license.Config{
		Mode: licenseMode, PublicKey: licensePublicKey, OS: "android", Version: version,
		Store: func(name string) account.Store { return protectedFile{host: host, name: name} },
	})
	if err != nil {
		return
	}
	service := chartapi.New(version, "service.json", licenses.Access, host.openService)
	service.OnSuccess(licenses.RecordAPI)
	current := version + "-debug"
	if channel == "release" {
		current = version
	}
	updates := update.NewAndroid(current, filepath.Join(os.TempDir(), "updates"), host.verifyAPK, host.install, host.notes)
	updates.BeforeInstall(func() (func(), error) { return nil, licenses.Flush() })
	defer updates.Close()
	server, err := api.Start(version, accounts, http.FileServerFS(assets), updates, api.WithPlatform("android"), api.WithLicense(licenses), api.WithService(service))
	if err != nil {
		return
	}
	stop := licenses.Run(host.activity, service.Sync)
	defer stop()
	defer server.Close()
	if _, err = host.call(context.Background(), message{Op: "ready", Value: server.StartURL()}); err != nil {
		return
	}
	// 界面进程被系统回收时管道随之关闭，不能遗留监听端口。
	updates.Run()
	host.monitor(licenses, updates.Focus)
}
