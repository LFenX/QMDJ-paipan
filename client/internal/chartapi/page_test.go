package chartapi

import (
	"os/exec"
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

func TestCopyDuringClick(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("点按复制测试需要 Node.js")
	}
	_, body, _ := strings.Cut(string(page), "<script>")
	script, _, ok := strings.Cut(body, "const address=location.origin")
	if !ok {
		t.Fatal("没有找到复制按钮的事件绑定")
	}
	const setup = `
import assert from 'node:assert/strict';
const button={dataset:{copy:'origin'}}, notice={}, calls=[];
let sync=true, expire;
const setTimeout=(fn,ms)=>{if(ms===1000)expire=fn};
const document={
  body:{appendChild(){}},
  getElementById:id=>id==='notice'?notice:{textContent:'示例'},
  querySelectorAll:()=>[button],
  createElement:()=>({style:{},scrollHeight:1,append(){},focus(){},select(){},setSelectionRange(){},remove(){}}),
  execCommand(cmd){
    calls.push(cmd);
    if(sync==='throw')throw Error();
    return sync;
  }
};
const navigator={clipboard:{writeText(text){calls.push(text);return Promise.resolve()}}};
`
	const check = `
// 点按回调尚未让出执行权时就要完成复制，否则 WebView 可能撤销授权。
const clicked=button.onclick();
assert.deepEqual(calls,['copy']);
await clicked;
assert.equal(button.textContent,'已复制');
for(sync of [false,'throw']){
  calls.length=0;
  await button.onclick();
  assert.deepEqual(calls,['copy','示例']);
  assert.equal(button.textContent,'已复制');
}
expire=undefined;
navigator.clipboard.writeText=()=>new Promise(()=>{});
const pending=button.onclick();
expire();
await pending;
assert.match(notice.textContent,/手动选中/);
`
	cmd := exec.CommandContext(t.Context(), node, "--input-type=module")
	cmd.Stdin = strings.NewReader(setup + script + check)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("复制顺序或超时不符合预期 %v\n%s", err, out)
	}
}
