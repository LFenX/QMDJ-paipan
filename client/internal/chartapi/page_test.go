package chartapi

import (
	"regexp"
	"strings"
	"testing"
)

// 系统浏览器直接加载内嵌 HTML，不会经过客户端前端的编译和兼容处理。
func TestPageChromium69(t *testing.T) {
	markup, body, ok := strings.Cut(string(page), "<script>")
	script, _, end := strings.Cut(body, "</script>")
	if !ok || !end || script == "" {
		t.Fatal("没有可检查的内嵌脚本")
	}
	for _, pattern := range []string{
		`\?\?|\?\.|&&=|\|\|=`,
		`\.\s*(replaceChildren|replaceAll|at|matchAll|toSorted|toReversed|toSpliced|with)\s*\(`,
		`\b(Object\.fromEntries|Object\.hasOwn|Promise\.allSettled|Promise\.any|structuredClone)\s*\(`,
	} {
		if found := regexp.MustCompile(pattern).FindString(script); found != "" {
			t.Errorf("Chromium 69 不支持 %q", found)
		}
	}
	if found := regexp.MustCompile(`\b(inset|padding-inline|padding-block)\s*:|:(is|where|has)\(|width:\s*min\(`).FindString(markup); found != "" {
		t.Errorf("旧浏览器的布局不能依赖 %q", found)
	}
	if strings.Contains(markup, "gap:") && (!strings.Contains(script, "'no-gap'") || !strings.Contains(markup, ".no-gap ")) {
		t.Fatal("弹性布局需要兼容不支持 gap 的浏览器")
	}
}
