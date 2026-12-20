package main

import (
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
)

//go:embed site/index.html
var home []byte

//go:embed site/guide.html
var guide []byte

var version = "dev"

type config struct {
	listen, origin, account string
	proxy                   string
	logPath                 string
	legacy                  *legacyArchive
	stop                    bool
}

func endpoint(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(raw, "?#") || (u.Path != "" && u.Path != "/") {
		return "", errors.New("服务地址只能包含协议、主机和端口")
	}
	// 仅回环上的模拟服务允许明文连接。
	if u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback()) {
		return "", errors.New("请使用 HTTPS 服务地址")
	}
	return u.Scheme + "://" + u.Host, nil
}

func parseConfig(args []string) (config, error) {
	var c config
	fs := flag.NewFlagSet("qmdj-api", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.StringVar(&c.listen, "listen", "127.0.0.1:33096", "本机监听地址")
	fs.StringVar(&c.origin, "origin", chartapi.OfficialURL, "对外服务地址")
	fs.StringVar(&c.account, "account", "https://qmdj-auth.lfen.ink", "账号服务地址")
	fs.StringVar(&c.logPath, "log", "", "访问日志文件")
	var proxyURL *string
	fs.Func("proxy", "备用回环 HTTP 代理", func(raw string) error {
		proxyURL = &raw
		return nil
	})
	var archivePath *string
	fs.Func("legacy", "旧版 ZIP 文件路径", func(path string) error {
		archivePath = &path
		return nil
	})
	fs.BoolVar(&c.stop, "stop", false, "通知正在运行的服务正常停止")
	if fs.Parse(args) != nil || fs.NArg() != 0 {
		return c, errors.New("用法：qmdj-api --listen 回环地址:端口 [--origin 服务地址] [--account 账号服务地址] [--proxy 回环HTTP代理] [--log 文件] [--legacy 旧版ZIP文件] [--stop]")
	}
	addr, err := netip.ParseAddrPort(c.listen)
	if err != nil || !addr.Addr().IsLoopback() || addr.Addr().Zone() != "" {
		return c, errors.New("只能监听本机回环地址，请指定端口")
	}
	c.listen = addr.String()
	if c.origin, err = endpoint(c.origin); err != nil {
		return c, err
	}
	c.account, err = endpoint(c.account)
	if err == nil && proxyURL != nil {
		c.proxy, err = proxyAddress(*proxyURL)
	}
	if err == nil && archivePath != nil && !c.stop {
		c.legacy, err = loadLegacy(*archivePath)
	}
	return c, err
}

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer) error {
	cfg, err := parseConfig(args)
	if err != nil {
		return err
	}
	if cfg.stop {
		return requestStop(cfg.listen)
	}
	if cfg.logPath != "" {
		writer := &rotatingLog{path: cfg.logPath}
		if writer.open() != nil {
			return errors.New("无法打开访问日志文件")
		}
		defer writer.Close()
		out = writer
	}
	ln, err := net.Listen("tcp", cfg.listen)
	if err != nil {
		return errors.New("启动失败，监听端口已被占用或不可用")
	}
	defer ln.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	release, err := watchStop(ln.Addr().String(), stop)
	if err != nil {
		return err
	}
	defer release()
	if serve(ctx, ln, cfg, out) != nil {
		return errors.New("服务已中断")
	}
	return nil
}

func serve(ctx context.Context, ln net.Listener, c config, out io.Writer) error {
	account := newAccountService(c.account, c.proxy)
	defer account.client.CloseIdleConnections()
	keys := newKeyring(account.check)
	c.listen = ln.Addr().String()
	handler := account.handler(c, keys, out)
	server := &http.Server{
		Handler: handler, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 45 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10,
		ErrorLog: log.New(io.Discard, "", 0),
	}
	background, cancel := context.WithCancel(context.Background())
	defer cancel()
	go account.keepWarm(background)
	stopped := make(chan struct{})
	go func() { defer close(stopped); keys.reportLoop(background) }()
	done := make(chan error, 1)
	go func() { done <- server.Serve(ln) }()
	var err error
	select {
	case <-ctx.Done():
	case err = <-done:
	}
	// 停止接收新请求，给最后一批成功请求留出补报时间。
	drain, finish := context.WithTimeout(context.Background(), 5*time.Second)
	defer finish()
	wait, release := context.WithTimeout(drain, 3500*time.Millisecond)
	defer release()
	if server.Shutdown(wait) != nil {
		_ = server.Close()
	}
	cancel()
	select {
	case <-stopped:
	case <-drain.Done():
		return err
	}
	keys.report(drain, true)
	return err
}
