//go:build qmdj_mobile

package main

import (
	"context"
	"errors"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

func (b *bridge) openService(address string) error {
	if address == chartapi.OfficialURL {
		_, err := b.call(context.Background(), message{Op: "openOfficial"})
		return err
	}
	// 说明页只需要端口，外壳不接受任意网址或本机引擎的启动参数。
	port, ok := strings.CutPrefix(address, "http://127.0.0.1:")
	n, err := strconv.Atoi(port)
	if !ok || err != nil || n < 1024 || n > 65535 || strconv.Itoa(n) != port {
		return errHost
	}
	_, err = b.call(context.Background(), message{Op: "openService", Value: port})
	return err
}

func (b *bridge) activity() license.Activity {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	reply, err := b.call(ctx, message{Op: "activity"})
	if err != nil {
		return license.Activity{}
	}
	a := license.Activity{Foreground: reply.Foreground}
	// 安卓的 elapsedRealtime 包含休眠时间。只用相对时长，不在两个进程间同步时钟。
	if age := reply.IdleMS; age != nil && *age >= 0 && *age <= (24*time.Hour).Milliseconds() {
		a.LastInput = time.Now().Add(-time.Duration(*age) * time.Millisecond)
	}
	return a
}

func (b *bridge) verifyAPK(path string) error {
	_, err := b.call(context.Background(), message{Op: "verifyPackage", Value: filepath.Base(path)})
	if err != nil {
		return errors.New("安装包的应用编号、版本或签名不匹配，已停止更新。")
	}
	return nil
}

func (b *bridge) install(path string) error {
	_, err := b.call(context.Background(), message{Op: "install", Value: filepath.Base(path)})
	if err != nil {
		return errors.New("无法打开系统安装界面，请确认安装包签名和安装权限。")
	}
	return nil
}

func (b *bridge) notes(address string) {
	_, _ = b.call(context.Background(), message{Op: "notes", Value: address})
}

func (b *bridge) monitor(licenses *license.Manager, checkUpdates func()) {
	for {
		select {
		case <-b.done:
			return
		case <-b.visibility:
			state := b.activity()
			licenses.Observe(state)
			if state.Foreground {
				checkUpdates()
				licenses.Focus()
			} else {
				// 应用进入后台后可能随时被系统回收，不能只等每分钟的定时写入。
				_ = licenses.Flush()
			}
		}
	}
}
