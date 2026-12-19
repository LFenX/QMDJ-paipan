package main

import (
	"net"
	"sync"
	"testing"
	"time"
)

func TestWindowsStopEvent(t *testing.T) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal("未取得测试端口")
	}
	defer ln.Close()
	addr := ln.Addr().String()
	stopped := make(chan struct{})
	release, err := watchStop(addr, sync.OnceFunc(func() { close(stopped) }))
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	if err := run([]string{"--listen", addr, "--stop"}, nil); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("未收到正常停止通知")
	}
}
