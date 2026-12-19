//go:build qmdj_mobile

package main

import (
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

func TestActivity(t *testing.T) {
	b, req, res, _, _ := pair(t)
	for _, sample := range []struct {
		foreground bool
		idle       int64
		touched    bool
	}{
		{true, 0, false},
		{true, 0, true},
		{true, 299000, true},
		{true, 301000, true},
		{false, 500, true},
		{true, -1, true},
	} {
		got := make(chan license.Activity, 1)
		before := time.Now()
		go func() { got <- b.activity() }()
		var m message
		if req.Decode(&m) != nil || m.Op != "activity" {
			t.Fatal("缺少活动采样")
		}
		reply := message{ID: m.ID, Foreground: sample.foreground}
		if sample.touched {
			reply.IdleMS = &sample.idle
		}
		if res.Encode(reply) != nil {
			t.Fatal("写活动采样失败")
		}
		state := <-got
		if state.Foreground != sample.foreground {
			t.Fatal("前台状态不一致")
		}
		if !sample.touched || sample.idle < 0 {
			if !state.LastInput.IsZero() {
				t.Fatal("没有触摸也会开始计时")
			}
		} else {
			sampled := state.LastInput.Add(time.Duration(sample.idle) * time.Millisecond)
			if sampled.Before(before) || sampled.After(time.Now()) {
				t.Fatal("触摸时间换算不正确")
			}
		}
	}
}

func TestVisibilityDoesNotBlockStore(t *testing.T) {
	b, req, res, _, _ := pair(t)
	file := protectedFile{host: b, name: "device.dat"}
	done := make(chan error, 1)
	go func() { _, err := file.Load(); done <- err }()
	var m message
	if req.Decode(&m) != nil || m.Op != "load" || m.Value != file.name {
		t.Fatal("加密文件名丢失")
	}
	for range 3 {
		if res.Encode(message{Op: "visibility"}) != nil {
			t.Fatal("生命周期消息发送失败")
		}
	}
	if res.Encode(message{ID: m.ID}) != nil || <-done != nil {
		t.Fatal("前台切换阻塞加密文件读取")
	}
	select {
	case <-b.visibility:
	default:
		t.Fatal("未收到前台切换通知")
	}
}

func TestOpenService(t *testing.T) {
	b, req, res, _, _ := pair(t)
	for _, bad := range []string{"http://127.0.0.1:80", "http://127.0.0.1:65536", "http://localhost:8765", "http://127.0.0.1:8765/path", "http://127.0.0.1:8765?query", "http://127.0.0.1:8765#fragment", "https://example.com:8765"} {
		if err := b.openService(bad); err == nil {
			t.Fatal("不应打开非服务地址")
		}
	}
	for _, failed := range []bool{false, true} {
		done := make(chan error, 1)
		go func() { done <- b.openService("http://127.0.0.1:8765") }()
		var m message
		if req.Decode(&m) != nil || m.Op != "openService" || m.Value != "8765" {
			t.Fatal("应只传递说明页端口")
		}
		if res.Encode(message{ID: m.ID, Failed: failed}) != nil || (<-done != nil) != failed {
			t.Fatal("未反映系统浏览器的启动结果")
		}
	}
}

func TestOpenOfficial(t *testing.T) {
	b, req, res, _, _ := pair(t)
	const official = "https://qmdj.lfen.ink"
	for _, suffix := range []string{"/", ".example.com", ":443", "?query", "#fragment", "@example.com"} {
		if b.openService(official+suffix) == nil {
			t.Fatal("官方地址必须完全相等")
		}
	}
	for _, failed := range []bool{false, true} {
		done := make(chan error, 1)
		go func() { done <- b.openService(official) }()
		var m message
		if req.Decode(&m) != nil || m.Op != "openOfficial" || m.Value != "" {
			t.Fatal("官方说明页不能传入外部地址")
		}
		if res.Encode(message{ID: m.ID, Failed: failed}) != nil || (<-done != nil) != failed {
			t.Fatal("未反映系统浏览器的启动结果")
		}
	}
}

func TestUpdateBridge(t *testing.T) {
	b, req, res, _, _ := pair(t)
	const name = "qmdj-android-1.2.3-42.apk"
	for _, failed := range []bool{false, true} {
		done := make(chan error, 1)
		go func() { done <- b.verifyAPK("updates/" + name) }()
		var verify message
		if req.Decode(&verify) != nil || verify.Op != "verifyPackage" || verify.Value != name {
			t.Fatal("签名验证只能读取缓存中的指定 APK")
		}
		if res.Encode(message{ID: verify.ID, Failed: failed}) != nil || (<-done != nil) != failed {
			t.Fatal("未反映安卓签名验证结果")
		}
		go func() { done <- b.install("updates/" + name) }()
		var m message
		if req.Decode(&m) != nil || m.Op != "install" || m.Value != name {
			t.Fatal("安装管道只应传文件名")
		}
		if res.Encode(message{ID: m.ID, Failed: failed}) != nil || (<-done != nil) != failed {
			t.Fatal("未反映系统安装界面的启动结果")
		}
	}
	const address = "https://github.com/LFenX/QMDJ-paipan/releases/tag/v1.2.3"
	go b.notes(address)
	var m message
	if req.Decode(&m) != nil || m.Op != "notes" || m.Value != address || res.Encode(message{ID: m.ID}) != nil {
		t.Fatal("未将发布说明交给系统浏览器")
	}
}
