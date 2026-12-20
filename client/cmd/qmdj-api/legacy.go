package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"net/http"
	"net/url"
	"os"
	"time"
)

const legacyPath = "/download/qmdj-legacy.zip"

type legacyArchive struct {
	data  []byte
	tag   string
	slots chan struct{}
}

func loadLegacy(path string) (*legacyArchive, error) {
	// 哈希、完整下载和断点续传都使用同一份快照，运行中替换磁盘文件不影响现有响应。
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("启动失败，无法读取 --legacy 指定的文件，请检查文件路径和读取权限")
	}
	if _, err := zip.NewReader(bytes.NewReader(data), int64(len(data))); err != nil {
		return nil, errors.New("启动失败，--legacy 指定的文件不是有效的 ZIP 压缩包")
	}
	return &legacyArchive{data: data, tag: contentTag(data), slots: make(chan struct{}, 8)}, nil
}

func (a *legacyArchive) serve(w http.ResponseWriter, r *http.Request) {
	if a == nil {
		http.Error(w, "未提供旧版压缩包", http.StatusNotFound)
		return
	}
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	default:
		w.Header().Set("Retry-After", "5")
		http.Error(w, "同时下载的请求过多，请稍后再试", http.StatusServiceUnavailable)
		return
	}
	// 文件比计算响应大得多，不能延长其他接口的默认写入期限。
	err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Minute))
	if err != nil && !errors.Is(err, http.ErrNotSupported) {
		http.Error(w, "暂时无法下载旧版压缩包", http.StatusServiceUnavailable)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/zip")
	h.Set("Content-Disposition", `attachment; filename="qmdj-legacy.zip"; filename*=UTF-8''`+url.PathEscape("奇门遁甲排盘-旧版.zip"))
	h.Set("Cache-Control", "public, max-age=3600")
	h.Set("ETag", a.tag)
	http.ServeContent(w, r, "qmdj-legacy.zip", time.Time{}, bytes.NewReader(a.data))
}
