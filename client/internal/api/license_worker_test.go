package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/chartapi"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

// 只通过子进程管道传递联调数据，使用与本地开发相同的内存 Worker，不访问真实邮件服务。
func localWorker(t *testing.T) (base, key string, inbox *json.Decoder) {
	t.Helper()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("本机 Worker 联调需要 Node.js 22.18 或更新版本")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	t.Cleanup(cancel)
	const js = `
        const [major,minor]=process.versions.node.split('.').map(Number)
        if(major<22 || major===22 && minor<18) process.exit(77)
        const {startLocal}=await import('../../../cloud/auth-worker/dev/server.ts')
        const send=data=>process.stdout.write(JSON.stringify(data)+'\n')
        let publicKey
        const server=await startLocal(0,mail=>send(mail.code),value=>{publicKey=value})
        send({port:server.address().port,publicKey})
        process.stdin.on('end',()=>{server.close();server.closeAllConnections()})
        process.stdin.resume()
    `
	cmd := exec.CommandContext(ctx, node, "--input-type=module", "-e", js)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	inbox = json.NewDecoder(out)
	var init struct {
		Port      int
		PublicKey string
	}
	if inbox.Decode(&init) != nil {
		_ = stdin.Close()
		if e, ok := cmd.Wait().(*exec.ExitError); ok && e.ExitCode() == 77 {
			t.Skip("本机 Worker 联调需要 Node.js 22.18 或更新版本")
		}
		t.Fatal("无法启动本机 Worker")
	}
	t.Cleanup(func() { _ = stdin.Close(); _ = cmd.Wait() })
	return fmt.Sprintf("http://127.0.0.1:%d", init.Port), init.PublicKey, inbox
}

