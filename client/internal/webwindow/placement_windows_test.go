package webwindow

import (
	"os"
	"path/filepath"
	"strings"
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
	for _, data := range []string{"{", `{"Rect":{"Right":748,"Bottom":970}}` + strings.Repeat(" ", 8192)} {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if readBounds(path).valid() {
			t.Fatal("损坏或过大的配置应恢复默认位置")
		}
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
			maxW := area.Right - area.Left - g.inset.X
			wantH := min(970*dpi/96, area.Bottom-area.Top-g.inset.Y, maxW+222*dpi/96)
			wantW := min(maxW, max(560*dpi/96, wantH-222*dpi/96))
			if w != wantW || h != wantH {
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
		{geometry{rect{0, 0, 1920, 1040}, 96, point{16, 39}}, point{576, 679}},
		{geometry{rect{0, 0, 1920, 1040}, 120, point{20, 48}}, point{720, 848}},
		{geometry{rect{0, 0, 1920, 1040}, 144, point{22, 56}}, point{862, 1016}},
		{geometry{rect{0, 0, 1366, 728}, 144, point{22, 56}}, point{862, 728}},
		{geometry{rect{0, 0, 1080, 1840}, 144, point{22, 56}}, point{862, 1016}},
	} {
		if got := tc.g.fitHeight(0); got != tc.want {
			t.Errorf("最小窗口 %v，预期 %v", got, tc.want)
		}
	}
}

func TestSizingEdges(t *testing.T) {
	for _, dpi := range []int32{96, 120, 144} {
		g := geometry{rect{0, 0, 3000, 2300}, dpi, frame(0, 0, dpi)}
		start := g.initial()
		for edge := uintptr(1); edge <= 8; edge++ {
			left := edge == 1 || edge == 4 || edge == 7
			top := edge >= 3 && edge <= 5
			for _, delta := range []point{{90, 30}, {20, 80}, {-105, -30}, {-15, -90}} {
				r := start
				if edge != 3 && edge != 6 {
					if left {
						r.Left -= delta.X
					} else {
						r.Right += delta.X
					}
				}
				if edge != 1 && edge != 2 {
					if top {
						r.Top -= delta.Y
					} else {
						r.Bottom += delta.Y
					}
				}
				got := g.resize(r, edge, start)
				if inferred := changedEdge(start, r); inferred != edge {
					t.Errorf("Edge 推断方向 %d，预期 %d", inferred, edge)
				}
				want := delta.Y
				if edge == 1 || edge == 2 || (edge != 3 && edge != 6 && (delta.X == 90 || delta.X == -105)) {
					want = delta.X
				}
				if got.size() != (point{start.size().X + want, start.size().Y + want}) {
					t.Errorf("DPI %d，方向 %d，拖动 %v，预期宽高变化 %d，实际窗口 %v", dpi, edge, delta, want, got)
				}
				if left && got.Right != start.Right || !left && got.Left != start.Left || top && got.Bottom != start.Bottom || !top && got.Top != start.Top {
					t.Errorf("方向 %d 拖动改变了对边 %+v", edge, got)
				}
			}
		}
	}
}

func TestPortraitRestore(t *testing.T) {
	g := geometry{rect{0, 0, 1920, 1080}, 96, point{16, 39}}
	for _, tc := range []struct{ before, want rect }{
		{rect{45, 48, 1301, 947}, rect{45, 48, 699, 947}},
		{rect{45, 48, 699, 947}, rect{45, 48, 699, 947}},
		{rect{45, 48, 1100, 767}, rect{45, 48, 621, 767}},
		{rect{1450, 60, 2700, 959}, rect{1266, 60, 1920, 959}},
		{rect{-80, -60, 2050, 1150}, rect{0, 0, 835, 1080}},
	} {
		if got := g.resize(tc.before, 0, rect{}); got != tc.want {
			t.Errorf("旧窗口 %v，实际 %v，预期 %v", tc.before, got, tc.want)
		}
	}
}

func TestPortraitLimits(t *testing.T) {
	g := geometry{rect{0, 0, 1920, 1080}, 96, point{16, 39}}
	for _, tc := range []struct {
		height int32
		want   point
	}{
		{610, point{560, 640}}, {640, point{560, 640}}, {720, point{560, 720}},
		{781, point{560, 781}}, {782, point{560, 782}}, {783, point{561, 783}},
		{1500, point{819, 1041}},
	} {
		if got := g.fitHeight(tc.height + 39); got != (point{tc.want.X + 16, tc.want.Y + 39}) {
			t.Errorf("高度 %d，实际 %v", tc.height, got)
		}
	}
	short := rect{20, 20, 596, 739}
	if got := g.resize(rect{20, 20, 560, 739}, 2, short); got != short {
		t.Errorf("最小宽度处不应增高 %v", got)
	}
}

func TestEdgeWaitsForRelease(t *testing.T) {
	start := rect{100, 90, 800, 1035}
	mid := rect{100, 90, 700, 1035}
	end := rect{100, 90, 640, 1035}
	e := edgeResize{stable: start}
	for _, r := range []rect{mid, mid, mid, end, end} {
		if e.settled(r, true) {
			t.Fatal("拖动时不应调整 Edge 窗口")
		}
	}
	if e.settled(mid, false) || e.settled(end, false) || !e.settled(end, false) {
		t.Fatal("应等到松手且尺寸稳定后才校正")
	}
	e.stable = end
	if e.settled(end, false) || e.settled(end, false) {
		t.Fatal("稳定后不应重复校正")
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
