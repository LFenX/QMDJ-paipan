//go:build webui

// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package client

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:web/dist
var bundled embed.FS

func Assets() http.Handler {
	root, err := fs.Sub(bundled, "web/dist")
	if err != nil {
		panic(err)
	}
	return http.FileServerFS(root)
}
