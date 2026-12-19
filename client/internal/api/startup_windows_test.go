package api

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
	"github.com/LFenX/QMDJ-paipan/client/internal/license"
)

func TestDamagedProtectedFiles(t *testing.T) {
	f := newWorker(t)
	dir := t.TempDir()
	session := account.ProtectedFile(filepath.Join(dir, "account.dat"))
	device := filepath.Join(dir, "device.dat")
	for _, path := range []string{string(session), device} {
		if err := os.WriteFile(path, []byte("broken"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	open := func() *Server {
		t.Helper()
		s := testServer(t, f.URL, session)
		m, err := license.New(s.accounts, license.Config{
			Mode: "enforce", OS: "windows", PublicKey: base64.StdEncoding.EncodeToString(pub),
			Store: func(name string) account.Store { return account.ProtectedFile(filepath.Join(dir, name)) },
		})
		if err != nil {
			t.Fatal("不能因为设备编号损坏就退出")
		}
		s.license = m
		return s
	}
	s := open()
	if expect(t, send(s, "account", nil), 200, "")["signed_in"] != false {
		t.Fatal("账号文件损坏后应回到登录页")
	}
	login(t, s, true)
	id, err := account.ProtectedFile(device).Load()
	if err != nil || !bytes.HasPrefix(id, []byte("dev-")) {
		t.Fatal("没有重新加密保存设备编号")
	}
	if !open().accounts.SignedIn() {
		t.Fatal("重新登录后应能恢复会话")
	}
	// 用同名目录模拟无法读取或替换文件，不修改实际磁盘空间和访问权限。
	if err := os.Rename(device, device+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(device, 0700); err != nil {
		t.Fatal(err)
	}
	s = open()
	before := f.calls.Load()
	status := expect(t, send(s, "license", nil), 200, "")
	if status["state"] != "missing" || !strings.Contains(status["problem"].(string), "无法保存本机设备编号") {
		t.Fatal("应提示用户设备编号未能保存")
	}
	expect(t, send(s, "license/activate", map[string]string{"key": rand.Text()}), 500, "storage_error")
	expect(t, send(s, "paipan/solar", `{"year":2026,"month":12,"day":20}`), 403, "license_required")
	expect(t, send(s, "account/avatar", `{"avatar":"lg-fox-1"}`), 200, "")
	expect(t, send(s, "update/check", "{}"), 200, "")
	if !s.accounts.SignedIn() || f.calls.Load() != before || s.license.Flush() != nil {
		t.Fatal("临时编号不应触发联网核对或影响登录、设置、更新")
	}
}
