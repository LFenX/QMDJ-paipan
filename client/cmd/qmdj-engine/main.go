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

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/api"
	"github.com/LFenX/QMDJ-paipan/client/internal/update"
)

//go:embed all:dist
var bundled embed.FS

var version = "dev"
var accountURL string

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
	accounts := account.NewWithAvatars(accountURL, protectedFile{host}, "avatars")
	// 安卓更新在后续任务中接入，不能让手机尝试下载桌面安装包。
	updates := update.New(version+"-debug", "updates", func() {})
	defer updates.Close()
	server, err := api.Start(version, accounts, http.FileServerFS(assets), updates)
	if err != nil {
		return
	}
	defer server.Close()
	if _, err = host.call(context.Background(), message{Op: "ready", Value: server.StartURL()}); err != nil {
		return
	}
	// 界面进程被系统回收时管道随之关闭，不能遗留监听端口。
	<-host.done
}
