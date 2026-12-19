package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"testing"
)

func TestReleaseConfiguration(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	const address = "https://qmdj-auth.lfen.ink"
	key := base64.StdEncoding.EncodeToString(pub)
	if !releaseConfigured(address, "enforce", key) {
		t.Fatal("缺少有效构建配置")
	}
	if releaseConfigured(address, "off", key) || releaseConfigured(address, "enforce", "") ||
		releaseConfigured(address, "enforce", key[:len(key)-1]) || releaseConfigured("", "enforce", key) {
		t.Fatal("正式发布必须绑定账号服务，启用许可校验并提供有效公钥")
	}
}
