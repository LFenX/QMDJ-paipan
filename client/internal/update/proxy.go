// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
)

func updateTransport() http.RoundTripper {
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		return http.DefaultTransport
	}
	// 代理只供更新请求使用，不能改变登录或其他服务的传输设置。
	transport := base.Clone()
	transport.Proxy = proxySelector(http.ProxyFromEnvironment, systemProxy)
	return transport
}

type proxyFunc func(*http.Request) (*url.URL, error)

func proxySelector(environment proxyFunc, readSystem func() string) proxyFunc {
	return func(req *http.Request) (*url.URL, error) {
		host := strings.TrimSuffix(strings.ToLower(req.URL.Hostname()), ".")
		if ip := net.ParseIP(host); host == "localhost" || strings.HasSuffix(host, ".localhost") || ip.IsLoopback() || !strings.ContainsAny(host, ".:") {
			return nil, nil
		}
		address, err := environment(req)
		if address != nil || err != nil {
			return address, err
		}
		// 已配置环境代理却返回直连时，须尊重 NO_PROXY 的例外。
		name := strings.ToUpper(req.URL.Scheme) + "_PROXY"
		if os.Getenv(name) != "" || os.Getenv(strings.ToLower(name)) != "" {
			return nil, nil
		}
		// 每次请求重读设置，切换 Windows 代理后无需重启客户端。
		return parseProxy(readSystem(), req.URL.Scheme), nil
	}
}

func parseProxy(raw, scheme string) *url.URL {
	var address string
	for _, part := range strings.Split(raw, ";") {
		part = strings.TrimSpace(part)
		key, val, split := strings.Cut(part, "=")
		if !split && address == "" {
			address = part
		}
		if split && strings.EqualFold(strings.TrimSpace(key), scheme) {
			address = strings.TrimSpace(val)
			break
		}
	}
	if address == "" {
		return nil
	}
	if !strings.Contains(address, "://") {
		address = "http://" + address
	}
	u, err := url.Parse(address)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return nil
	}
	switch u.Scheme {
	case "https", "http", "socks5", "socks5h":
		return u
	}
	return nil
}
