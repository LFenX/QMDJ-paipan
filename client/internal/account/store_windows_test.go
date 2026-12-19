package account

import (
	"bytes"
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"
)

func TestProtectedFile(t *testing.T) {
	file := ProtectedFile(filepath.Join(t.TempDir(), "qmdj", "account.dat"))
	if data, err := file.Load(); err != nil || data != nil {
		t.Fatal("新用户不应有会话")
	}
	for range 2 {
		value := make([]byte, 48)
		rand.Read(value)
		if err := file.Save(value); err != nil {
			t.Fatal(err)
		}
		encrypted, err := os.ReadFile(string(file))
		if err != nil || bytes.Contains(encrypted, value) {
			t.Fatal("未加密保存账号状态")
		}
		got, err := file.Load()
		if err != nil || !bytes.Equal(got, value) {
			t.Fatal("无法还原账号状态")
		}
		encrypted[len(encrypted)-1] ^= 1
		if err := os.WriteFile(string(file), encrypted, 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := file.Load(); err == nil {
			t.Fatal("已损坏的文件不能恢复会话")
		}
	}
	for range 2 {
		if err := file.Clear(); err != nil {
			t.Fatal(err)
		}
	}
	if data, err := file.Load(); err != nil || data != nil {
		t.Fatal("未清除本机会话")
	}
}
