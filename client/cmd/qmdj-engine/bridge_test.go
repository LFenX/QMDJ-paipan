//go:build qmdj_mobile

package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"net"
	"net/http"
	"testing"
	"time"
)

func pair(t *testing.T) (*bridge, *json.Decoder, *json.Encoder, net.Conn, <-chan struct{}) {
	t.Helper()
	in, host := net.Pipe()
	t.Cleanup(func() { host.Close(); in.Close() })
	host.SetDeadline(time.Now().Add(5 * time.Second))
	event := make(chan struct{}, 1)
	return connect(in, in, func() { event <- struct{}{} }), json.NewDecoder(host), json.NewEncoder(host), host, event
}

func TestStore(t *testing.T) {
	b, req, res, host, _ := pair(t)
	store := protectedFile{host: b}
	data := make([]byte, 48)
	rand.Read(data)
	done := make(chan error, 1)
	go func() {
		if err := store.Save(data); err != nil {
			done <- err
			return
		}
		if v, err := store.Load(); err != nil || !bytes.Equal(v, data) {
			done <- errHost
			return
		}
		done <- store.Clear()
	}()
	for _, op := range []string{"save", "load", "clear"} {
		var m message
		if req.Decode(&m) != nil || m.Op != op {
			t.Fatal("操作顺序不正确")
		}
		if op == "save" && !bytes.Equal(m.Data, data) {
			t.Fatal("存储内容有误")
		}
		reply := message{ID: m.ID}
		if op == "load" {
			reply.Data = data
		}
		if res.Encode(reply) != nil {
			t.Fatal("写入应答失败")
		}
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if store.Save(nil) == nil || store.Save(make([]byte, 65537)) == nil {
		t.Fatal("未拦截非法长度")
	}
	host.Close()
	select {
	case <-b.done:
	case <-time.After(time.Second):
		t.Fatal("外壳退出后管道仍打开")
	}
	if _, err := store.Load(); err == nil {
		t.Fatal("管道中断应报错")
	}
}

func TestCanceledRequestAndNetworkChange(t *testing.T) {
	b, req, res, _, event := pair(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := b.call(ctx, message{Op: "resolve"}); done <- err }()
	var first message
	if req.Decode(&first) != nil {
		t.Fatal("请求未送达")
	}
	cancel()
	if <-done != context.Canceled {
		t.Fatal("未响应取消")
	}
	res.Encode(message{Op: "network"})
	select {
	case <-event:
	case <-time.After(time.Second):
		t.Fatal("切换网络未刷新连接")
	}
	go func() {
		v, err := b.call(context.Background(), message{Op: "proxy"})
		if v.Value != "new" {
			err = errHost
		}
		done <- err
	}()
	var second message
	if req.Decode(&second) != nil {
		t.Fatal("请求未送达")
	}
	res.Encode(message{ID: first.ID, Value: "old"})
	res.Encode(message{ID: second.ID, Value: "new"})
	if <-done != nil {
		t.Fatal("迟到的答复污染了新请求")
	}
}

func TestSystemNetwork(t *testing.T) {
	b, req, res, _, _ := pair(t)
	local, _ := http.NewRequest("GET", "http://127.0.0.1:8787/", nil)
	if p, err := b.proxy(local); err != nil || p != nil {
		t.Fatal("回环地址应直连")
	}
	remote, _ := http.NewRequest("GET", "https://auth.example.com/v1/auth/me", nil)
	ready := make(chan bool, 1)
	go func() {
		p, err := b.proxy(remote)
		ready <- err == nil && p != nil && p.Host == "127.0.0.1:8080"
	}()
	var m message
	if req.Decode(&m) != nil || m.Op != "proxy" || m.Value != "https://auth.example.com" {
		t.Fatal("代理选择参数有误")
	}
	res.Encode(message{ID: m.ID, Value: "http://127.0.0.1:8080"})
	if !<-ready {
		t.Fatal("未使用系统代理")
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	_, port, _ := net.SplitHostPort(listener.Addr().String())
	go func() {
		conn, err := b.dial(context.Background(), "tcp", "auth.example.com:"+port)
		if conn != nil {
			conn.Close()
		}
		ready <- err == nil
	}()
	if req.Decode(&m) != nil || m.Op != "resolve" || m.Value != "auth.example.com" {
		t.Fatal("未请求系统解析")
	}
	res.Encode(message{ID: m.ID, Value: "127.0.0.1"})
	if !<-ready {
		t.Fatal("未使用系统解析结果")
	}
}
