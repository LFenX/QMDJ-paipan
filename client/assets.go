//go:build !webui

package client

import (
	"io"
	"net/http"
)

func Assets() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && r.URL.Path != "/index.html" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>温氏奇门遁甲排盘</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#faf9f5;color:#141413;font:16px "Microsoft YaHei",sans-serif}main{max-width:32em;padding:2rem}h1{font-size:1.5em;font-weight:600}@media(prefers-color-scheme:dark){body{background:#262624;color:#faf9f5}}</style>
<main><h1>温氏奇门遁甲排盘</h1><p>当前是开发版本，尚未嵌入客户端页面。</p></main></html>`)
	})
}
