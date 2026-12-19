package webwindow

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBounds(t *testing.T) {
	path := filepath.Join(t.TempDir(), "window.json")
	if readBounds(path).valid() {
		t.Fatal("首次启动应使用默认位置")
	}
	saved := bounds{Rect: rect{-1580, 30, -480, 750}, Maximized: true}
	saved.save(path)
	if readBounds(path) != saved {
		t.Fatal("副屏位置或最大化状态没有保留")
	}
	for _, bad := range []bounds{
		{}, {Rect: rect{20, 20, 15, 15}}, {Rect: rect{0, 0, 100, 150}},
		{Rect: rect{-2147483648, 0, 2147483647, 720}},
	} {
		if bad.valid() {
			t.Fatalf("接受了无效的窗口范围 %+v", bad)
		}
		bad.save(path)
		if readBounds(path) != saved {
			t.Fatal("无效位置覆盖了有效配置")
		}
	}
	if err := os.WriteFile(path, []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if readBounds(path).valid() {
		t.Fatal("损坏的配置应恢复默认位置")
	}
}

func TestFrameAtDesktopScales(t *testing.T) {
	for _, dpi := range []int32{96, 120, 144} {
		size := frame(width, height, dpi)
		if size.X < width*dpi/96 || size.Y < height*dpi/96 {
			t.Errorf("缩放后内容区不足，DPI=%d", dpi)
		}
	}
}
