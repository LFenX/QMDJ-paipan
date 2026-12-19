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

func (g geometry) fit(size point) point {
	w := max(size.X, minWidth*g.dpi/96+g.inset.X)
	h := max(size.Y, minHeight*g.dpi/96+g.inset.Y)
	// 高缩放小屏可能容纳不下最小窗口，先保证工作区和客户区比例。
	if g.area.Right > g.area.Left && g.area.Bottom > g.area.Top {
		w = min(w, g.area.Right-g.area.Left)
		h = min(h, g.area.Bottom-g.area.Top)
	}
	h = min(h, (w-g.inset.X)*5/7+g.inset.Y)
	return point{w, h}
}

func (g geometry) initial() rect {
	size := point{width*g.dpi/96 + g.inset.X, height*g.dpi/96 + g.inset.Y}
	return centered(g.area, g.fit(size))
}

func (g geometry) resize(r rect, edge uintptr) rect {
	// 鼠标拖过屏幕边缘时先截断拖动范围，避免把固定边推走。
	if edge != 0 && g.area.Right > g.area.Left && g.area.Bottom > g.area.Top {
		r.Left, r.Top = max(g.area.Left, r.Left), max(g.area.Top, r.Top)
		r.Right, r.Bottom = min(g.area.Right, r.Right), min(g.area.Bottom, r.Bottom)
	}
	request := point{r.Right - r.Left, r.Bottom - r.Top}
	size := g.fit(request)
	if edge == 0 && request == size {
		return r
	}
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
