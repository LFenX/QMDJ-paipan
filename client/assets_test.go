package client

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHomePage(t *testing.T) {
	page := httptest.NewRecorder()
	Assets().ServeHTTP(page, httptest.NewRequest("GET", "/", nil))
	if page.Code != 200 || !strings.HasPrefix(page.Header().Get("Content-Type"), "text/html") ||
		!strings.Contains(strings.ToLower(page.Body.String()), "<html") {
		t.Fatal("未加载客户端首页")
	}
}
