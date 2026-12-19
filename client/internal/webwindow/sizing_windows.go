package webwindow

type geometry struct {
	area  rect
	dpi   int32
	inset point
}

func windowGeometry(handle uintptr) geometry {
	dpi := dpiFor(handle)
	return geometry{workArea(handle), dpi, frame(0, 0, dpi)}
}

func (g geometry) fitHeight(outerHeight int32) point {
	h := max(outerHeight-g.inset.Y, minHeight*g.dpi/96)
	offset := boardOffset * g.dpi / 96
	// 九宫以外的上下内容比左右留白多 222 个逻辑像素。
	minW := minWidth * g.dpi / 96
	if g.area.Right > g.area.Left && g.area.Bottom > g.area.Top {
		availableW := max(0, g.area.Right-g.area.Left-g.inset.X)
		minW = min(minW, availableW)
		h = min(h, g.area.Bottom-g.area.Top-g.inset.Y, availableW+offset)
	}
	return point{max(minW, h-offset) + g.inset.X, h + g.inset.Y}
}

func (g geometry) initial() rect {
	return centered(g.area, g.fitHeight(height*g.dpi/96+g.inset.Y))
}

func (r rect) size() point { return point{r.Right - r.Left, r.Bottom - r.Top} }

func distance(a, b int32) int32 { return max(a-b, b-a) }

// Edge 的窗口在另一个进程，松手后用固定边推断拖动方向。还原和移动按高度处理。
func changedEdge(start, r rect) uintptr {
	if start == (rect{}) || start.size() == r.size() {
		return 0
	}
	var side uintptr
	if start.Left == r.Left && start.Right != r.Right {
		side = 2
	}
	if start.Right == r.Right && start.Left != r.Left {
		side = 1
	}
	if start.Bottom == r.Bottom && start.Top != r.Top {
		return 3 + side
	}
	if start.Top == r.Top && start.Bottom != r.Bottom {
		return 6 + side
	}
	return side
}

func byWidth(edge uintptr, start, current point) bool {
	switch edge {
	case 1, 2:
		return true
	case 4, 5, 7, 8:
		// 用开始拖动前的尺寸比较，避免上一次自动换算反过来影响主方向。
		return distance(current.X, start.X) > distance(current.Y, start.Y)
	default:
		return false
	}
}

func (g geometry) resize(r rect, edge uintptr, start rect) rect {
	// 鼠标拖过屏幕边缘时先截断拖动范围，避免把固定边推走。
	if edge != 0 && g.area.Right > g.area.Left && g.area.Bottom > g.area.Top {
		r.Left, r.Top = max(g.area.Left, r.Left), max(g.area.Top, r.Top)
		r.Right, r.Bottom = min(g.area.Right, r.Right), min(g.area.Bottom, r.Bottom)
	}
	request, original := r.size(), start.size()
	if byWidth(edge, original, request) {
		w := request.X - g.inset.X
		request.Y = max(w, minWidth*g.dpi/96) + boardOffset*g.dpi/96 + g.inset.Y
		// 矮窗口的宽度已经固定到下限。继续往里拖时不应突然变高。
		if w <= minWidth*g.dpi/96 && original.Y > 0 {
			request.Y = min(original.Y, request.Y)
		}
	}
	size := g.fitHeight(request.Y)
	// 从左边或上边拖动时固定对边，避免窗口随鼠标一起移动。
	x, y := r.Left, r.Top
	switch edge {
	case 1, 4, 7:
		x = r.Right - size.X
	}
	switch edge {
	case 3, 4, 5:
		y = r.Bottom - size.Y
	}
	if g.area.Right > g.area.Left && g.area.Bottom > g.area.Top {
		x = max(g.area.Left, min(x, g.area.Right-size.X))
		y = max(g.area.Top, min(y, g.area.Bottom-size.Y))
	}
	return rect{x, y, x + size.X, y + size.Y}
}