func TestLocalLicenseWorker(t *testing.T) {
	base, key, inbox := localWorker(t)
	now := time.Now().Add(-130 * time.Minute)
	var stores []*memoryStore
	open := func(address string) *Server {
		t.Helper()
		session := &memoryStore{}
		stores = append(stores, session)
		s := testServer(t, base, session)
		files := map[string]*memoryStore{}
		m, err := license.New(s.accounts, license.Config{
			Mode: "enforce", PublicKey: key, OS: "windows", Version: s.version, Now: func() time.Time { return now },
			Store: func(name string) account.Store {
				if files[name] == nil {
					files[name] = &memoryStore{}
					stores = append(stores, files[name])
				}
				return files[name]
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		s.license = m
		s.service = chartapi.New(s.version, t.TempDir()+"/service.json", m.Access, nil)
		s.service.OnSuccess(m.RecordAPI)
		t.Cleanup(s.service.Close)
		expect(t, send(s, "license", nil), 403, "sign_in_required")
		expect(t, send(s, "admin/keys", nil), 403, "sign_in_required")
		expect(t, send(s, "account/code", map[string]any{"email": address, "purpose": "register"}), 200, "")
		var code string
		if inbox.Decode(&code) != nil {
			t.Fatal("没有收到本机注册响应")
		}
		resp := send(s, "account/register", map[string]any{"email": address, "code": code, "remember": true})
		state := expect(t, resp, 200, "")
		if s.accounts.UID() == "" || strings.Contains(resp.Body.String(), s.accounts.UID()) || hasPrivateData(state, false) {
			t.Fatal("账号编号应只在 Go 内使用")
		}
		return s
	}
	status := func(s *Server, want string) map[string]any {
		t.Helper()
		got := expect(t, send(s, "license", nil), 200, "")
		if got["state"] != want || hasPrivateData(got, false) {
			t.Fatalf("期望许可状态 %s，实际 %v", want, got["state"])
		}
		return got
	}
	owner := open("owner@example.com")
	if status(owner, "active")["owner"] != true {
		t.Fatal("管理员需要自动激活")
	}
	expect(t, send(owner, "admin/usage?days=401", nil), 400, "bad_request")
	expect(t, send(owner, "admin/keys/../keys", "{}"), 404, "not_found")
	made := expect(t, send(owner, "admin/keys", map[string]any{"label": "联调", "days": 7, "max_devices": 1}), 200, "")
	record := made["record"].(map[string]any)
	code, ok := made["key"].(string)
	if !ok || code == "" || record["code"] != code {
		t.Fatal("管理员创建记录没有返回完整激活码")
	}
	path := "admin/keys/" + record["id"].(string)
	user := open(email)
	status(user, "missing")
	const chart = `{"year":2026,"month":12,"day":20}`
	for route := range chartFields {
		expect(t, send(user, strings.TrimPrefix(route, "/api/"), chart), 403, "license_required")
	}
	expect(t, send(user, "calendar/lunar-year?year=2025", nil), 200, "")
	expect(t, send(user, "service/start", "{}"), 403, "license_required")
	expect(t, send(user, "service/concurrency", `{"concurrency":8}`), 403, "license_required")
	expect(t, send(user, "admin/keys", nil), 403, "owner_required")
	activated := expect(t, send(user, "license/activate", map[string]any{"key": made["key"]}), 200, "")
	if activated["tail"] != record["tail"] || activated["state"] != "active" || hasPrivateData(activated, false) {
		t.Fatal("激活状态不符")
	}
	expect(t, send(user, "admin/usage", nil), 403, "owner_required")
	expect(t, send(user, "paipan/solar", chart), 200, "")
	expect(t, send(user, "paipan/solar", "{}"), 400, "bad_request")
	ln, port := reserve(t)
	ln.Close()
	srv := expect(t, send(user, "service/start", map[string]int{"port": port}), 200, "")
	for _, p := range []string{"/health", "/v1/detail/now?fields=key"} {
		res, err := http.Get(srv["url"].(string) + p)
		if err != nil {
			t.Fatal("本机接口无法访问")
		}
		res.Body.Close()
		if res.StatusCode != 200 {
			t.Fatal("激活后不能排盘")
		}
	}
	user.license.Observe(license.Activity{Foreground: true, LastInput: now})
	now = now.Add(2 * time.Second)
	user.license.Observe(license.Activity{Foreground: true, LastInput: now})
	now = now.Add(31 * time.Minute)
	user.license.Check(t.Context(), false)
	status(user, "active")
	report := expect(t, send(owner, "admin/usage?days=30", nil), 200, "")["total"].(map[string]any)
	if report["seconds"] != float64(2) || report["charts"] != float64(1) || report["api_calls"] != float64(2) {
		t.Fatal("活动秒数、排盘或成功请求计数不符")
	}
	keys := expect(t, send(owner, "admin/keys", nil), 200, "")["keys"].([]any)
	if len(keys) != 1 || hasPrivateData(keys, true) || keys[0].(map[string]any)["code"] != code {
		t.Fatal("管理列表异常")
	}
	devices := keys[0].(map[string]any)["devices"].([]any)
	if len(devices) != 1 {
		t.Fatal("设备数不符")
	}
	device := devices[0].(map[string]any)["id"].(string)
	if expect(t, send(owner, path, `{"action":"extend","days":1}`), 200, "")["code"] != code {
		t.Fatal("修改后未返回激活码")
	}
	expect(t, send(owner, path, `{"action":"revoke"}`), 200, "")
	now = now.Add(31 * time.Minute)
	user.license.Check(t.Context(), false)
	status(user, "revoked")
	if user.service.Status().Running {
		t.Fatal("许可收回后仍在监听")
	}
	expect(t, send(user, "paipan/solar", chart), 403, "license_required")
	expect(t, send(owner, path, `{"action":"restore"}`), 200, "")
	now = now.Add(31 * time.Minute)
	status(user, "active")
	if !user.service.Status().Running {
		t.Fatal("许可恢复后没有按原开关监听")
	}
	if expect(t, send(owner, path+"/devices/"+device+"/remove", "{}"), 200, "")["code"] != code {
		t.Fatal("移除设备后未返回激活码")
	}
	now = now.Add(31 * time.Minute)
	user.license.Check(t.Context(), false)
	status(user, "missing")
	expect(t, send(user, "paipan/solar", chart), 403, "license_required")
	if owner.license.Flush() != nil || user.license.Flush() != nil {
		t.Fatal("无法写入测试状态")
	}
	for _, store := range stores {
		if bytes.Contains(store.data, []byte(code)) {
			t.Fatal("本机状态中出现了完整激活码")
		}
	}
}

func TestAdminCodeCompatibility(t *testing.T) {
	const path = "/api/admin/keys"
	old := map[string]any{"id": "old"}
	broken := map[string]any{"id": "broken", "code": "v1.unreadable"}
	if !validAdminReply(map[string]any{"keys": []any{old, broken}}, path, "GET") ||
		old["code"] != "" || broken["code"] != "" {
		t.Fatal("旧记录和无效密文应返回空串")
	}
	if validAdminReply(map[string]any{"users": []any{old}}, "/api/admin/usage", "GET") ||
		validAdminReply(map[string]any{"record": map[string]any{"key_hash": ""}}, path, "POST") {
		t.Fatal("管理接口泄露了未授权字段")
	}
}
