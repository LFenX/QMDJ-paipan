package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

const backupDelay = 800 * time.Millisecond

func proxyAddress(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err == nil && u.Scheme == "http" && u.User == nil && !strings.ContainsAny(raw, "?#") && (u.Path == "" || u.Path == "/") {
		addr, err := netip.ParseAddrPort(u.Host)
		if err == nil && addr.Addr().IsLoopback() && addr.Addr().Zone() == "" && addr.Port() != 0 {
			return addr.String(), nil
		}
	}
	return "", errors.New("备用代理只能使用带端口的本机回环 HTTP 地址")
}

type dialFunc func(context.Context, string, string) (net.Conn, error)

type accountDialer struct {
	dial  dialFunc
	proxy string
	tr    *http.Transport
}

func installBackup(tr *http.Transport, proxy string) {
	d := accountDialer{dial: tr.DialContext, proxy: proxy, tr: tr}
	tr.Proxy = nil
	tr.DialContext = d.routes(false)
	tr.DialTLSContext = d.routes(true)
}

// 只竞争连接。隧道及证书校验都完成后，Transport 才会向胜出的连接写入一次请求。
func (d accountDialer) routes(secure bool) dialFunc {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		return firstConnection(ctx, func(ctx context.Context, backup bool) (net.Conn, error) {
			target := addr
			if backup {
				target = d.proxy
			}
			conn, err := d.dial(ctx, network, target)
			if err != nil {
				return nil, err
			}
			if backup {
				if err := openTunnel(ctx, conn, addr); err != nil {
					conn.Close()
					return nil, err
				}
			}
			if !secure {
				return conn, nil
			}
			return d.handshake(ctx, conn, addr)
		})
	}
}

func (d accountDialer) handshake(ctx context.Context, conn net.Conn, addr string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		conn.Close()
		return nil, err
	}
	// 两条线路都按账号服务的域名校验证书，沿用 Transport 的协议协商配置。
	cfg := d.tr.TLSClientConfig.Clone()
	if cfg == nil {
		cfg = &tls.Config{}
	}
	cfg.ServerName = host
	client := tls.Client(conn, cfg)
	if err := client.HandshakeContext(ctx); err != nil {
		conn.Close()
		return nil, err
	}
	return client, nil
}

func openTunnel(ctx context.Context, conn net.Conn, addr string) error {
	// CONNECT 只包含目标地址，代理看不到账号服务的认证头。
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	req := &http.Request{Method: http.MethodConnect, Host: addr, URL: &url.URL{Opaque: addr}}
	if err := req.Write(conn); err != nil {
		return err
	}
	resp, err := http.ReadResponse(bufio.NewReader(io.LimitReader(conn, 16<<10)), req)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return errors.New("备用代理未能建立连接")
	}
	return nil
}

func firstConnection(ctx context.Context, connect func(context.Context, bool) (net.Conn, error)) (net.Conn, error) {
	// Transport 可将拨号与请求的取消信号分离，必须单独限制建连时间。
	ctx, cancel := context.WithTimeout(ctx, attemptLimit)
	defer cancel()
	type result struct {
		conn net.Conn
		err  error
	}
	ready := make(chan result)
	try := func(backup bool) {
		conn, err := connect(ctx, backup)
		select {
		case ready <- result{conn, err}:
		case <-ctx.Done():
			if conn != nil {
				conn.Close()
			}
		}
	}
	go try(false)
	timer := time.NewTimer(backupDelay)
	defer timer.Stop()
	pending := 2
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case r := <-ready:
		if r.err == nil {
			return r.conn, nil
		}
		pending--
	case <-timer.C:
	}
	go try(true)
	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case r := <-ready:
			pending--
			if r.err == nil || pending == 0 {
				return r.conn, r.err
			}
		}
	}
}
