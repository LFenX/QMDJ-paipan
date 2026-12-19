package main

import (
	"bytes"
	_ "embed"
	"net/http"
	"time"
)

//go:generate powershell.exe -NoProfile -NonInteractive -Command "Copy-Item -LiteralPath ../../../assets/qmdj.ico -Destination icons/favicon.ico"
//go:generate magick -background "#c96442" -density 4320 ../../../assets/qmdj.svg -alpha remove -alpha off -resize 180x180 -strip PNG24:icons/apple-touch-icon.png

//go:embed icons/favicon.ico
var favicon []byte

//go:embed icons/apple-touch-icon.png
var touchIcon []byte

func icon(contentType string, data []byte) http.HandlerFunc {
	tag := document("", data).ETag
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("ETag", tag)
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
	}
}
