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

func TestFirstWindow(t *testing.T) {
	for _, area := range []rect{
		{0, 0, 1366, 768}, {0, 0, 1366, 728}, {0, 0, 1920, 1080},
		{0, 40, 1920, 1080}, {0, 0, 1920, 1040}, {-2560, 0, 0, 1400},
		{0, 0, 1080, 1840},
	} {
		for _, dpi := range []int32{96, 120, 144} {
			g := geometry{area, dpi, frame(0, 0, dpi)}
			b := g.initial()
			w, h := b.Right-b.Left-g.inset.X, b.Bottom-b.Top-g.inset.Y
			wantW := min(1240*dpi/96, area.Right-area.Left-g.inset.X)
			wantH := min(860*dpi/96, area.Bottom-area.Top-g.inset.Y, wantW*5/7)
			if w != wantW || h != wantH || w*5 < h*7 {
				t.Errorf("工作区 %+v，DPI %d，客户区 %d×%d，预期 %d×%d", area, dpi, w, h, wantW, wantH)
			}
			dx := (b.Left - area.Left) - (area.Right - b.Right)
			dy := (b.Top - area.Top) - (area.Bottom - b.Bottom)
			if b.Left < area.Left || b.Top < area.Top || b.Right > area.Right || b.Bottom > area.Bottom || dx < -1 || dx > 1 || dy < -1 || dy > 1 {
				t.Errorf("工作区 %+v，DPI %d，未居中或窗口越界 %+v", area, dpi, b)
			}
		}
	}
}

func TestResizeMinimum(t *testing.T) {
	for _, tc := range []struct {
		g    geometry
		want point
	}{
		{geometry{rect{0, 0, 1920, 1040}, 96, point{16, 39}}, point{916, 679}},
		{geometry{rect{0, 0, 1920, 1040}, 120, point{20, 48}}, point{1145, 848}},
		{geometry{rect{0, 0, 1920, 1040}, 144, point{22, 56}}, point{1372, 1016}},
		{geometry{rect{0, 0, 1366, 728}, 144, point{22, 56}}, point{1366, 728}},
		{geometry{rect{0, 0, 1080, 1840}, 144, point{22, 56}}, point{1080, 811}},
	} {
		if got := tc.g.fit(point{}); got != tc.want {
			t.Errorf("最小窗口 %v，预期 %v", got, tc.want)
		}
	}
}

func TestSizingEdges(t *testing.T) {
	g := geometry{rect{0, 0, 1920, 1080}, 96, point{16, 39}}
	for edge := uintptr(1); edge <= 8; edge++ {
		proposal := rect{200, 80, 1090, 1030}
		got := g.resize(proposal, edge)
		if got.Right-got.Left != 916 || got.Bottom-got.Top != 681 {
			t.Errorf("边 %d 未按客户区最小宽度和比例限制 %+v", edge, got)
		}
		left := edge == 1 || edge == 4 || edge == 7
		top := edge >= 3 && edge <= 5
		if left && got.Right != proposal.Right || !left && got.Left != proposal.Left || top && got.Bottom != proposal.Bottom || !top && got.Top != proposal.Top {
			t.Errorf("边 %d 改变了对边 %+v", edge, got)
		}
	}
	valid := rect{45, 48, 1200, 790}
	if got := g.resize(valid, 0); got != valid {
		t.Fatalf("用户保存的有效窗口位置发生了变化 %+v", got)
	}
	tall := rect{45, 48, 1061, 990}
	if got := g.resize(tall, 0); got != (rect{45, 48, 1061, 801}) {
		t.Fatalf("旧窗口调整比例后位置或尺寸错误 %+v", got)
	}
	if got := g.resize(rect{-80, -60, 2050, 1150}, 8); got != g.area {
		t.Errorf("拖动超出工作区 %+v", got)
	}
	if got := g.resize(rect{320, 100, 2200, 950}, 2); got != (rect{320, 100, 1920, 950}) {
		t.Errorf("拖过右边界时左边应固定 %+v", got)
	}
}

func TestSmallInstallerWindowUnaffected(t *testing.T) {
	area := rect{0, 0, 1366, 728}
	size := frameFor(560, 500, 96, 0x00ca0000)
	got := centered(area, size)
	if got.Right-got.Left != size.X || got.Bottom-got.Top != size.Y {
		t.Fatal(got)
	}
}
