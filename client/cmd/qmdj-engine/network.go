//go:build qmdj_mobile

// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// 安卓没有通用的 resolv.conf，域名解析交给当前网络的系统解析器，沿用私有 DNS 和 VPN 配置。
func (b *bridge) dial(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	d := &net.Dialer{Timeout: 8 * time.Second, KeepAlive: 30 * time.Second}
	if net.ParseIP(host) != nil {
		return d.DialContext(ctx, network, address)
	}
	reply, err := b.call(ctx, message{Op: "resolve", Value: host})
	if err != nil {
		return nil, err
	}
	err = errors.New("当前网络无法解析地址")
	for _, ip := range strings.Fields(reply.Value) {
		if net.ParseIP(ip) == nil {
			continue
		}
		next, cancel := context.WithTimeout(ctx, 3*time.Second)
		var conn net.Conn
		conn, err = d.DialContext(next, network, net.JoinHostPort(ip, port))
		cancel()
		if err == nil {
			return conn, nil
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil, err
}

func (b *bridge) proxy(r *http.Request) (*url.URL, error) {
	if ip := net.ParseIP(r.URL.Hostname()); ip.IsLoopback() || r.URL.Hostname() == "localhost" {
		return nil, nil
	}
	// 代理选择只需要目标站点，不把请求路径、查询和用户信息送入管道。
	reply, err := b.call(r.Context(), message{Op: "proxy", Value: r.URL.Scheme + "://" + r.URL.Host})
	if err != nil || reply.Value == "" {
		return nil, err
	}
	p, err := url.Parse(reply.Value)
	if err != nil || p.Hostname() == "" || p.User != nil || (p.Scheme != "http" && p.Scheme != "socks5") {
		return nil, errHost
	}
	return p, nil
}
